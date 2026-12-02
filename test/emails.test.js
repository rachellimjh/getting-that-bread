const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMessage, buildSearchQuery, SEARCH_TERMS } = require('../src/emails.js');

// Gmail sends bodies base64url-encoded. Node's Buffer stands in for Apps Script's decoder.
const encode = (text) => Buffer.from(text, 'utf8').toString('base64url');
const decode = (data) => Buffer.from(data, 'base64url').toString('utf8');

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
