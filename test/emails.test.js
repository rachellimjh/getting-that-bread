const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMessage, buildSearchQuery, SEARCH_TERMS, emailIdFromLink } = require('../src/emails.js');

// Apps Script's Gmail service gives each body as an array of signed bytes (-128 to 127), already
// decoded: not base64 text. (Found on real emails; the Gmail web API differs.) Node's Buffer stands
// in for Apps Script's Utilities.newBlob(bytes).getDataAsString().
const encode = (text) => Array.from(Buffer.from(text, 'utf8'), (byte) => (byte > 127 ? byte - 256 : byte));
const decode = (bytes) => Buffer.from(bytes.map((byte) => byte & 255)).toString('utf8');

const headers = [
  { name: 'From', value: 'Careers <jobs@acme.example>' },
  { name: 'Subject', value: 'Thanks for applying to Acme' },
];
const internalDate = String(Date.UTC(2026, 10, 25, 3, 0, 0));

const message = (payload) => ({ id: 'abc123', internalDate, payload: { headers, ...payload } });

test('parseMessage reads the fields of a plain-text email', () => {
  const email = parseMessage(
    message({ mimeType: 'text/plain', body: { data: encode('We received your application for Data Engineer.') } }),
    decode,
  );
  assert.equal(email.id, 'abc123');
  assert.equal(email.from, 'Careers <jobs@acme.example>');
  assert.equal(email.subject, 'Thanks for applying to Acme');
  assert.equal(email.date.getTime(), Number(internalDate));
  assert.equal(email.link, 'https://mail.google.com/mail/u/0/#all/abc123');
  assert.equal(email.body, 'We received your application for Data Engineer.');
});

test('parseMessage matches header names regardless of case and tolerates a missing subject', () => {
  const email = parseMessage(
    {
      id: 'x',
      internalDate,
      payload: { mimeType: 'text/plain', headers: [{ name: 'from', value: 'a@b.example' }], body: { data: encode('hi') } },
    },
    decode,
  );
  assert.equal(email.from, 'a@b.example');
  assert.equal(email.subject, '');
});

test('parseMessage prefers the text/plain part of a multipart email', () => {
  const email = parseMessage(
    message({
      mimeType: 'multipart/alternative',
      parts: [
        { mimeType: 'text/plain', body: { data: encode('plain version') } },
        { mimeType: 'text/html', body: { data: encode('<p>html version</p>') } },
      ],
    }),
    decode,
  );
  assert.equal(email.body, 'plain version');
});

test('parseMessage turns an HTML-only email into readable text', () => {
  const html =
    '<html><head><style>p{color:red}</style></head><body><p>Thanks &amp; welcome</p>' +
    '<script>alert(1)</script><p>Role: Data&nbsp;Engineer</p></body></html>';
  const email = parseMessage(
    message({
      mimeType: 'multipart/mixed',
      parts: [{ mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: encode(html) } }] }],
    }),
    decode,
  );
  assert.equal(email.body, 'Thanks & welcome Role: Data Engineer');
});

test('parseMessage keeps accented and non-Latin characters intact', () => {
  const text = 'Café – 日本語 engineer';
  const email = parseMessage(message({ mimeType: 'text/plain', body: { data: encode(text) } }), decode);
  assert.equal(email.body, text);
});

test('parseMessage says what it got when body data is not an array of bytes', () => {
  const asBase64Text = message({ mimeType: 'text/plain', body: { data: 'SGVsbG8' } });
  assert.throws(() => parseMessage(asBase64Text, decode), /type string; expected an array of bytes/);
});

test('parseMessage cuts a long body to 4,000 characters', () => {
  const email = parseMessage(
    message({ mimeType: 'text/plain', body: { data: encode('x'.repeat(6000)) } }),
    decode,
  );
  assert.equal(email.body.length, 4000);
});

test('buildSearchQuery limits by start date, skips sent mail and ORs the quoted terms', () => {
  const query = buildSearchQuery(new Date('2026-09-01'), ['a b', 'c']);
  assert.ok(query.includes('after:2026/09/01'));
  assert.ok(query.includes('-from:me'));
  assert.ok(query.includes('("a b" OR "c")'));
});

test('SEARCH_TERMS includes the usual confirmation phrases', () => {
  const terms = SEARCH_TERMS();
  for (const phrase of ['thank you for applying', 'thanks for applying', 'your application', 'application received', 'application submitted']) {
    assert.ok(terms.includes(phrase), phrase);
  }
});

test('SEARCH_TERMS covers confirmations that never say "your application"', () => {
  const subjects = [
    'We have received your CV',
    'Thank you for submitting your resume',
    'You have applied to Acme',
    'You applied for Data Analyst at Acme',
    'Thank you for your interest in joining Acme',
  ];
  for (const subject of subjects) {
    const text = subject.toLowerCase();
    assert.ok(SEARCH_TERMS().some((term) => text.includes(term.toLowerCase())), subject);
  }
});

test('SEARCH_TERMS covers interview, rejection and offer emails', () => {
  const lines = [
    'Invitation to interview at Acme',
    'We would like to invite you for an interview',
    'Complete your online assessment',
    'Your HireVue is ready',
    'You have reached the next round',
    'We will not be moving forward',
    'We have decided to proceed with other candidates',
    'We regret to inform you',
    'You have not been successful',
    'We are pleased to offer you the role',
    'Your offer letter',
  ];
  for (const line of lines) {
    const text = line.toLowerCase();
    assert.ok(SEARCH_TERMS().some((term) => text.includes(term.toLowerCase())), line);
  }
});

test('the whole search stays at or under 1,500 characters', () => {
  // Gmail's own limit is not documented; this keeps the list from growing without anyone noticing.
  const query = buildSearchQuery(new Date('2026-11-01'), SEARCH_TERMS());
  assert.ok(query.length <= 1500, `${query.length} characters`);
});

test('SEARCH_TERMS has no term that a shorter term already covers', () => {
  const terms = SEARCH_TERMS().map((term) => term.toLowerCase());
  for (const term of terms) {
    const covering = terms.filter((other) => other !== term && ` ${term} `.includes(` ${other} `));
    assert.deepEqual(covering, [], term);
  }
  assert.equal(new Set(terms).size, terms.length);
});

test('emailIdFromLink reads the message ID back out of the link parseMessage makes', () => {
  const email = parseMessage(
    message({ mimeType: 'text/plain', body: { data: encode('hi') } }),
    decode,
  );
  assert.equal(emailIdFromLink(email.link), 'abc123');
});

test('emailIdFromLink gives null for anything that is not such a link', () => {
  for (const value of ['', null, undefined, 'not a link', 'https://example.com/#all/']) {
    assert.equal(emailIdFromLink(value), null, String(value));
  }
});
