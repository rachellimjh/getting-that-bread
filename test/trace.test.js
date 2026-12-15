const test = require('node:test');
const assert = require('node:assert/strict');
const { makeTracer, noopTracer, lookupProjectId } = require('../src/trace.js');
const { fakeHttp, jsonResponse } = require('./helpers.js');

const settings = (overrides = {}) => ({
  publicKey: 'pk',
  secretKey: 'sk',
  baseUrl: 'https://cloud.langfuse.com',
  projectId: 'proj-1',
  content: true,
  ...overrides,
});

// A tracer with a fake clock (10 ms per tick) and counting IDs, sending through `responses`.
function setup(responses = [{ status: 200, text: '{}' }], overrides = {}) {
  const { http, calls } = fakeHttp(responses);
  let ms = 1765900000000;
  let id = 0;
  const tracer = makeTracer({
    http,
    settings: settings(overrides),
    environment: 'production',
    sessionId: 'run-2026-12-16T00:00:00.000Z',
    now: () => (ms += 10),
    newId: () => (++id).toString(16).padStart(32, '0'),
  });
  return { tracer, calls };
}

const spansOf = (call) => JSON.parse(call.opts.body).resourceSpans[0].scopeSpans[0].spans;
const attr = (span, key) => {
  const found = span.attributes.find((a) => a.key === key);
  return found ? found.value.stringValue : undefined;
};

function traceOne(tracer) {
  return tracer.observe('process-email', 'span', { subject: 'S' }, () =>
    tracer.observe('extract-job', 'generation', { m: 1 }, () => 'r', () => ({
      output: { company: 'Acme' },
      model: 'deepseek-flash',
      usage: { input: 10, output: 2 },
    })),
  );
}

test('sends one OTLP request with nested spans on flush', () => {
  const { tracer, calls } = setup();
  assert.equal(traceOne(tracer), 'r');
  assert.equal(calls.length, 0, 'nothing is sent before flush');
  assert.equal(tracer.flush(), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://cloud.langfuse.com/api/public/otel/v1/traces');
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer sk');
  assert.equal(calls[0].opts.headers['langfuse-project-id'], 'proj-1');
  assert.equal(calls[0].opts.headers['x-langfuse-ingestion-version'], '4');
  assert.equal(calls[0].opts.headers['Content-Type'], 'application/json');

  const spans = spansOf(calls[0]);
  assert.equal(spans.length, 2);
  const root = spans.find((s) => s.name === 'process-email');
  const child = spans.find((s) => s.name === 'extract-job');
  assert.match(root.traceId, /^[0-9a-f]{32}$/);
  assert.match(root.spanId, /^[0-9a-f]{16}$/);
  assert.equal(child.traceId, root.traceId);
  assert.equal(child.parentSpanId, root.spanId);
  assert.equal(root.parentSpanId, undefined);
  for (const span of spans) {
    assert.match(span.startTimeUnixNano, /^\d+000000$/);
    assert.match(span.endTimeUnixNano, /^\d+000000$/);
    assert.ok(BigInt(span.endTimeUnixNano) > BigInt(span.startTimeUnixNano));
  }
});

test('sets the Langfuse attributes', () => {
  const { tracer, calls } = setup();
  tracer.observe('process-email', 'span', { subject: 'S' }, () => {
    tracer.observe('extract-job', 'generation', { m: 1 }, () => 'r', () => ({
      output: { company: 'Acme' },
      model: 'deepseek-flash',
      modelParameters: { max_tokens: 300 },
      usage: { input: 10, output: 2 },
    }));
    tracer.setTraceMetadata({ outcome: 'added' });
  });
  tracer.flush();
  const spans = spansOf(calls[0]);
  const child = spans.find((s) => s.name === 'extract-job');
  assert.equal(attr(child, 'langfuse.observation.type'), 'generation');
  assert.equal(attr(child, 'langfuse.observation.model.name'), 'deepseek-flash');
  assert.equal(attr(child, 'langfuse.observation.model.parameters'), '{"max_tokens":300}');
  assert.equal(attr(child, 'langfuse.observation.usage_details'), '{"input":10,"output":2}');
  assert.equal(attr(child, 'langfuse.observation.input'), '{"m":1}');
  assert.equal(attr(child, 'langfuse.observation.output'), '{"company":"Acme"}');
  for (const span of spans) {
    assert.equal(attr(span, 'langfuse.trace.name'), 'process-email');
    assert.equal(attr(span, 'langfuse.environment'), 'production');
    assert.equal(attr(span, 'langfuse.session.id'), 'run-2026-12-16T00:00:00.000Z');
    assert.equal(attr(span, 'langfuse.trace.metadata.outcome'), 'added');
  }
  const resource = JSON.parse(calls[0].opts.body).resourceSpans[0].resource.attributes;
  assert.deepEqual(resource, [{ key: 'service.name', value: { stringValue: 'getting-that-bread' } }]);
});

test('two emails become two traces with their own metadata', () => {
  const { tracer, calls } = setup([{ status: 200, text: '{}' }, { status: 200, text: '{}' }]);
  tracer.observe('process-email', 'span', {}, () => tracer.setTraceMetadata({ email_kind: 'offer' }));
  tracer.flush();
  tracer.observe('process-email', 'span', {}, () => null);
  tracer.flush();
  const [first] = spansOf(calls[0]);
  const [second] = spansOf(calls[1]);
  assert.notEqual(first.traceId, second.traceId);
  assert.equal(attr(first, 'langfuse.trace.metadata.email_kind'), 'offer');
  assert.equal(attr(second, 'langfuse.trace.metadata.email_kind'), undefined);
});

test('records an error and rethrows the same error', () => {
  const { tracer, calls } = setup();
  const boom = Object.assign(new Error('boom'), { kind: 'retryable' });
  assert.throws(
    () => tracer.observe('process-email', 'span', {}, () => tracer.observe('extract-job', 'generation', {}, () => { throw boom; })),
    (error) => error === boom,
  );
  tracer.flush();
  for (const span of spansOf(calls[0])) {
    assert.equal(attr(span, 'langfuse.observation.level'), 'ERROR');
    assert.equal(attr(span, 'langfuse.observation.status_message'), 'boom');
    assert.deepEqual(span.status, { code: 2, message: 'boom' });
  }
});

test('describe can set a warning level', () => {
  const { tracer, calls } = setup();
  tracer.observe('process-email', 'span', {}, () => null, () => ({ level: 'WARNING', statusMessage: 'flagged' }));
  tracer.flush();
  const [span] = spansOf(calls[0]);
  assert.equal(attr(span, 'langfuse.observation.level'), 'WARNING');
  assert.equal(attr(span, 'langfuse.observation.status_message'), 'flagged');
});

test('content off drops inputs and outputs but keeps model and usage', () => {
  const { tracer, calls } = setup(undefined, { content: false });
  traceOne(tracer);
  tracer.flush();
  for (const span of spansOf(calls[0])) {
    for (const { key } of span.attributes) {
      assert.ok(!key.endsWith('.input') && !key.endsWith('.output'), key);
    }
  }
  const child = spansOf(calls[0]).find((s) => s.name === 'extract-job');
  assert.equal(attr(child, 'langfuse.observation.model.name'), 'deepseek-flash');
  assert.equal(attr(child, 'langfuse.observation.usage_details'), '{"input":10,"output":2}');
});

test('cuts long values to 20,000 characters', () => {
  const { tracer, calls } = setup();
  tracer.observe('process-email', 'span', 'x'.repeat(50000), () => 'y'.repeat(50000));
  tracer.flush();
  const [span] = spansOf(calls[0]);
  assert.equal(attr(span, 'langfuse.observation.input').length, 20000);
  for (const a of span.attributes) assert.ok(a.value.stringValue.length <= 20000, a.key);
});

test('flush returns false without throwing on status 0 or 401, and clears the buffer', () => {
  for (const status of [0, 401]) {
    const { tracer, calls } = setup([{ status, text: 'secret reply body' }]);
    traceOne(tracer);
    assert.equal(tracer.flush(), false);
    assert.equal(tracer.flush(), true);
    assert.equal(calls.length, 1, 'the second flush has nothing to send');
  }
});

test('flush returns false when the http function itself throws', () => {
  const tracer = makeTracer({
    http: () => { throw new Error('network'); },
    settings: settings(),
    environment: 'production',
    sessionId: 's',
    now: () => 1,
    newId: () => 'a'.repeat(32),
  });
  traceOne(tracer);
  assert.equal(tracer.flush(), false);
});

test('flush with nothing recorded makes no request', () => {
  const { tracer, calls } = setup([]);
  assert.equal(tracer.flush(), true);
  assert.equal(calls.length, 0);
});

test('a trace still open at flush is kept for the next flush', () => {
  const { tracer, calls } = setup();
  tracer.observe('process-email', 'span', {}, () => {
    assert.equal(tracer.flush(), true);
    assert.equal(calls.length, 0);
  });
  tracer.flush();
  assert.equal(spansOf(calls[0]).length, 1);
});

test('noopTracer runs fn and sends nothing', () => {
  const tracer = noopTracer();
  assert.equal(tracer.enabled, false);
  assert.equal(tracer.observe('x', 'span', {}, () => 42, () => ({ output: 1 })), 42);
  tracer.setTraceMetadata({ a: 1 });
  assert.equal(tracer.flush(), true);
});

test('lookupProjectId returns the first project ID using Basic auth', () => {
  const { http, calls } = fakeHttp([jsonResponse({ data: [{ id: 'cm123', name: 'bread' }] })]);
  const base64 = (text) => Buffer.from(text).toString('base64');
  assert.equal(lookupProjectId(http, settings(), base64), 'cm123');
  assert.equal(calls[0].url, 'https://cloud.langfuse.com/api/public/projects');
  assert.equal(calls[0].opts.method, 'GET');
  assert.equal(calls[0].opts.headers.Authorization, `Basic ${base64('pk:sk')}`);
});

test('lookupProjectId returns null on a bad answer and never throws', () => {
  const base64 = (text) => Buffer.from(text).toString('base64');
  for (const response of [{ status: 401, text: '{}' }, jsonResponse({ data: [] }), { status: 200, text: 'not json' }, { status: 0, text: '' }]) {
    const { http } = fakeHttp([response]);
    assert.equal(lookupProjectId(http, settings(), base64), null);
  }
  assert.equal(lookupProjectId(() => { throw new Error('network'); }, settings(), base64), null);
});

const { traceEmail } = require('../src/trace.js');
const { fail } = require('../src/http.js');

const mail = {
  id: 'm1',
  date: new Date('2026-11-25T03:00:00Z'),
  from: 'Careers <jobs@acme.example>',
  subject: 'Thanks for applying to Acme',
  body: 'We received your application.',
  link: 'https://mail.google.com/mail/u/0/#all/m1',
};
const added = {
  action: 'add',
  reason: 'added',
  fields: { url: 'https://jobs.example/1' },
  job: { company: 'Acme', title: 'Data Engineer' },
};

test('traceEmail sends a process-email root with the email in and the outcome out', () => {
  const { tracer, calls } = setup();
  const warnings = [];
  assert.equal(traceEmail(tracer, mail, () => added, (m) => warnings.push(m)), added);
  assert.equal(calls.length, 1, 'flushed after the email');
  const [root] = spansOf(calls[0]);
  assert.equal(root.name, 'process-email');
  assert.deepEqual(JSON.parse(attr(root, 'langfuse.observation.input')), {
    from: mail.from,
    subject: mail.subject,
    date: '2026-11-25T03:00:00.000Z',
    body: mail.body,
  });
  assert.deepEqual(JSON.parse(attr(root, 'langfuse.observation.output')), {
    action: 'add',
    reason: 'added',
    company: 'Acme',
    title: 'Data Engineer',
    url: 'https://jobs.example/1',
  });
  assert.equal(attr(root, 'langfuse.trace.metadata.outcome'), 'added');
  assert.deepEqual(warnings, []);
});

test('traceEmail names the outcome of updates and skips', () => {
  for (const [action, outcome] of [['update', 'updated'], ['skip', 'skipped']]) {
    const { tracer, calls } = setup();
    traceEmail(tracer, mail, () => ({ action, reason: 'r', fields: null, job: { company: null, title: null } }), () => {});
    assert.equal(attr(spansOf(calls[0])[0], 'langfuse.trace.metadata.outcome'), outcome);
  }
});

test('traceEmail on an error marks the outcome retry, flushes, and rethrows the same error', () => {
  const { tracer, calls } = setup();
  const error = fail('retryable', 'deepseek answered with status 503');
  assert.throws(() => traceEmail(tracer, mail, () => { throw error; }, () => {}), (e) => e === error);
  const [root] = spansOf(calls[0]);
  assert.equal(attr(root, 'langfuse.trace.metadata.outcome'), 'retry');
  assert.equal(attr(root, 'langfuse.observation.level'), 'ERROR');
});

test('traceEmail warns once and still returns the outcome when sending the trace fails', () => {
  const { tracer } = setup([{ status: 0, text: '' }]);
  const warnings = [];
  assert.equal(traceEmail(tracer, mail, () => added, (m) => warnings.push(m)), added);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Langfuse/);
});

test('traceEmail with the noop tracer just runs the email', () => {
  const warnings = [];
  assert.equal(traceEmail(noopTracer(), mail, () => added, (m) => warnings.push(m)), added);
  assert.deepEqual(warnings, []);
});

test('traceEmail marks the outcome error for an error that stops the run', () => {
  const { tracer, calls } = setup();
  const error = fail('fatal', 'deepseek answered with status 401');
  assert.throws(() => traceEmail(tracer, mail, () => { throw error; }, () => {}), (e) => e === error);
  assert.equal(attr(spansOf(calls[0])[0], 'langfuse.trace.metadata.outcome'), 'error');
});

test('traceEmail puts the Message ID in the trace metadata, to find the email in _log', () => {
  const { tracer, calls } = setup();
  traceEmail(tracer, mail, () => added, () => {});
  for (const span of spansOf(calls[0])) assert.equal(attr(span, 'langfuse.trace.metadata.email_id'), 'm1');
});

test('after a failed flush, tracing is off for the rest of the run: no more requests or warnings', () => {
  const { tracer, calls } = setup([{ status: 0, text: '' }]);
  const warnings = [];
  traceEmail(tracer, mail, () => added, (m) => warnings.push(m));
  assert.equal(tracer.enabled, false);
  assert.equal(traceEmail(tracer, mail, () => added, (m) => warnings.push(m)), added);
  assert.equal(calls.length, 1, 'only the first, failed flush made a request');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /rest of this run/);
});

test('traceEmail does not stop the run for an email with an invalid date', () => {
  const broken = { ...mail, date: new Date(NaN) };
  assert.equal(traceEmail(noopTracer(), broken, () => added, () => {}), added);
  const { tracer, calls } = setup();
  traceEmail(tracer, broken, () => added, () => {});
  assert.equal(JSON.parse(attr(spansOf(calls[0])[0], 'langfuse.observation.input')).date, 'Invalid Date');
});
