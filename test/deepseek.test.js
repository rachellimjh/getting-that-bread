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
  assert.deepEqual(makeDeepSeek(http, 'k').extractJob(email), { company: 'Acme', title: 'Data Engineer', postingUrl: null });
});

test('extractJob gives null for anything the model leaves out or cannot say', () => {
  for (const content of ['{"company":"","title":"X"}', '{"company":null,"title":"X"}', '{"company":42,"title":"X"}', '{"title":"X"}']) {
    const { http } = fakeHttp([chatReply(content)]);
    assert.deepEqual(makeDeepSeek(http, 'k').extractJob(email), { company: null, title: 'X', postingUrl: null }, content);
  }
});

test('extractJob does not crash when the model replies with something that is not JSON', () => {
  for (const content of ['Sorry, I cannot do that.', '["a","b"]', '42']) {
    const { http } = fakeHttp([chatReply(content)]);
    assert.deepEqual(makeDeepSeek(http, 'k').extractJob(email), { company: null, title: null, postingUrl: null }, content);
  }
});

test('extractJob retries once when the model returns blank content, then gives up with nulls', () => {
  const retry = fakeHttp([chatReply('   '), chatReply('{"company":"Acme","title":"Data Engineer"}')]);
  assert.deepEqual(makeDeepSeek(retry.http, 'k').extractJob(email), { company: 'Acme', title: 'Data Engineer', postingUrl: null });
  assert.equal(retry.calls.length, 2);
  const giveUp = fakeHttp([chatReply(''), chatReply('')]);
  assert.deepEqual(makeDeepSeek(giveUp.http, 'k').extractJob(email), { company: null, title: null, postingUrl: null });
  assert.equal(giveUp.calls.length, 2);
});

test('extractJob passes a fatal error such as no balance up to the caller', () => {
  const { http } = fakeHttp([{ status: 402, text: '' }]);
  assert.throws(() => makeDeepSeek(http, 'k').extractJob(email), (e) => e.kind === 'fatal');
});

const updateEmail = { ...email, subject: 'An update from GovTech', body: 'We will not be moving forward.' };
const sheetRows = [
  { row: 3, company: 'BCG', title: 'AI Engineer', status: 'Pending Interview' },
  { row: 4, company: 'BCG', title: 'AI Scientist', status: 'Applied' },
  { row: 5, company: 'Govtech', title: 'TAP', status: 'Applied' },
  { row: 6, company: ' ', title: 'Mystery role', status: 'Applied' },
];
const matchReply = (reply) => {
  const { http } = fakeHttp([chatReply(typeof reply === 'string' ? reply : JSON.stringify(reply))]);
  return makeDeepSeek(http, 'k').matchRow(updateEmail, sheetRows);
};

test('matchRow sends the email and the rows in one call, without statuses or rows that have no company', () => {
  const { http, calls } = fakeHttp([chatReply('{"company":null,"title":null,"sameCompany":[],"sameRole":null}')]);
  makeDeepSeek(http, 'k').matchRow(updateEmail, sheetRows);
  assert.equal(calls.length, 1);
  const messages = JSON.parse(calls[0].opts.body).messages;
  assert.match(messages[0].content, /json/i);
  const sent = messages[1].content;
  for (const text of ['An update from GovTech', 'We will not be moving forward.', 'BCG', 'AI Engineer', 'AI Scientist', 'Govtech', 'TAP']) {
    assert.ok(sent.includes(text), text);
  }
  for (const number of [3, 4, 5]) assert.match(sent, new RegExp(`\\b${number}\\b`));
  assert.ok(!sent.includes('Mystery role'));
  assert.ok(!sent.includes('Pending Interview'));
});

test('matchRow returns the row of the same employer under another name', () => {
  const reply = { company: 'Government Technology Agency', title: 'TAP', sameCompany: [5], sameRole: 5 };
  assert.deepEqual(matchReply(reply), reply);
});

test('matchRow drops row numbers that were not sent', () => {
  const found = matchReply({ company: 'BCG', title: 'AI Engineer', sameCompany: [3, 99, '4', 6], sameRole: 99 });
  assert.deepEqual(found, { company: 'BCG', title: 'AI Engineer', sameCompany: [3], sameRole: null });
});

test('matchRow ignores a role row that does not fit the rest of the reply', () => {
  assert.equal(matchReply({ company: 'BCG', title: 'TAP', sameCompany: [3, 4], sameRole: 5 }).sameRole, null);
  assert.equal(matchReply({ company: 'BCG', title: null, sameCompany: [3, 4], sameRole: 3 }).sameRole, null);
});

test('matchRow finds nothing when the reply is not usable', () => {
  const nothing = { company: null, title: null, sameCompany: [], sameRole: null };
  for (const reply of ['Sorry, I cannot do that.', '["a"]', '{}', '{"sameCompany":5}']) {
    assert.deepEqual(matchReply(reply), nothing, reply);
  }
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

const searchHit = (overrides = {}) => ({
  title: 'Data Engineer - Acme',
  url: 'https://jobs.example/acme/1',
  snippet: 'Short snippet',
  summary: 'Longer summary for a model to read',
  content: '',
  rerank_score: 2.5,
  ...overrides,
});

test('search posts the query to the search API and maps each result', () => {
  const { http, calls } = fakeHttp([jsonResponse({ results: [searchHit()] })]);
  const results = makeDeepSeek(http, 'ds-key').search('Acme Data Engineer');
  assert.equal(calls[0].url, 'https://api.deepseek.com/v1/tools/search');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer ds-key');
  assert.deepEqual(JSON.parse(calls[0].opts.body), { query: 'Acme Data Engineer', count: 10 });
  assert.deepEqual(results, [
    { title: 'Data Engineer - Acme', url: 'https://jobs.example/acme/1', summary: 'Longer summary for a model to read' },
  ]);
});

test('search cuts a query longer than 128 characters instead of failing', () => {
  const { http, calls } = fakeHttp([jsonResponse({ results: [] })]);
  makeDeepSeek(http, 'k').search('x'.repeat(200));
  assert.equal(JSON.parse(calls[0].opts.body).query.length, 128);
});

test('search returns an empty list when nothing matches', () => {
  for (const reply of [{ results: [] }, {}]) {
    const { http } = fakeHttp([jsonResponse(reply)]);
    assert.deepEqual(makeDeepSeek(http, 'k').search('anything'), []);
  }
});

test('search uses the snippet when a result has no summary and skips results without a URL', () => {
  const { http } = fakeHttp([
    jsonResponse({ results: [searchHit({ summary: '' }), searchHit({ url: '' }), searchHit({ url: undefined })] }),
  ]);
  const results = makeDeepSeek(http, 'k').search('q');
  assert.equal(results.length, 1);
  assert.equal(results[0].summary, 'Short snippet');
});

test('fetchPage posts the URL to the fetch API and returns the page text', () => {
  const { http, calls } = fakeHttp([jsonResponse({ title: 'Data Engineer', content: '# Data Engineer\nBuild things' })]);
  const page = makeDeepSeek(http, 'ds-key').fetchPage('https://jobs.example/acme/1');
  assert.equal(calls[0].url, 'https://api.deepseek.com/v1/tools/fetch');
  assert.deepEqual(JSON.parse(calls[0].opts.body), { url: 'https://jobs.example/acme/1' });
  assert.equal(page, '# Data Engineer\nBuild things');
});

test('fetchPage returns null for a page that is blocked, missing or empty', () => {
  for (const response of [{ status: 403, text: '' }, { status: 404, text: '' }, jsonResponse({ title: '', content: '' })]) {
    const { http } = fakeHttp([response]);
    assert.equal(makeDeepSeek(http, 'k').fetchPage('https://jobs.example/x'), null);
  }
});

test('search and fetchPage pass a fatal error such as no balance up to the caller', () => {
  const search = fakeHttp([{ status: 402, text: '' }]);
  assert.throws(() => makeDeepSeek(search.http, 'k').search('q'), (e) => e.kind === 'fatal');
  const fetch = fakeHttp([{ status: 402, text: '' }]);
  assert.throws(() => makeDeepSeek(fetch.http, 'k').fetchPage('https://jobs.example/x'), (e) => e.kind === 'fatal');
});

test('fetchPage treats other per-page client errors as an unreadable page, not a failed run', () => {
  for (const status of [400, 410, 413, 422, 451]) {
    const { http } = fakeHttp([{ status, text: '' }]);
    assert.equal(makeDeepSeek(http, 'k').fetchPage('https://jobs.example/x'), null, String(status));
  }
});

test('fetchPage treats a page the fetch tool cannot load as unreadable, so its row is still added', () => {
  for (const status of [0, 408, 500, 502, 503, 504]) {
    const { http } = fakeHttp([{ status, text: '' }]);
    assert.equal(makeDeepSeek(http, 'k').fetchPage('https://jobs.example/x'), null, String(status));
  }
});

test('fetchPage still fails the run for a bad key or no balance, and retries a rate limit later', () => {
  for (const [status, kind] of [[401, 'fatal'], [402, 'fatal'], [429, 'retryable']]) {
    const { http } = fakeHttp([{ status, text: '' }]);
    assert.throws(() => makeDeepSeek(http, 'k').fetchPage('https://jobs.example/x'), (e) => e.kind === kind, String(status));
  }
});

// Tracing (Langfuse): each model call, search and page fetch is one observation.
const { recordingTracer } = require('./helpers.js');
const { deepseekUsage } = require('../src/deepseek.js');

const chatReplyWithUsage = (content, usage) => jsonResponse({ choices: [{ message: { content } }], usage });

test('extractJob records one extract-job generation with model, messages, output and usage', () => {
  const usage = { prompt_tokens: 100, prompt_cache_hit_tokens: 60, prompt_cache_miss_tokens: 40, completion_tokens: 5 };
  const { http } = fakeHttp([chatReplyWithUsage('{"company":"Acme","title":"Data Engineer"}', usage)]);
  const { tracer, events } = recordingTracer();
  makeDeepSeek(http, 'ds-key', tracer).extractJob(email);
  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event.name, 'extract-job');
  assert.equal(event.type, 'generation');
  assert.deepEqual(event.input.map((m) => m.role), ['system', 'user']);
  assert.ok(event.input[1].content.includes('Thanks for applying to Acme'));
  assert.equal(event.described.model, 'deepseek-flash');
  assert.equal(event.described.modelParameters.max_tokens, 300);
  assert.deepEqual(event.described.output, { company: 'Acme', title: 'Data Engineer' });
  assert.deepEqual(event.described.usage, { input: 40, input_cached_tokens: 60, output: 5 });
});

test('a blank reply then a good one records two extract-job generations', () => {
  const { http } = fakeHttp([chatReply(''), chatReply('{"company":"Acme","title":null}')]);
  const { tracer, events } = recordingTracer();
  makeDeepSeek(http, 'k', tracer).extractJob(email);
  assert.deepEqual(events.map((e) => e.name), ['extract-job', 'extract-job']);
  assert.equal(events[0].described.output, null);
  assert.deepEqual(events[1].described.output, { company: 'Acme', title: null });
});

test('a reply that is not JSON is recorded as the raw text', () => {
  const { http } = fakeHttp([chatReply('sorry, no')]);
  const { tracer, events } = recordingTracer();
  makeDeepSeek(http, 'k', tracer).extractJob(email);
  assert.equal(events[0].described.output, 'sorry, no');
});

test('a failed model call is recorded as an error and still thrown', () => {
  const { http } = fakeHttp([{ status: 402, text: '' }]);
  const { tracer, events } = recordingTracer();
  assert.throws(() => makeDeepSeek(http, 'k', tracer).extractJob(email), /402/);
  assert.match(events[0].described.error, /402/);
});

test('matchRow and pickDescriptionLines are named match-row and pick-description-lines', () => {
  const { http } = fakeHttp([chatReply('{"company":"Acme","title":null,"sameCompany":[],"sameRole":null}'), chatReply('{"start":1,"end":1}')]);
  const { tracer, events } = recordingTracer();
  const deepseek = makeDeepSeek(http, 'k', tracer);
  deepseek.matchRow(email, [{ row: 2, company: 'Acme', title: 'X', status: 'Applied' }]);
  deepseek.pickDescriptionLines(['About the role']);
  assert.deepEqual(events.map((e) => [e.name, e.type]), [['match-row', 'generation'], ['pick-description-lines', 'generation']]);
});

test('search records a search-postings retriever with the query and the titles and URLs found', () => {
  const { http } = fakeHttp([jsonResponse({ results: [{ title: 'Data Engineer', url: 'https://jobs.example/1', summary: 'long text' }] })]);
  const { tracer, events } = recordingTracer();
  makeDeepSeek(http, 'k', tracer).search('Acme Data Engineer');
  assert.equal(events[0].name, 'search-postings');
  assert.equal(events[0].type, 'retriever');
  assert.deepEqual(events[0].input, { query: 'Acme Data Engineer' });
  assert.deepEqual(events[0].described.output, [{ title: 'Data Engineer', url: 'https://jobs.example/1' }]);
});

test('fetchPage records fetch-posting-page with the URL and a line count, not the page text', () => {
  const { http } = fakeHttp([jsonResponse({ content: 'a\nb\nc' }), { status: 404, text: '' }]);
  const { tracer, events } = recordingTracer();
  const deepseek = makeDeepSeek(http, 'k', tracer);
  deepseek.fetchPage('https://jobs.example/1');
  deepseek.fetchPage('https://jobs.example/gone');
  assert.equal(events[0].name, 'fetch-posting-page');
  assert.equal(events[0].type, 'retriever');
  assert.deepEqual(events[0].input, { url: 'https://jobs.example/1' });
  assert.deepEqual(events[0].described.output, { readable: true, lines: 3 });
  assert.deepEqual(events[1].described.output, { readable: false });
});

test('deepseekUsage puts cache hits and misses in separate buckets', () => {
  assert.deepEqual(
    deepseekUsage({ prompt_tokens: 100, prompt_cache_hit_tokens: 60, prompt_cache_miss_tokens: 40, completion_tokens: 5 }),
    { input: 40, input_cached_tokens: 60, output: 5 },
  );
  assert.deepEqual(deepseekUsage({ prompt_tokens: 100, completion_tokens: 5 }), { input: 100, output: 5 });
  assert.equal(deepseekUsage(undefined), undefined);
});

// The posting link: extract-job names it by number from the email's own list of links.
const linkedinEmail = {
  ...email,
  links: ['https://www.linkedin.com/jobs/view/4494320594/', 'https://www.linkedin.com/jobs/view/4499154873/'],
};

test('extractJob sends the numbered links and returns the one the model picks', () => {
  const { http, calls } = fakeHttp([chatReply('{"company":"Xiaomi Technology","title":"DATA SCIENTIST","postingLink":1}')]);
  const job = makeDeepSeek(http, 'k').extractJob(linkedinEmail);
  assert.deepEqual(job, { company: 'Xiaomi Technology', title: 'DATA SCIENTIST', postingUrl: 'https://www.linkedin.com/jobs/view/4494320594/' });
  const [system, user] = JSON.parse(calls[0].opts.body).messages.map((m) => m.content);
  assert.match(system, /postingLink/);
  assert.match(system, /similar/);
  assert.ok(user.includes('1: https://www.linkedin.com/jobs/view/4494320594/'));
  assert.ok(user.includes('2: https://www.linkedin.com/jobs/view/4499154873/'));
});

test('extractJob ignores a link number it did not send', () => {
  for (const pick of ['0', '3', '"1"', '1.5', 'null']) {
    const { http } = fakeHttp([chatReply(`{"company":"Acme","title":"X","postingLink":${pick}}`)]);
    assert.equal(makeDeepSeek(http, 'k').extractJob(linkedinEmail).postingUrl, null, pick);
  }
});

test('extractJob gives no postingUrl when the email has no links, and says so in the message', () => {
  const { http, calls } = fakeHttp([chatReply('{"company":"Acme","title":"X","postingLink":1}')]);
  assert.equal(makeDeepSeek(http, 'k').extractJob({ ...email, links: [] }).postingUrl, null);
  assert.ok(JSON.parse(calls[0].opts.body).messages[1].content.includes('Links: (none)'));
});

test('extractJob still works for an email object without links', () => {
  const { http } = fakeHttp([chatReply('{"company":"Acme","title":"X","postingLink":1}')]);
  assert.equal(makeDeepSeek(http, 'k').extractJob(email).postingUrl, null);
});
