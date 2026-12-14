const test = require('node:test');
const assert = require('node:assert/strict');
const { makeJev } = require('../src/jev.js');
const { fakeHttp, jsonResponse } = require('./helpers.js');

const jevReply = (answers) => jsonResponse({ model: 'jev-1.14.0', answers, usage: { input_tokens: 100, output_tokens: 5 } });

const email = {
  id: 'm1',
  date: new Date('2026-11-25'),
  from: 'Careers <jobs@acme.example>',
  subject: 'Thanks for applying to Acme',
  body: 'We received your application for Data Engineer.',
  link: 'https://mail.google.com/mail/u/0/#all/m1',
};

const job = { company: 'Acme', title: 'Data Engineer' };

const results = [
  { title: 'Careers at Acme', url: 'https://acme.example/careers', summary: 'All open roles' },
  { title: 'Data Engineer - Acme', url: 'https://jobs.example/acme/1', summary: 'Build data pipelines' },
];

test('isConfirmation asks Jev one yes/no question about the email and returns the probability', () => {
  const { http, calls } = fakeHttp([jevReply({ confirmed: { type: 'noul', noul: 0.93 } })]);
  const probability = makeJev(http, 'ts-key').isConfirmation(email);
  assert.equal(probability, 0.93);
  assert.equal(calls[0].url, 'https://api.typesafe.ai/v1/systemone');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer ts-key');
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.model, 'jev-1.14.0');
  assert.deepEqual(body.state, { from: email.from, subject: email.subject, body: email.body });
  assert.deepEqual(Object.keys(body.questions), ['confirmed']);
  assert.equal(body.questions.confirmed.type, 'noul');
  assert.ok(body.questions.confirmed.instructions.length > 0);
});

const classified = (about, kind, confidence) => ({
  about: { type: 'noul', noul: about },
  kind: { type: 'choice', choice: kind, confidence, probabilities: {} },
});

test('classify asks both questions about the email in a single call', () => {
  const { http, calls } = fakeHttp([jevReply(classified(0.95, 'rejection', 0.9))]);
  const verdict = makeJev(http, 'ts-key').classify(email);
  assert.deepEqual(verdict, { about: 0.95, kind: 'rejection', confidence: 0.9 });
  assert.equal(calls.length, 1);
  const body = JSON.parse(calls[0].opts.body);
  assert.deepEqual(body.state, { from: email.from, subject: email.subject, body: email.body });
  assert.deepEqual(Object.keys(body.questions), ['about', 'kind']);
  assert.equal(body.questions.about.type, 'noul');
  assert.equal(body.questions.kind.type, 'choice');
  assert.deepEqual(Object.keys(body.questions.kind.criteria), ['confirmation', 'interview', 'rejection', 'offer', 'other']);
});

test('classify treats a missing answer or an unknown kind as a retryable error', () => {
  const complete = classified(0.9, 'offer', 0.9);
  const replies = [
    {},
    { about: complete.about },
    { kind: complete.kind },
    { ...complete, kind: { type: 'choice', choice: 'offer' } },
    classified(0.9, 'newsletter', 0.9),
    classified(0.9, 'toString', 0.9),
  ];
  for (const reply of replies) {
    const { http } = fakeHttp([jevReply(reply)]);
    assert.throws(() => makeJev(http, 'k').classify(email), (e) => e.kind === 'retryable', JSON.stringify(reply));
  }
});

test('classify passes a bad key up as a fatal error', () => {
  const { http } = fakeHttp([{ status: 401, text: '' }]);
  assert.throws(() => makeJev(http, 'k').classify(email), (e) => e.kind === 'fatal');
});

test('pickPosting asks which result is the job, plus a yes/no check that one of them is', () => {
  const answers = {
    match: { type: 'choice', choice: 'r1', confidence: 0.9, probabilities: { r0: 0.05, r1: 0.93, none: 0.02 } },
    exists: { type: 'noul', noul: 0.85 },
  };
  const { http, calls } = fakeHttp([jevReply(answers)]);
  const picked = makeJev(http, 'k').pickPosting(job, results);
  assert.deepEqual(picked, { index: 1, confidence: 0.9, exists: 0.85 });
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.model, 'jev-1.14.0');
  assert.equal(body.state.job.company, 'Acme');
  assert.equal(body.state.job.title, 'Data Engineer');
  assert.equal(body.state.results.length, 2);
  assert.equal(body.state.results[1].url, 'https://jobs.example/acme/1');
  assert.equal(body.questions.match.type, 'choice');
  assert.deepEqual(Object.keys(body.questions.match.criteria), ['r0', 'r1', 'none']);
  assert.equal(body.questions.exists.type, 'noul');
});

test('pickPosting reports no index when Jev picks none of the results', () => {
  const answers = {
    match: { type: 'choice', choice: 'none', confidence: 0.7, probabilities: { r0: 0.1, r1: 0.1, none: 0.8 } },
    exists: { type: 'noul', noul: 0.1 },
  };
  const { http } = fakeHttp([jevReply(answers)]);
  assert.deepEqual(makeJev(http, 'k').pickPosting(job, results), { index: null, confidence: 0.7, exists: 0.1 });
});

test('pickPosting reports no index for a choice that is not one of the results', () => {
  const answers = {
    match: { type: 'choice', choice: 'r7', confidence: 0.9, probabilities: {} },
    exists: { type: 'noul', noul: 0.9 },
  };
  const { http } = fakeHttp([jevReply(answers)]);
  assert.equal(makeJev(http, 'k').pickPosting(job, results).index, null);
});

test('pickPosting makes no call when the search found nothing', () => {
  const { http, calls } = fakeHttp([]);
  assert.deepEqual(makeJev(http, 'k').pickPosting(job, []), { index: null, confidence: 0, exists: 0 });
  assert.equal(calls.length, 0);
});

test('a bad key is a fatal error for both questions', () => {
  const first = fakeHttp([{ status: 401, text: '' }]);
  assert.throws(() => makeJev(first.http, 'k').isConfirmation(email), (e) => e.kind === 'fatal');
  const second = fakeHttp([{ status: 401, text: '' }]);
  assert.throws(() => makeJev(second.http, 'k').pickPosting(job, results), (e) => e.kind === 'fatal');
});

test('a reply without the expected answers is a retryable error, not a crash', () => {
  const first = fakeHttp([jevReply({})]);
  assert.throws(() => makeJev(first.http, 'k').isConfirmation(email), (e) => e.kind === 'retryable');
  const second = fakeHttp([jevReply({ match: { type: 'choice', choice: 'r0', confidence: 1, probabilities: {} } })]);
  assert.throws(() => makeJev(second.http, 'k').pickPosting(job, results), (e) => e.kind === 'retryable');
});
