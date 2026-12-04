const test = require('node:test');
const assert = require('node:assert/strict');
const { processEmail } = require('../src/pipeline.js');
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
