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

const classified = (about, kind, confidence) => ({
  about: { type: 'noul', noul: about },
  kind: { type: 'choice', choice: kind, confidence, probabilities: {} },
});

test('classify asks both questions about the email in a single call', () => {
  const { http, calls } = fakeHttp([jevReply(classified(0.95, 'rejection', 0.9))]);
  const verdict = makeJev(http, 'ts-key').classify(email);
  assert.deepEqual(verdict, { about: 0.95, kind: 'rejection', confidence: 0.9 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.typesafe.ai/v1/systemone');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer ts-key');
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.model, 'jev-1.14.0');
  assert.ok(body.questions.about.instructions.length > 0);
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
  assert.throws(() => makeJev(first.http, 'k').classify(email), (e) => e.kind === 'fatal');
  const second = fakeHttp([{ status: 401, text: '' }]);
  assert.throws(() => makeJev(second.http, 'k').pickPosting(job, results), (e) => e.kind === 'fatal');
});

test('a reply without the expected answers is a retryable error, not a crash', () => {
  const first = fakeHttp([jevReply({})]);
  assert.throws(() => makeJev(first.http, 'k').classify(email), (e) => e.kind === 'retryable');
  const second = fakeHttp([jevReply({ match: { type: 'choice', choice: 'r0', confidence: 1, probabilities: {} } })]);
  assert.throws(() => makeJev(second.http, 'k').pickPosting(job, results), (e) => e.kind === 'retryable');
});

// Tracing (Langfuse): each Jev call is one generation.
const { recordingTracer } = require('./helpers.js');

test('classify records a classify-email generation and sets the email kind on the trace', () => {
  const { http } = fakeHttp([jevReply(classified(0.95, 'rejection', 0.9))]);
  const { tracer, events } = recordingTracer();
  makeJev(http, 'ts-key', tracer).classify(email);
  const [call, kind] = events;
  assert.equal(call.name, 'classify-email');
  assert.equal(call.type, 'generation');
  assert.equal(call.input.state.subject, email.subject);
  assert.ok(call.input.questions.about && call.input.questions.kind);
  assert.equal(call.described.model, 'jev-1.14.0');
  assert.equal(call.described.output.kind.choice, 'rejection');
  assert.deepEqual(call.described.usage, { input: 100, output: 5 });
  assert.deepEqual(kind, { metadata: { email_kind: 'rejection' } });
});

test('pickPosting records a pick-posting generation, and nothing when there are no results', () => {
  const { http } = fakeHttp([jevReply({ match: { type: 'choice', choice: 'r1', confidence: 0.9 }, exists: { type: 'noul', noul: 0.9 } })]);
  const { tracer, events } = recordingTracer();
  const jev = makeJev(http, 'k', tracer);
  jev.pickPosting(job, []);
  assert.equal(events.length, 0);
  jev.pickPosting(job, results);
  assert.equal(events[0].name, 'pick-posting');
  assert.equal(events[0].type, 'generation');
  assert.deepEqual(events[0].input.state.job, job);
  assert.equal(events[0].described.output.match.choice, 'r1');
});
