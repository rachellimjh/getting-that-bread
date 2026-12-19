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

// Links: collected, cleaned and numbered, so a model can name the posting link by number.
const { cleanLink } = require('../src/emails.js');

test('cleanLink removes secret and tracking parameters but keeps the rest of the query', () => {
  assert.equal(
    cleanLink('https://jobs.example/apply?jobId=123&utm_source=mail&otpToken=abc&midSig=x&trackingId=y&refId=z&trk=t'),
    'https://jobs.example/apply?jobId=123',
  );
  assert.equal(cleanLink('https://jobs.example/apply?session_id=1&apiKey=2&Authorization=3&password=4&lipi=5&eid=6'), 'https://jobs.example/apply');
  assert.equal(cleanLink('https://jobs.example/role/42'), 'https://jobs.example/role/42');
});

test('cleanLink shortens LinkedIn job links to their plain form', () => {
  assert.equal(
    cleanLink('https://www.linkedin.com/comm/jobs/view/4494320594/?trackingId=S6&otpToken=YT'),
    'https://www.linkedin.com/jobs/view/4494320594/',
  );
  assert.equal(
    cleanLink('https://sg.linkedin.com/jobs/view/data-scientist-at-xiaomi-technology-4494320594?position=60'),
    'https://www.linkedin.com/jobs/view/4494320594/',
  );
});

test('cleanLink returns null for mailto, tel and text that is not a web address', () => {
  assert.equal(cleanLink('mailto:hr@acme.example'), null);
  assert.equal(cleanLink('tel:+6512345678'), null);
  assert.equal(cleanLink('not a link'), null);
});

const plain = (text) => message({ mimeType: 'text/plain', body: { data: encode(text) } });
const htmlOnly = (html) => message({ mimeType: 'text/html', body: { data: encode(html) } });

test('parseMessage numbers the links of a plain-text email and marks where they were', () => {
  const email = parseMessage(
    plain(
      'DATA SCIENTIST\nXiaomi Technology\nView job: https://www.linkedin.com/comm/jobs/view/4494320594/?otpToken=YT\n' +
        'View similar jobs\nView job: https://www.linkedin.com/comm/jobs/view/4499154873/?otpToken=YT',
    ),
    decode,
  );
  assert.deepEqual(email.links, [
    'https://www.linkedin.com/jobs/view/4494320594/',
    'https://www.linkedin.com/jobs/view/4499154873/',
  ]);
  assert.ok(email.body.includes('Xiaomi Technology\nView job: [link 1]'));
  assert.ok(email.body.includes('View job: [link 2]'));
  assert.ok(!email.body.includes('otpToken'));
  assert.ok(!email.body.includes('http'));
});

test('parseMessage leaves punctuation after a link in the text', () => {
  const email = parseMessage(plain('See https://jobs.example/role/42. Thanks'), decode);
  assert.deepEqual(email.links, ['https://jobs.example/role/42']);
  assert.equal(email.body, 'See [link 1]. Thanks');
});

test('parseMessage keeps one number for a repeated link', () => {
  const email = parseMessage(plain('A https://jobs.example/r/1?utm_source=a B https://jobs.example/r/1?utm_source=b'), decode);
  assert.deepEqual(email.links, ['https://jobs.example/r/1']);
  assert.equal(email.body, 'A [link 1] B [link 1]');
});

test('parseMessage takes links from the buttons of an HTML-only email', () => {
  const email = parseMessage(
    htmlOnly('<p>Thanks</p><a href="https://jobs.example/apply?jobId=9&amp;utm_source=x">View job</a><a href="mailto:hr@acme.example">Email us</a>'),
    decode,
  );
  assert.deepEqual(email.links, ['https://jobs.example/apply?jobId=9']);
  assert.equal(email.body, 'Thanks View job [link 1] Email us');
});

test('parseMessage keeps at most 40 links', () => {
  const text = Array.from({ length: 45 }, (_, i) => `job https://jobs.example/r/${i}`).join('\n');
  const email = parseMessage(plain(text), decode);
  assert.equal(email.links.length, 40);
  assert.ok(!email.body.includes('[link 41]'));
  assert.ok(!email.body.includes('http'));
});

test('parseMessage gives an empty list when there are no links', () => {
  assert.deepEqual(parseMessage(plain('We received your application.'), decode).links, []);
});

test('parseMessage cuts the body to 4,000 characters after the links are replaced', () => {
  const link = `https://jobs.example/r/1?q=${'a'.repeat(980)}`;
  const email = parseMessage(plain(`${'x'.repeat(3900)} ${link}`), decode);
  assert.equal(email.links.length, 1);
  assert.equal(email.body, `${'x'.repeat(3900)} [link 1]`);
});

// Review fixes: secrets must not slip through entities, fragments or wrapped lines; odd input stays fast.
test('parseMessage decodes numeric entities in an href before cleaning, so no secret slips through', () => {
  for (const amp of ['&#38;', '&#x26;', '&amp;']) {
    const email = parseMessage(htmlOnly(`<a href="https://jobs.example/apply?jobId=9${amp}otpToken=SECRET">View job</a>`), decode);
    assert.deepEqual(email.links, ['https://jobs.example/apply?jobId=9'], amp);
  }
});

test('cleanLink cleans a fragment that looks like a query, and keeps a route fragment', () => {
  assert.equal(cleanLink('https://jobs.example/apply#token=abc&jobId=4'), 'https://jobs.example/apply#jobId=4');
  assert.equal(cleanLink('https://jobs.example/apply#otp=1'), 'https://jobs.example/apply');
  assert.equal(cleanLink('https://jobs.example/#/jobs/123'), 'https://jobs.example/#/jobs/123');
});

test('parseMessage drops the wrapped tail of a long link in a plain-text email', () => {
  const email = parseMessage(plain('View job: https://jobs.example/apply?jobId=12345&otp\nToken=SECRETVALUE&midSig=abc\nThanks'), decode);
  assert.ok(!email.body.includes('SECRET'), email.body);
  assert.equal(email.body, 'View job: [link 1]\nThanks');
});

test('parseMessage stays fast on a link followed by a very long run of punctuation', () => {
  const started = Date.now();
  parseMessage(plain(`https://jobs.example/a${'.'.repeat(200000)}`), decode);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test('parseMessage stays fast on HTML with thousands of unclosed links', () => {
  const started = Date.now();
  parseMessage(htmlOnly('<a x href="https://jobs.example/r"'.repeat(5000)), decode);
  parseMessage(htmlOnly('<a href="https://jobs.example/r">open '.repeat(20000)), decode);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});
