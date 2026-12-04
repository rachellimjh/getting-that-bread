const test = require('node:test');
const assert = require('node:assert/strict');
const { processEmail, runBatch } = require('../src/pipeline.js');
const { fail } = require('../src/http.js');

const email = {
  id: 'm1',
  date: new Date('2026-11-25'),
  from: 'Careers <jobs@acme.example>',
  subject: 'Thanks for applying to Acme',
  body: 'We received your application for Data Engineer.',
  link: 'https://mail.google.com/mail/u/0/#all/m1',
};

const PAGE = 'Menu\nAbout the role\nYou will build pipelines\nFooter links';

// Fake services with sensible defaults. `calls` records which steps ran, in order.
function makeDeps({ jev = {}, deepseek = {}, existingRows = [] } = {}) {
  const calls = [];
  const results = [{ title: 'Data Engineer - Acme', url: 'https://jobs.example/acme/1', summary: 'Build pipelines' }];
  const fakes = {
    jev: {
      isConfirmation: () => (calls.push('isConfirmation'), 0.95),
      pickPosting: () => (calls.push('pickPosting'), { index: 0, confidence: 0.9, exists: 0.9 }),
      ...jev,
    },
    deepseek: {
      extractJob: () => (calls.push('extractJob'), { company: 'Acme', title: 'Data Engineer' }),
      search: (query) => (calls.push(`search:${query}`), results),
      fetchPage: (url) => (calls.push(`fetchPage:${url}`), PAGE),
      pickDescriptionLines: () => (calls.push('pickDescriptionLines'), { start: 2, end: 3 }),
      ...deepseek,
    },
    existingRows,
  };
  return { deps: fakes, calls };
}

test('processEmail adds a row with the posting URL and the description copied from the page', () => {
  const { deps, calls } = makeDeps();
  const outcome = processEmail(email, deps);
  assert.equal(outcome.action, 'add');
  assert.deepEqual(outcome.job, { company: 'Acme', title: 'Data Engineer' });
  assert.deepEqual(outcome.fields, {
    date: email.date,
    url: 'https://jobs.example/acme/1',
    position: 'Data Engineer',
    company: 'Acme',
    description: 'About the role\nYou will build pipelines',
    status: 'Applied',
    needsCheck: '',
    emailLink: email.link,
  });
  assert.ok(calls.includes('search:Acme Data Engineer'));
});

test('processEmail skips an email Jev is confident is not a confirmation, without any further calls', () => {
  const { deps, calls } = makeDeps({ jev: { isConfirmation: () => 0.1 } });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.action, 'skip');
  assert.match(outcome.reason, /not a confirmation/);
  assert.equal(outcome.fields, null);
  assert.deepEqual(calls, []);
});

test('processEmail skips an exact duplicate, names the existing row and does not search', () => {
  const { deps, calls } = makeDeps({ existingRows: [{ row: 7, company: 'acme', title: 'Data  Engineer' }] });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.action, 'skip');
  assert.match(outcome.reason, /row 7/);
  assert.deepEqual(outcome.job, { company: 'Acme', title: 'Data Engineer' });
  assert.deepEqual(calls, ['isConfirmation', 'extractJob']);
});

const ran = (calls, step) => calls.some((call) => call.startsWith(step));

test('processEmail flags a row when Jev is unsure the email is a confirmation', () => {
  const { deps } = makeDeps({ jev: { isConfirmation: () => 0.5 } });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.action, 'add');
  assert.equal(outcome.fields.needsCheck, 'unsure this is an application confirmation');
  assert.equal(outcome.fields.url, 'https://jobs.example/acme/1');
});

test('processEmail flags a missing title and does not search', () => {
  const { deps, calls } = makeDeps({ deepseek: { extractJob: () => ({ company: 'Acme', title: null }) } });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.action, 'add');
  assert.equal(outcome.fields.needsCheck, 'title missing');
  assert.equal(outcome.fields.company, 'Acme');
  assert.equal(outcome.fields.position, '');
  assert.equal(outcome.fields.url, '');
  assert.equal(outcome.fields.description, '');
  for (const step of ['search', 'pickPosting', 'fetchPage', 'pickDescriptionLines']) {
    assert.ok(!ran(calls, step), `${step} should not run`);
  }
});

test('processEmail still adds a missing-title row, but flags that the company is already in the sheet', () => {
  const { deps, calls } = makeDeps({
    deepseek: { extractJob: () => ({ company: 'Acme', title: null }) },
    existingRows: [{ row: 7, company: 'ACME', title: 'Software Engineer' }],
  });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.action, 'add');
  assert.equal(outcome.fields.needsCheck, 'title missing; company already in the sheet (row 7)');
  assert.ok(!ran(calls, 'search'));
});

test('processEmail does not look for the company in the sheet when the company itself is missing', () => {
  const { deps } = makeDeps({
    deepseek: { extractJob: () => ({ company: null, title: 'Data Engineer' }) },
    existingRows: [{ row: 7, company: 'Acme', title: 'Software Engineer' }],
  });
  assert.equal(processEmail(email, deps).fields.needsCheck, 'company missing');
});

test('processEmail flags a missing company, and both when both are missing', () => {
  const noCompany = makeDeps({ deepseek: { extractJob: () => ({ company: null, title: 'Data Engineer' }) } });
  assert.equal(processEmail(email, noCompany.deps).fields.needsCheck, 'company missing');
  assert.ok(!ran(noCompany.calls, 'search'));
  const neither = makeDeps({ deepseek: { extractJob: () => ({ company: null, title: null }) } });
  const outcome = processEmail(email, neither.deps);
  assert.equal(outcome.fields.needsCheck, 'company missing; title missing');
  assert.equal(outcome.fields.company, '');
  assert.equal(outcome.fields.position, '');
});

test('processEmail adds a flagged row for the same company under a different title', () => {
  const { deps } = makeDeps({ existingRows: [{ row: 4, company: 'Acme', title: 'Software Engineer' }] });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.action, 'add');
  assert.equal(outcome.fields.needsCheck, 'possible duplicate of row 4');
  assert.equal(outcome.fields.url, 'https://jobs.example/acme/1');
});

test('processEmail leaves URL and description empty, and does not fetch, when no posting is confidently matched', () => {
  const unsure = [
    { index: null, confidence: 0.9, exists: 0.9 },
    { index: 0, confidence: 0.79, exists: 0.9 },
    { index: 0, confidence: 0.9, exists: 0.69 },
  ];
  for (const pick of unsure) {
    const { deps, calls } = makeDeps({ jev: { pickPosting: () => pick } });
    const outcome = processEmail(email, deps);
    assert.equal(outcome.action, 'add', JSON.stringify(pick));
    assert.equal(outcome.fields.needsCheck, 'no confident matching posting', JSON.stringify(pick));
    assert.equal(outcome.fields.url, '');
    assert.equal(outcome.fields.description, '');
    assert.ok(!ran(calls, 'fetchPage'), JSON.stringify(pick));
  }
});

test('processEmail keeps the URL but flags a page that could not be read', () => {
  const { deps, calls } = makeDeps({ deepseek: { fetchPage: () => null } });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.fields.needsCheck, 'page could not be read');
  assert.equal(outcome.fields.url, 'https://jobs.example/acme/1');
  assert.equal(outcome.fields.description, '');
  assert.ok(!ran(calls, 'pickDescriptionLines'));
});

test('processEmail keeps the URL but flags a page with no description found', () => {
  const { deps } = makeDeps({ deepseek: { pickDescriptionLines: () => null } });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.fields.needsCheck, 'description not found');
  assert.equal(outcome.fields.url, 'https://jobs.example/acme/1');
  assert.equal(outcome.fields.description, '');
});

test('processEmail joins several flags with "; " in the order the steps run', () => {
  const { deps } = makeDeps({
    jev: { isConfirmation: () => 0.5, pickPosting: () => ({ index: null, confidence: 0.9, exists: 0.9 }) },
    existingRows: [{ row: 4, company: 'Acme', title: 'Software Engineer' }],
  });
  assert.equal(
    processEmail(email, deps).fields.needsCheck,
    'unsure this is an application confirmation; possible duplicate of row 4; no confident matching posting',
  );
});

test('processEmail passes errors from the services up unchanged', () => {
  const retryable = fail('retryable', 'rate limited');
  const first = makeDeps({ jev: { isConfirmation: () => { throw retryable; } } });
  assert.throws(() => processEmail(email, first.deps), (e) => e === retryable);
  const fatal = fail('fatal', 'no balance');
  const second = makeDeps({ deepseek: { search: () => { throw fatal; } } });
  assert.throws(() => processEmail(email, second.deps), (e) => e === fatal);
});

// ---- runBatch ----

const emailWith = (id) => ({ ...email, id, link: `https://mail.google.com/mail/u/0/#all/${id}` });

const addOutcome = () => ({
  action: 'add',
  reason: 'added',
  fields: { url: 'https://jobs.example/1', position: 'Data Engineer', company: 'Acme' },
  job: { company: 'Acme', title: 'Data Engineer' },
});

// Runs runBatch with recording fakes. `process` is the only thing most tests change.
function batch(overrides = {}) {
  const rows = [];
  const logs = [];
  const args = {
    emails: [emailWith('m1')],
    processed: new Set(),
    existingRows: [],
    nextRow: 15,
    process: () => addOutcome(),
    writeRow: (fields) => rows.push(fields),
    writeLog: (entry, preview) => logs.push({ entry, preview }),
    now: () => 0,
    deadline: 1000,
    preview: false,
    ...overrides,
  };
  return { args, rows, logs, run: () => runBatch(args) };
}

test('runBatch does not process emails that were already handled', () => {
  const seen = [];
  const { run } = batch({
    emails: [emailWith('m1'), emailWith('m2')],
    processed: new Set(['m1']),
    process: (e) => (seen.push(e.id), addOutcome()),
  });
  run();
  assert.deepEqual(seen, ['m2']);
});

test('runBatch writes the row and a log entry for an added email, and remembers it for duplicate checks', () => {
  const { args, rows, logs, run } = batch();
  const summary = run();
  assert.deepEqual(summary, { added: 1, skipped: 0, retried: 0, stoppedEarly: false });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].company, 'Acme');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].preview, false);
  assert.deepEqual(logs[0].entry, {
    id: 'm1',
    date: email.date,
    subject: email.subject,
    company: 'Acme',
    title: 'Data Engineer',
    url: 'https://jobs.example/1',
    outcome: 'added',
    reason: 'added',
  });
  assert.deepEqual(args.existingRows, [{ row: 15, company: 'Acme', title: 'Data Engineer' }]);
});

test('runBatch only logs a skipped email', () => {
  const { rows, logs, run } = batch({
    process: () => ({ action: 'skip', reason: 'duplicate of row 3', fields: null, job: { company: 'Acme', title: 'Data Engineer' } }),
  });
  assert.deepEqual(run(), { added: 0, skipped: 1, retried: 0, stoppedEarly: false });
  assert.equal(rows.length, 0);
  assert.equal(logs[0].entry.outcome, 'skipped');
  assert.equal(logs[0].entry.reason, 'duplicate of row 3');
  assert.equal(logs[0].entry.url, '');
});

test('runBatch in preview mode logs but never writes a row, and still tracks the would-be row', () => {
  const { args, rows, logs, run } = batch({ preview: true });
  run();
  assert.equal(rows.length, 0);
  assert.equal(logs[0].preview, true);
  assert.equal(logs[0].entry.outcome, 'added');
  assert.deepEqual(args.existingRows, [{ row: 15, company: 'Acme', title: 'Data Engineer' }]);
});

test('runBatch logs a retryable error as a retry and carries on with the next email', () => {
  const { logs, run } = batch({
    emails: [emailWith('m1'), emailWith('m2')],
    process: (e) => {
      if (e.id === 'm1') throw fail('retryable', 'rate limited');
      return addOutcome();
    },
  });
  assert.deepEqual(run(), { added: 1, skipped: 0, retried: 1, stoppedEarly: false });
  assert.equal(logs[0].entry.outcome, 'retry');
  assert.equal(logs[0].entry.reason, 'rate limited');
  assert.equal(logs[1].entry.outcome, 'added');
});

test('runBatch stops the run on a fatal error or an unexpected one, logging nothing for that email', () => {
  for (const error of [fail('fatal', 'no balance'), new Error('bug')]) {
    const { logs, run } = batch({
      emails: [emailWith('m1'), emailWith('m2')],
      process: () => {
        throw error;
      },
    });
    assert.throws(run, (e) => e === error);
    assert.equal(logs.length, 0);
  }
});

test('runBatch stops before starting an email once the deadline has passed', () => {
  const seen = [];
  let checks = 0;
  const { run } = batch({
    emails: [emailWith('m1'), emailWith('m2'), emailWith('m3')],
    process: (e) => (seen.push(e.id), addOutcome()),
    now: () => (checks++ === 0 ? 0 : 100),
    deadline: 50,
  });
  const summary = run();
  assert.deepEqual(seen, ['m1']);
  assert.equal(summary.stoppedEarly, true);
  assert.equal(summary.added, 1);
});

test('runBatch skips the second of two emails confirming the same application', () => {
  for (const preview of [false, true]) {
    const { deps } = makeDeps();
    const { args, rows, logs, run } = batch({
      emails: [emailWith('m1'), emailWith('m2')],
      preview,
      process: (e, existingRows) => processEmail(e, { ...deps, existingRows }),
    });
    const summary = run();
    assert.equal(summary.added, 1, `preview ${preview}`);
    assert.equal(summary.skipped, 1, `preview ${preview}`);
    assert.equal(rows.length, preview ? 0 : 1);
    assert.equal(logs[1].entry.outcome, 'skipped');
    assert.match(logs[1].entry.reason, /duplicate of row 15/);
  }
});
