const test = require('node:test');
const assert = require('node:assert/strict');
const { processEmail } = require('../src/pipeline.js');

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
