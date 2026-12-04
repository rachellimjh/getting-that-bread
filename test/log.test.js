const test = require('node:test');
const assert = require('node:assert/strict');
const { LOG_HEADERS, buildLogRow, processedIds } = require('../src/log.js');

const entry = (overrides = {}) => ({
  id: 'm1',
  date: new Date('2026-11-25'),
  subject: 'Thanks for applying',
  company: 'Acme',
  title: 'Data Engineer',
  url: 'https://jobs.example/acme/1',
  outcome: 'added',
  reason: 'ok',
  ...overrides,
});

const cell = (row, header) => row[LOG_HEADERS().indexOf(header)];

test('LOG_HEADERS lists the log columns from the design', () => {
  assert.deepEqual(LOG_HEADERS(), [
    'Message ID', 'Email Date', 'Subject', 'Company', 'Title', 'URL', 'Outcome', 'Reason', 'Preview',
  ]);
});

test('buildLogRow puts each value under its header', () => {
  const row = buildLogRow(entry(), false);
  assert.equal(row.length, LOG_HEADERS().length);
  assert.equal(cell(row, 'Message ID'), 'm1');
  assert.equal(cell(row, 'Email Date').getTime(), new Date('2026-11-25').getTime());
  assert.equal(cell(row, 'Subject'), 'Thanks for applying');
  assert.equal(cell(row, 'Company'), 'Acme');
  assert.equal(cell(row, 'Title'), 'Data Engineer');
  assert.equal(cell(row, 'URL'), 'https://jobs.example/acme/1');
  assert.equal(cell(row, 'Outcome'), 'added');
  assert.equal(cell(row, 'Reason'), 'ok');
  assert.equal(cell(row, 'Preview'), '');
});

test('buildLogRow marks preview runs in the Preview cell', () => {
  assert.equal(cell(buildLogRow(entry(), true), 'Preview'), 'preview');
});

test('buildLogRow writes missing values as empty cells and protects formula-like text', () => {
  const row = buildLogRow(entry({ company: null, title: undefined, url: '', subject: '=2+2' }), false);
  assert.equal(cell(row, 'Company'), '');
  assert.equal(cell(row, 'Title'), '');
  assert.equal(cell(row, 'URL'), '');
  assert.equal(cell(row, 'Subject'), "'=2+2");
});

test('processedIds counts real added and skipped emails but not retries or previews', () => {
  const rows = [
    LOG_HEADERS(),
    buildLogRow(entry({ id: 'added-real', outcome: 'added' }), false),
    buildLogRow(entry({ id: 'skipped-real', outcome: 'skipped' }), false),
    buildLogRow(entry({ id: 'retry', outcome: 'retry' }), false),
    buildLogRow(entry({ id: 'added-preview', outcome: 'added' }), true),
    buildLogRow(entry({ id: 'skipped-preview', outcome: 'skipped' }), true),
  ];
  assert.deepEqual([...processedIds(rows)].sort(), ['added-real', 'skipped-real']);
});

test('processedIds copes with a message ID that Sheets stored as a number', () => {
  // Rows as Sheets returns them: an all-digit ID comes back as a number, not text.
  const rows = [[1234567890123456, new Date('2026-11-25'), 'subject', '', '', '', 'added', 'added', '']];
  assert.ok(processedIds(rows).has('1234567890123456'));
});

test('processedIds also counts an email that already has a row in the sheet, found by its Email Link', () => {
  const links = ['https://mail.google.com/mail/u/0/#all/m9', '', 'not a link'];
  assert.deepEqual([...processedIds([], links)], ['m9']);
});
