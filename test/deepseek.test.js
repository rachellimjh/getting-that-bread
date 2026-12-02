const test = require('node:test');
const assert = require('node:assert/strict');
const { makeDeepSeek } = require('../src/deepseek.js');
const { fakeHttp, jsonResponse } = require('./helpers.js');

const chatReply = (content) => jsonResponse({ choices: [{ message: { content } }] });

const email = {
  id: 'm1',
  date: new Date('2026-11-25'),
  from: 'Careers <jobs@acme.example>',
  subject: 'Thanks for applying to Acme',
  body: 'We received your application for Data Engineer.',
  link: 'https://mail.google.com/mail/u/0/#all/m1',
};

test('extractJob asks deepseek-flash for JSON with thinking off, using the email text', () => {
  const { http, calls } = fakeHttp([chatReply('{"company":"Acme","title":"Data Engineer"}')]);
  makeDeepSeek(http, 'ds-key').extractJob(email);
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(calls[0].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer ds-key');
  assert.equal(body.model, 'deepseek-flash');
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.deepEqual(body.thinking, { type: 'disabled' });
  const prompt = body.messages.map((m) => m.content).join('\n');
  assert.match(prompt, /json/i);
  assert.ok(prompt.includes('Thanks for applying to Acme'));
  assert.ok(prompt.includes('We received your application for Data Engineer.'));
});

test('extractJob returns the company and title the model found', () => {
  const { http } = fakeHttp([chatReply('{"company":" Acme ","title":"Data Engineer"}')]);
  assert.deepEqual(makeDeepSeek(http, 'k').extractJob(email), { company: 'Acme', title: 'Data Engineer' });
});

test('extractJob gives null for anything the model leaves out or cannot say', () => {
  for (const content of ['{"company":"","title":"X"}', '{"company":null,"title":"X"}', '{"company":42,"title":"X"}', '{"title":"X"}']) {
    const { http } = fakeHttp([chatReply(content)]);
    assert.deepEqual(makeDeepSeek(http, 'k').extractJob(email), { company: null, title: 'X' }, content);
  }
});

test('extractJob does not crash when the model replies with something that is not JSON', () => {
  for (const content of ['Sorry, I cannot do that.', '["a","b"]', '42']) {
    const { http } = fakeHttp([chatReply(content)]);
    assert.deepEqual(makeDeepSeek(http, 'k').extractJob(email), { company: null, title: null }, content);
  }
});

test('extractJob retries once when the model returns blank content, then gives up with nulls', () => {
  const retry = fakeHttp([chatReply('   '), chatReply('{"company":"Acme","title":"Data Engineer"}')]);
  assert.deepEqual(makeDeepSeek(retry.http, 'k').extractJob(email), { company: 'Acme', title: 'Data Engineer' });
  assert.equal(retry.calls.length, 2);
  const giveUp = fakeHttp([chatReply(''), chatReply('')]);
  assert.deepEqual(makeDeepSeek(giveUp.http, 'k').extractJob(email), { company: null, title: null });
  assert.equal(giveUp.calls.length, 2);
});

test('extractJob passes a fatal error such as no balance up to the caller', () => {
  const { http } = fakeHttp([{ status: 402, text: '' }]);
  assert.throws(() => makeDeepSeek(http, 'k').extractJob(email), (e) => e.kind === 'fatal');
});

test('pickDescriptionLines sends numbered lines and returns the range the model picks', () => {
  const { http, calls } = fakeHttp([chatReply('{"start":2,"end":3}')]);
  const range = makeDeepSeek(http, 'k').pickDescriptionLines(['menu', 'About the role', 'You will build things']);
  assert.deepEqual(range, { start: 2, end: 3 });
  const body = JSON.parse(calls[0].opts.body);
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.deepEqual(body.response_format, { type: 'json_object' });
  const prompt = body.messages.map((m) => m.content).join('\n');
  assert.ok(prompt.includes('1: menu'));
  assert.ok(prompt.includes('3: You will build things'));
});

test('pickDescriptionLines returns null for line numbers outside the page or in the wrong order', () => {
  const lines = ['a', 'b', 'c'];
  for (const content of [
    '{"start":0,"end":3}',
    '{"start":3,"end":2}',
    '{"start":1,"end":99}',
    '{"start":1.5,"end":2}',
    '{"start":"1","end":2}',
    '{"start":null,"end":null}',
    'nope',
  ]) {
    const { http } = fakeHttp([chatReply(content)]);
    assert.equal(makeDeepSeek(http, 'k').pickDescriptionLines(lines), null, content);
  }
});

test('pickDescriptionLines makes no call for an empty page', () => {
  const { http, calls } = fakeHttp([]);
  assert.equal(makeDeepSeek(http, 'k').pickDescriptionLines([]), null);
  assert.equal(calls.length, 0);
});

test('pickDescriptionLines sends at most 600 lines of a very long page', () => {
  const lines = Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`);
  const { http, calls } = fakeHttp([chatReply('{"start":601,"end":700}')]);
  const range = makeDeepSeek(http, 'k').pickDescriptionLines(lines);
  const prompt = JSON.parse(calls[0].opts.body).messages.map((m) => m.content).join('\n');
  assert.ok(prompt.includes('600: line 600'));
  assert.ok(!prompt.includes('601: line 601'));
  assert.equal(range, null);
});
