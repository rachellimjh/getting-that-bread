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

// What jev.classify answers. A confident confirmation unless told otherwise.
const verdict = (overrides = {}) => ({ about: 0.95, kind: 'confirmation', confidence: 0.95, ...overrides });

// Fake services with sensible defaults. `calls` records which steps ran, in order.
function makeDeps({ jev = {}, deepseek = {}, existingRows = [] } = {}) {
  const calls = [];
  const results = [{ title: 'Data Engineer - Acme', url: 'https://jobs.example/acme/1', summary: 'Build pipelines' }];
  const fakes = {
    jev: {
      classify: () => (calls.push('classify'), verdict()),
      pickPosting: () => (calls.push('pickPosting'), { index: 0, confidence: 0.9, exists: 0.9 }),
      ...jev,
    },
    deepseek: {
      extractJob: () => (calls.push('extractJob'), { company: 'Acme', title: 'Data Engineer' }),
      matchRow: () => (calls.push('matchRow'), { company: 'Acme', title: 'Data Engineer', sameCompany: [], sameRole: null }),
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
    latestEmail: '',
  });
  assert.ok(calls.includes('search:Acme Data Engineer'));
});

test('processEmail skips an email Jev is confident is not about an application, without any further calls', () => {
  const { deps, calls } = makeDeps({ jev: { classify: () => verdict({ about: 0.1 }) } });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.action, 'skip');
  assert.match(outcome.reason, /^not about an application/);
  assert.equal(outcome.fields, null);
  assert.deepEqual(calls, []);
});

test('processEmail skips an exact duplicate, names the existing row and does not search', () => {
  const { deps, calls } = makeDeps({ existingRows: [{ row: 7, company: 'acme', title: 'Data  Engineer' }] });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.action, 'skip');
  assert.match(outcome.reason, /row 7/);
  assert.deepEqual(outcome.job, { company: 'Acme', title: 'Data Engineer' });
  assert.deepEqual(calls, ['classify', 'extractJob']);
});

const ran = (calls, step) => calls.some((call) => call.startsWith(step));

test('processEmail flags a row when Jev is unsure the email is a confirmation', () => {
  for (const unsure of [{ about: 0.5 }, { confidence: 0.6 }, { about: 0.5, confidence: 0.6 }]) {
    const { deps } = makeDeps({ jev: { classify: () => verdict(unsure) } });
    const outcome = processEmail(email, deps);
    assert.equal(outcome.action, 'add');
    assert.equal(outcome.fields.needsCheck, 'unsure this is an application confirmation', JSON.stringify(unsure));
    assert.equal(outcome.fields.url, 'https://jobs.example/acme/1');
  }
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
    jev: { classify: () => verdict({ about: 0.5 }), pickPosting: () => ({ index: null, confidence: 0.9, exists: 0.9 }) },
    existingRows: [{ row: 4, company: 'Acme', title: 'Software Engineer' }],
  });
  assert.equal(
    processEmail(email, deps).fields.needsCheck,
    'unsure this is an application confirmation; possible duplicate of row 4; no confident matching posting',
  );
});

test('processEmail passes errors from the services up unchanged', () => {
  const retryable = fail('retryable', 'rate limited');
  const first = makeDeps({ jev: { classify: () => { throw retryable; } } });
  assert.throws(() => processEmail(email, first.deps), (e) => e === retryable);
  const fatal = fail('fatal', 'no balance');
  const second = makeDeps({ deepseek: { search: () => { throw fatal; } } });
  assert.throws(() => processEmail(email, second.deps), (e) => e === fatal);
});

// ---- processEmail: interview, rejection and offer emails ----

const twoRows = (status = 'Applied') => [
  { row: 3, company: 'Acme', title: 'Analyst', status: 'Pending Interview' },
  { row: 4, company: 'Acme', title: 'Data Engineer', status },
];
const namesRole = { company: 'Acme', title: 'Data Engineer', sameCompany: [3, 4], sameRole: 4 };
const namesNoRole = { company: 'Acme', title: null, sameCompany: [3, 4], sameRole: null };

// Handles an email of this kind. `match` is what DeepSeek finds, `rows` what the sheet holds.
function update(kind, { match = namesRole, rows = twoRows(), sure = {} } = {}) {
  const { deps, calls } = makeDeps({ jev: { classify: () => verdict({ kind, ...sure }) }, existingRows: rows });
  deps.deepseek.matchRow = () => (calls.push('matchRow'), match);
  return { outcome: processEmail(email, deps), calls };
}

test('processEmail skips other news about an application without any further calls', () => {
  const { outcome, calls } = update('other');
  assert.equal(outcome.action, 'skip');
  assert.match(outcome.reason, /^no status change/);
  assert.deepEqual(calls, []);
});

test('processEmail updates the status of the row a rejection is about, with one DeepSeek call', () => {
  const rows = twoRows();
  const { outcome, calls } = update('rejection', { rows });
  assert.deepEqual(outcome, {
    action: 'update',
    target: rows[1],
    status: 'Rejected',
    note: '',
    reason: 'row 4: Applied -> Rejected',
    fields: null,
    job: { company: 'Acme', title: 'Data Engineer' },
  });
  assert.deepEqual(calls, ['matchRow']);
});

test('processEmail sets Pending Interview for an interview and Offer for an offer', () => {
  assert.equal(update('interview').outcome.status, 'Pending Interview');
  assert.equal(update('offer').outcome.status, 'Offer');
});

test('processEmail shows the matcher the rows that are in the sheet', () => {
  const rows = twoRows();
  const { deps } = makeDeps({ jev: { classify: () => verdict({ kind: 'rejection' }) }, existingRows: rows });
  let received;
  deps.deepseek.matchRow = (...args) => ((received = args), namesRole);
  processEmail(email, deps);
  assert.deepEqual(received, [email, rows]);
});

test('processEmail notes a guessed row together with its old status', () => {
  const { outcome } = update('rejection', { match: namesNoRole });
  assert.equal(outcome.target.row, 4);
  assert.equal(outcome.status, 'Rejected');
  assert.equal(outcome.note, 'role not named, guessed this row (was Applied)');
});

test('processEmail notes what Jev was unsure of, with the old status once at the end', () => {
  const note = (kind, options) => update(kind, options).outcome.note;
  assert.equal(note('rejection', { sure: { about: 0.5 } }), 'unsure this is about an application (was Applied)');
  assert.equal(note('rejection', { sure: { confidence: 0.6 } }), 'unsure this is a rejection (was Applied)');
  assert.equal(note('interview', { sure: { confidence: 0.6 } }), 'unsure this is an interview (was Applied)');
  assert.equal(note('offer', { sure: { confidence: 0.6 }, rows: twoRows('') }), 'unsure this is an offer (was blank)');
  assert.equal(
    note('rejection', { sure: { about: 0.5, confidence: 0.6 }, match: namesNoRole }),
    'unsure this is about an application; unsure this is a rejection; role not named, guessed this row (was Applied)',
  );
});

test("processEmail keeps the owner's own wording in the note when it replaces it", () => {
  const { outcome } = update('offer', { rows: twoRows('Offer call booked') });
  assert.equal(outcome.status, 'Offer');
  assert.equal(outcome.note, 'was Offer call booked');
  assert.equal(update('rejection', { rows: twoRows('Interviewed') }).outcome.note, '');
});

test('processEmail skips a second offer email for a row whose position is blank', () => {
  const rows = [{ row: 3, company: 'Acme', title: '', status: 'Offer' }];
  const { outcome, calls } = update('offer', { rows, match: { ...namesRole, sameCompany: [3], sameRole: null } });
  assert.equal(outcome.action, 'skip');
  assert.equal(outcome.reason, 'row 3 is already Offer');
  assert.deepEqual(calls, ['matchRow']);
});

test('processEmail skips an update when the row already has that status', () => {
  const { outcome } = update('rejection', { rows: twoRows('rejected ') });
  assert.equal(outcome.action, 'skip');
  assert.equal(outcome.reason, 'row 4 is already Rejected');
  assert.deepEqual(outcome.job, { company: 'Acme', title: 'Data Engineer' });
});

test('processEmail keeps a final status, but notes an email that says otherwise', () => {
  const cases = [
    ['interview', 'Rejected', 'interview email arrived but status is Rejected'],
    ['offer', 'Rejected', 'offer email arrived but status is Rejected'],
    ['rejection', 'Offer', 'rejection email arrived but status is Offer'],
  ];
  for (const [kind, status, note] of cases) {
    const { outcome } = update(kind, { rows: twoRows(status) });
    assert.equal(outcome.action, 'update', note);
    assert.equal(outcome.status, null, note);
    assert.equal(outcome.note, note);
    assert.equal(outcome.reason, `row 4: ${note}`);
  }
});

test('processEmail notes an interview but not a rejection when every row is final and no role is named', () => {
  const rows = [{ ...twoRows()[0], status: 'Rejected' }, { ...twoRows()[1], status: 'Offer' }];
  const interview = update('interview', { rows, match: namesNoRole }).outcome;
  assert.equal(interview.status, null);
  assert.equal(interview.note, 'role not named, guessed this row; interview email arrived but status is Offer');
  const rejection = update('rejection', { rows, match: namesNoRole }).outcome;
  assert.equal(rejection.action, 'skip');
  assert.equal(rejection.reason, 'row 4 keeps its status');
});

test("processEmail leaves the owner's own wording alone when an interview email arrives", () => {
  const { outcome } = update('interview', { rows: twoRows('Interviewed, pending results') });
  assert.equal(outcome.action, 'skip');
  assert.equal(outcome.reason, 'row 4 keeps its status');
});

test('processEmail adds a row for an interview that is not in the sheet, and looks up the posting', () => {
  const { outcome } = update('interview', { rows: [], match: { ...namesRole, sameCompany: [], sameRole: null } });
  assert.equal(outcome.action, 'add');
  assert.deepEqual(outcome.fields, {
    date: '',
    url: 'https://jobs.example/acme/1',
    position: 'Data Engineer',
    company: 'Acme',
    description: 'About the role\nYou will build pipelines',
    status: 'Pending Interview',
    needsCheck: 'no earlier application found',
    emailLink: '',
    latestEmail: email.link,
  });
});

test('processEmail adds a row for a rejection that is not in the sheet without looking up the posting', () => {
  const { outcome, calls } = update('rejection', { match: { ...namesRole, title: 'Designer', sameRole: null } });
  assert.equal(outcome.action, 'add');
  assert.equal(outcome.fields.status, 'Rejected');
  assert.equal(outcome.fields.needsCheck, 'possible duplicate of row 3');
  assert.equal(outcome.fields.url, '');
  assert.equal(outcome.fields.description, '');
  assert.deepEqual(calls, ['matchRow']);
});

test('processEmail flags what an update email leaves out when it adds a row, and does not search', () => {
  const nothing = { company: null, title: null, sameCompany: [], sameRole: null };
  const { outcome, calls } = update('offer', { rows: [], match: nothing, sure: { confidence: 0.6 } });
  assert.equal(outcome.fields.needsCheck, 'unsure this is an offer; no earlier application found; company missing; title missing');
  assert.equal(outcome.fields.company, '');
  assert.deepEqual(calls, ['matchRow']);
  const untitled = update('offer', { rows: [], match: { ...nothing, company: 'Acme' } });
  assert.equal(untitled.outcome.fields.needsCheck, 'no earlier application found; title missing');
  assert.ok(!ran(untitled.calls, 'search'));
});

// ---- runBatch ----

const emailWith = (id) => ({ ...email, id, link: `https://mail.google.com/mail/u/0/#all/${id}` });

const addOutcome = () => ({
  action: 'add',
  reason: 'added',
  fields: { url: 'https://jobs.example/1', position: 'Data Engineer', company: 'Acme', status: 'Applied' },
  job: { company: 'Acme', title: 'Data Engineer' },
});

// Runs runBatch with recording fakes. `process` is the only thing most tests change.
function batch(overrides = {}) {
  const rows = [];
  const logs = [];
  const updates = [];
  const args = {
    emails: [emailWith('m1')],
    processed: new Set(),
    existingRows: [],
    nextRow: 15,
    process: () => addOutcome(),
    writeRow: (fields) => rows.push(fields),
    updateRow: (target, change) => updates.push({ row: target.row, ...change }),
    writeLog: (entry, preview) => logs.push({ entry, preview }),
    now: () => 0,
    deadline: 1000,
    preview: false,
    ...overrides,
  };
  return { args, rows, logs, updates, run: () => runBatch(args) };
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
  assert.deepEqual(summary, { added: 1, updated: 0, skipped: 0, retried: 0, failed: 0, stoppedEarly: false });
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
  assert.deepEqual(args.existingRows, [{ row: 15, company: 'Acme', title: 'Data Engineer', status: 'Applied' }]);
});

test('runBatch only logs a skipped email', () => {
  const { rows, logs, run } = batch({
    process: () => ({ action: 'skip', reason: 'duplicate of row 3', fields: null, job: { company: 'Acme', title: 'Data Engineer' } }),
  });
  assert.deepEqual(run(), { added: 0, updated: 0, skipped: 1, retried: 0, failed: 0, stoppedEarly: false });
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
  assert.deepEqual(args.existingRows, [{ row: 15, company: 'Acme', title: 'Data Engineer', status: 'Applied' }]);
});

test('runBatch logs a retryable error as a retry and carries on with the next email', () => {
  const { logs, run } = batch({
    emails: [emailWith('m1'), emailWith('m2')],
    process: (e) => {
      if (e.id === 'm1') throw fail('retryable', 'rate limited');
      return addOutcome();
    },
  });
  assert.deepEqual(run(), { added: 1, updated: 0, skipped: 0, retried: 1, failed: 0, stoppedEarly: false });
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

const updateOutcome = (target, overrides = {}) => ({
  action: 'update',
  target,
  status: 'Rejected',
  note: 'a note',
  reason: 'row 4: Applied -> Rejected',
  fields: null,
  job: { company: 'Acme', title: 'Data Engineer' },
  ...overrides,
});

test('runBatch updates the row and logs it, without adding one', () => {
  const existingRows = twoRows();
  const { rows, logs, updates, run } = batch({ existingRows, process: () => updateOutcome(existingRows[1]) });
  assert.deepEqual(run(), { added: 0, updated: 1, skipped: 0, retried: 0, failed: 0, stoppedEarly: false });
  assert.deepEqual(updates, [{ row: 4, status: 'Rejected', note: 'a note', link: emailWith('m1').link }]);
  assert.equal(rows.length, 0);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].entry.outcome, 'updated');
  assert.equal(logs[0].entry.reason, 'row 4: Applied -> Rejected');
  assert.equal(logs[0].entry.company, 'Acme');
  assert.equal(existingRows[1].status, 'Rejected');
});

test('runBatch in preview mode logs an update but leaves the sheet alone, and still tracks the status', () => {
  const existingRows = twoRows();
  const { logs, updates, run } = batch({ preview: true, existingRows, process: () => updateOutcome(existingRows[1]) });
  assert.equal(run().updated, 1);
  assert.equal(updates.length, 0);
  assert.equal(logs[0].entry.outcome, 'updated');
  assert.equal(logs[0].preview, true);
  assert.equal(existingRows[1].status, 'Rejected');
});

test('runBatch keeps the status it knows when an update only adds a note', () => {
  const existingRows = twoRows('Offer');
  const { updates, run } = batch({ existingRows, process: () => updateOutcome(existingRows[1], { status: null }) });
  run();
  assert.equal(updates[0].status, null);
  assert.equal(existingRows[1].status, 'Offer');
});

test('runBatch leaves an email for the next run when its row has moved, and carries on', () => {
  const existingRows = twoRows();
  const { logs, run } = batch({
    emails: [emailWith('m1'), emailWith('m2')],
    existingRows,
    process: (e) => (e.id === 'm1' ? updateOutcome(existingRows[1]) : addOutcome()),
    updateRow: () => {
      throw fail('retryable', 'row 4 changed during the run');
    },
  });
  assert.deepEqual(run(), { added: 1, updated: 0, skipped: 0, retried: 1, failed: 0, stoppedEarly: false });
  assert.equal(logs.length, 2);
  assert.equal(logs[0].entry.outcome, 'retry');
  assert.equal(logs[0].entry.reason, 'row 4 changed during the run');
  assert.equal(existingRows[1].status, 'Applied');
});

test('runBatch handles a confirmation and then a rejection for the same new application', () => {
  for (const preview of [false, true]) {
    const kinds = { m1: 'confirmation', m2: 'rejection' };
    const { deps } = makeDeps({ jev: { classify: (e) => verdict({ kind: kinds[e.id] }) } });
    const { args, rows, logs, updates, run } = batch({
      emails: [emailWith('m1'), emailWith('m2')],
      preview,
      process: (e, existingRows) => processEmail(e, { ...deps, existingRows }),
    });
    assert.deepEqual(run(), { added: 1, updated: 1, skipped: 0, retried: 0, failed: 0, stoppedEarly: false });
    assert.equal(rows.length, preview ? 0 : 1);
    assert.deepEqual(updates, preview ? [] : [{ row: 15, status: 'Rejected', note: '', link: emailWith('m2').link }]);
    assert.equal(logs[1].entry.reason, 'row 15: Applied -> Rejected');
    assert.deepEqual(args.existingRows, [{ row: 15, company: 'Acme', title: 'Data Engineer', status: 'Rejected' }]);
  }
});

test('runBatch remembers a row added without company or title as blank text, as the sheet would give it', () => {
  const { deps } = makeDeps({ deepseek: { extractJob: () => ({ company: null, title: null }) } });
  const { args, run } = batch({ process: (e, existingRows) => processEmail(e, { ...deps, existingRows }) });
  run();
  assert.deepEqual(args.existingRows, [{ row: 15, company: '', title: '', status: 'Applied' }]);
});

const failing = { process: () => { throw fail('retryable', 'status 500'); } };

test('runBatch gives up on an email after five failed tries and carries on', () => {
  const { logs, run } = batch({
    emails: [emailWith('m1'), emailWith('m2')],
    tries: new Map([['m1', 4]]),
    process: (e) => (e.id === 'm1' ? failing.process() : addOutcome()),
  });
  assert.deepEqual(run(), { added: 1, updated: 0, skipped: 0, retried: 0, failed: 1, stoppedEarly: false });
  assert.equal(logs[0].entry.outcome, 'failed');
  assert.equal(logs[0].entry.reason, 'gave up after 5 tries: status 500');
});

test('runBatch still retries before the fifth try, and never gives up in preview mode', () => {
  const fourth = batch({ ...failing, tries: new Map([['m1', 3]]) });
  assert.equal(fourth.run().retried, 1);
  assert.equal(fourth.logs[0].entry.outcome, 'retry');
  const preview = batch({ ...failing, tries: new Map([['m1', 4]]), preview: true });
  assert.equal(preview.run().failed, 0);
  assert.equal(preview.logs[0].entry.outcome, 'retry');
});

// Tracing (Langfuse): finding the posting is one span around the search, pick and fetch calls.
const { recordingTracer } = require('./helpers.js');

test('findPosting runs inside a find-posting span with the job in, and the URL and its own flags out', () => {
  const { deps } = makeDeps({
    existingRows: [{ row: 4, company: 'Acme', title: 'Software Engineer' }],
    jev: { pickPosting: () => ({ index: 0, confidence: 0.2, exists: 0.9 }) },
  });
  const { tracer, events } = recordingTracer();
  deps.tracer = tracer;
  processEmail(email, deps);
  const span = events.find((e) => e.name === 'find-posting');
  assert.equal(span.type, 'span');
  assert.deepEqual(span.input, { company: 'Acme', title: 'Data Engineer' });
  // "possible duplicate of row 4" was flagged before the search, so it is not this span's.
  assert.deepEqual(span.described.output, { url: '', flags: ['no confident matching posting'], source: 'search' });
});

// The posting link from the email: used instead of the search when its page has a job description.
const LINK = 'https://jobs.example/acme/7';
const withLink = (overrides = {}) => () => ({ company: 'Acme', title: 'Data Engineer', postingUrl: LINK, ...overrides });

test('a confirmation with a posting link reads that page and does not search', () => {
  const { deps, calls } = makeDeps({ deepseek: { extractJob: withLink() } });
  const outcome = processEmail(email, deps);
  assert.deepEqual(calls, ['classify', `fetchPage:${LINK}`, 'pickDescriptionLines']); // the stand-in extractJob does not record itself
  assert.equal(outcome.fields.url, LINK);
  assert.equal(outcome.fields.description, 'About the role\nYou will build pipelines');
  assert.equal(outcome.fields.needsCheck, '');
});

test('a posting link whose page cannot be read keeps the link and flags it, without searching', () => {
  const { deps, calls } = makeDeps({ deepseek: { extractJob: withLink(), fetchPage: (url) => (calls.push(`fetchPage:${url}`), null) } });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.fields.url, LINK);
  assert.equal(outcome.fields.description, '');
  assert.equal(outcome.fields.needsCheck, 'page could not be read');
  assert.ok(!ran(calls, 'search'));
});

test('a posting link whose page has no job description falls back to the search', () => {
  let picks = 0;
  const { deps, calls } = makeDeps({
    deepseek: {
      extractJob: withLink(),
      // The email link's page (first read) has no description; the search result's page has one.
      pickDescriptionLines: () => (calls.push('pickDescriptionLines'), ++picks === 1 ? null : { start: 2, end: 3 }),
    },
  });
  const outcome = processEmail(email, deps);
  assert.deepEqual(calls, [
    'classify', `fetchPage:${LINK}`, 'pickDescriptionLines',
    'search:Acme Data Engineer', 'pickPosting', 'fetchPage:https://jobs.example/acme/1', 'pickDescriptionLines',
  ]);
  assert.equal(outcome.fields.url, 'https://jobs.example/acme/1');
  assert.equal(outcome.fields.description, 'About the role\nYou will build pipelines');
  assert.equal(outcome.fields.needsCheck, 'email link was not a job posting');
  const traced = makeDeps({
    deepseek: { extractJob: withLink(), pickDescriptionLines: () => (++picks % 2 === 1 ? null : { start: 2, end: 3 }) },
  });
  const { tracer, events } = recordingTracer();
  traced.deps.tracer = tracer;
  processEmail(email, traced.deps);
  assert.equal(events.find((e) => e.name === 'find-posting').described.output.source, 'search');
});

test('a posting link is used even when the title is missing', () => {
  const { deps, calls } = makeDeps({ deepseek: { extractJob: withLink({ title: null }) } });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.fields.url, LINK);
  assert.equal(outcome.fields.description, 'About the role\nYou will build pipelines');
  assert.equal(outcome.fields.needsCheck, 'title missing');
  assert.ok(!ran(calls, 'search'));
});

test('without a title, a posting link with no job description is kept with a flag, and nothing is searched', () => {
  const { deps, calls } = makeDeps({
    deepseek: { extractJob: withLink({ title: null }), pickDescriptionLines: () => (calls.push('pickDescriptionLines'), null) },
  });
  const outcome = processEmail(email, deps);
  assert.equal(outcome.fields.url, LINK);
  assert.equal(outcome.fields.needsCheck, 'title missing; email link page had no job description');
  assert.ok(!ran(calls, 'search'));
});

test('a posting link with no job description is kept when the search finds nothing better', () => {
  const { deps, calls } = makeDeps({
    deepseek: { extractJob: withLink(), pickDescriptionLines: () => (calls.push('pickDescriptionLines'), null) },
    jev: { pickPosting: () => (calls.push('pickPosting'), { index: 0, confidence: 0.3, exists: 0.9 }) },
  });
  const { tracer, events } = recordingTracer();
  deps.tracer = tracer;
  const outcome = processEmail(email, deps);
  assert.ok(ran(calls, 'search'));
  assert.equal(outcome.fields.url, LINK);
  assert.equal(outcome.fields.needsCheck, 'email link page had no job description');
  assert.equal(events.find((e) => e.name === 'find-posting').described.output.source, 'email');
});

test('an exact duplicate is still skipped before any page is read, even with a posting link', () => {
  const { deps, calls } = makeDeps({
    deepseek: { extractJob: withLink() },
    existingRows: [{ row: 7, company: 'Acme', title: 'Data Engineer' }],
  });
  assert.equal(processEmail(email, deps).action, 'skip');
  assert.ok(!ran(calls, 'fetchPage'));
});

test('find-posting records whether the link came from the email or the search', () => {
  for (const [extractJob, source] of [[withLink(), 'email'], [undefined, 'search']]) {
    const { deps } = makeDeps({ deepseek: extractJob ? { extractJob } : {} });
    const { tracer, events } = recordingTracer();
    deps.tracer = tracer;
    processEmail(email, deps);
    assert.equal(events.find((e) => e.name === 'find-posting').described.output.source, source);
    assert.ok(events.some((e) => e.metadata && e.metadata.posting_source === source), source);
  }
});
