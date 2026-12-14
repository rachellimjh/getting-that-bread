const test = require('node:test');
const assert = require('node:assert/strict');
const {
  REQUIRED_HEADERS,
  mapHeaders,
  missingHeaders,
  headerCount,
  buildRow,
  addNote,
  rowStillMatches,
  findDuplicate,
  findCompanyRow,
} = require('../src/sheet.js');

// The sheet's real header order once setup has added the script's own columns.
const HEADER_ROW = [
  'Date Applied', 'URL', 'Position', 'Company', 'Job Description', 'Status',
  'Salary', 'Resume points used', 'Comments', 'Needs Check', 'Email Link', 'Latest Email',
];

const fields = (overrides = {}) => ({
  date: new Date('2026-11-25'),
  url: 'https://jobs.example/acme/1',
  position: 'Data Engineer',
  company: 'Acme',
  description: 'Build pipelines.',
  status: 'Applied',
  needsCheck: '',
  emailLink: 'https://mail.google.com/mail/u/0/#all/abc',
  latestEmail: '',
  ...overrides,
});

test('the required headers match the design', () => {
  assert.deepEqual(REQUIRED_HEADERS(), [
    'Date Applied', 'URL', 'Position', 'Company', 'Job Description', 'Status', 'Needs Check', 'Email Link',
    'Latest Email',
  ]);
});

test('mapHeaders finds each required column by name', () => {
  const map = mapHeaders(HEADER_ROW);
  assert.equal(map['Date Applied'], 0);
  assert.equal(map['Company'], 3);
  assert.equal(map['Needs Check'], 9);
  assert.equal(map['Email Link'], 10);
});

test('mapHeaders ignores case and stray spaces in the sheet headers', () => {
  const map = mapHeaders([' date applied ', 'url', 'POSITION', 'company ', 'Job Description', 'status', 'needs check', 'Email Link', 'latest email']);
  assert.equal(map['Date Applied'], 0);
  assert.equal(map['Position'], 2);
  assert.equal(map['Company'], 3);
});

test('mapHeaders names the header that is missing', () => {
  assert.throws(() => mapHeaders(HEADER_ROW.filter((h) => h !== 'Needs Check')), /Needs Check/);
});

test('mapHeaders tells the user to run setup', () => {
  assert.throws(() => mapHeaders(HEADER_ROW.filter((h) => h !== 'Status')), /Status.*setup/);
});

test('missingHeaders lists every required header for a brand-new, empty tab', () => {
  assert.deepEqual(missingHeaders([]), REQUIRED_HEADERS());
  assert.deepEqual(missingHeaders(['']), REQUIRED_HEADERS());
});

test('missingHeaders lists only what an existing tab lacks, and nothing for a complete one', () => {
  assert.deepEqual(missingHeaders(HEADER_ROW.slice(0, 9)), ['Needs Check', 'Email Link', 'Latest Email']);
  assert.deepEqual(missingHeaders(['Date Applied', 'URL', 'Position', 'Company']), ['Job Description', 'Status', 'Needs Check', 'Email Link', 'Latest Email']);
  assert.deepEqual(missingHeaders(HEADER_ROW), []);
});

test('missingHeaders ignores case and stray spaces, and extra columns of the owner\'s', () => {
  assert.deepEqual(missingHeaders([...HEADER_ROW.slice(0, 9), ' needs check ']), ['Email Link', 'Latest Email']);
  assert.deepEqual(missingHeaders([...HEADER_ROW, 'Interview Date']), []);
});

test('missingHeaders asks only for Latest Email in a tab set up before status updates', () => {
  assert.deepEqual(missingHeaders(HEADER_ROW.slice(0, 11)), ['Latest Email']);
});

test('headerCount is the position of the last non-empty header, so new ones go after it', () => {
  assert.equal(headerCount([]), 0);
  assert.equal(headerCount(['']), 0);
  assert.equal(headerCount(HEADER_ROW.slice(0, 9)), 9);
  assert.equal(headerCount(['A', '', 'B', '', '']), 3);
});

test('buildRow puts each value in its column and leaves the owner\'s columns empty', () => {
  const row = buildRow(mapHeaders(HEADER_ROW), fields());
  assert.equal(row.length, 12);
  assert.equal(row[0].getTime(), new Date('2026-11-25').getTime());
  assert.equal(row[1], 'https://jobs.example/acme/1');
  assert.equal(row[2], 'Data Engineer');
  assert.equal(row[3], 'Acme');
  assert.equal(row[4], 'Build pipelines.');
  assert.equal(row[5], 'Applied');
  assert.deepEqual([row[6], row[7], row[8]], ['', '', '']);
  assert.equal(row[9], '');
  assert.equal(row[10], 'https://mail.google.com/mail/u/0/#all/abc');
});

test('buildRow writes needs-check reasons into Needs Check', () => {
  const row = buildRow(mapHeaders(HEADER_ROW), fields({ needsCheck: 'title missing' }));
  assert.equal(row[9], 'title missing');
});

test('buildRow writes the latest email link, and leaves it empty when there is none', () => {
  const map = mapHeaders(HEADER_ROW);
  const link = 'https://mail.google.com/mail/u/0/#all/def';
  assert.equal(buildRow(map, fields({ latestEmail: link }))[11], link);
  assert.equal(buildRow(map, fields({ latestEmail: undefined }))[11], '');
});

test('buildRow leaves Date Applied empty when the date is not known', () => {
  assert.equal(buildRow(mapHeaders(HEADER_ROW), fields({ date: '' }))[0], '');
});

test('addNote adds to what is already in Needs Check', () => {
  assert.equal(addNote('', 'a'), 'a');
  assert.equal(addNote('a', 'b'), 'a; b');
  assert.equal(addNote('a', ''), 'a');
});

test('addNote does not repeat a note that is already there', () => {
  assert.equal(addNote('a; b', 'b'), 'a; b');
  assert.equal(addNote('a; b; c', 'b; c'), 'a; b; c');
  assert.equal(addNote('title missing too', 'title missing'), 'title missing too; title missing');
});

test('rowStillMatches accepts the same company and position ignoring case and spacing', () => {
  const map = mapHeaders(HEADER_ROW);
  const values = buildRow(map, fields());
  assert.equal(rowStillMatches(values, map, { row: 4, company: 'ACME ', title: 'data  engineer', status: 'Applied' }), true);
});

test('rowStillMatches rejects a row that now holds another application', () => {
  const map = mapHeaders(HEADER_ROW);
  const values = buildRow(map, fields({ company: 'BCG', position: 'AI Engineer' }));
  assert.equal(rowStillMatches(values, map, { row: 4, company: 'BCG', title: 'AI Scientist', status: 'Applied' }), false);
  assert.equal(rowStillMatches(values, map, { row: 4, company: 'UBS', title: 'AI Engineer', status: 'Applied' }), false);
});

test('rowStillMatches rejects a row whose status the owner changed during the run', () => {
  const map = mapHeaders(HEADER_ROW);
  const values = buildRow(map, fields({ status: 'Offer' }));
  assert.equal(rowStillMatches(values, map, { row: 4, company: 'Acme', title: 'Data Engineer', status: 'Applied' }), false);
  assert.equal(rowStillMatches(values, map, { row: 4, company: 'Acme', title: 'Data Engineer', status: 'offer ' }), true);
});

test('buildRow cuts the job description to 5,000 characters', () => {
  const row = buildRow(mapHeaders(HEADER_ROW), fields({ description: 'x'.repeat(6000) }));
  assert.equal(row[4].length, 5000);
});

test('buildRow stores text that looks like a formula as plain text', () => {
  const row = buildRow(
    mapHeaders(HEADER_ROW),
    fields({ company: '=HYPERLINK("x")', description: '- Build things' }),
  );
  assert.equal(row[3], '\'=HYPERLINK("x")');
  assert.equal(row[4], "'- Build things");
});

const rows = [
  { row: 2, company: 'UBS', title: 'Graduate Talent Program' },
  { row: 3, company: 'BCG', title: 'Forward Deployed AI Engineer (For 2027 intake)' },
];

test('findDuplicate finds the same company and title ignoring case, spacing and punctuation', () => {
  assert.deepEqual(findDuplicate(rows, 'ubs ', 'graduate  talent-program'), { kind: 'exact', row: 2 });
});

test('findDuplicate reports the same company under a different title as possible', () => {
  assert.deepEqual(
    findDuplicate(rows, 'BCG', 'Forward Deployed AI Scientist (For 2027 intake)'),
    { kind: 'possible', row: 3 },
  );
});

test('findDuplicate prefers an exact match over a possible one', () => {
  const two = [
    { row: 3, company: 'BCG', title: 'Engineer' },
    { row: 4, company: 'BCG', title: 'Scientist' },
  ];
  assert.deepEqual(findDuplicate(two, 'BCG', 'Scientist'), { kind: 'exact', row: 4 });
});

test('findDuplicate returns null for a different company or an unknown company or title', () => {
  assert.equal(findDuplicate(rows, 'OpenAI', 'FDE'), null);
  assert.equal(findDuplicate(rows, null, 'FDE'), null);
  assert.equal(findDuplicate(rows, 'UBS', null), null);
});

test('findDuplicate does not treat punctuation-only names as matching blank sheet rows', () => {
  const withBlank = [{ row: 5, company: '', title: '' }];
  assert.equal(findDuplicate(withBlank, '---', '---'), null);
});

test('findCompanyRow returns the first row for the company, ignoring case and punctuation', () => {
  const sameCompany = [
    { row: 3, company: 'BCG', title: 'Engineer' },
    { row: 4, company: 'BCG', title: 'Scientist' },
  ];
  assert.equal(findCompanyRow(sameCompany, ' bcg.'), 3);
});

test('findCompanyRow returns null for another company, no company, or a blank sheet row', () => {
  assert.equal(findCompanyRow(rows, 'OpenAI'), null);
  assert.equal(findCompanyRow(rows, null), null);
  assert.equal(findCompanyRow([{ row: 5, company: '', title: '' }], '---'), null);
});
