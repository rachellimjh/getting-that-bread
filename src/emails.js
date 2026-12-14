// Turns Gmail API messages into plain Email objects and builds the Gmail search.
if (typeof require !== 'undefined') {
  var { capText } = require('./text.js');
}

var EMAIL_BODY_MAX = 4000;

// Phrases that application emails usually contain. Each email they bring in costs one Jev call, once.
// Gmail matches a quoted phrase anywhere in the email, so 'your application' already covers
// 'we received your application'. Jev filters out matches that are not about an application.
function SEARCH_TERMS() {
  return [
    // confirmations
    'thank you for applying',
    'thanks for applying',
    'your application',
    'application received',
    'application submitted',
    'application has been received',
    'application has been submitted',
    'application was submitted',
    'successfully applied',
    'successfully submitted',
    'received your resume',
    'received your CV',
    'submitting your resume',
    'submitting your CV',
    'you applied for',
    'you have applied',
    'applying to',
    'your interest in joining',
    'your interest in the position',
    'your interest in the role',
    // interviews and assessments
    'interview invitation',
    'invitation to interview',
    'invite you to interview',
    'invite you for an interview',
    'invite you to an interview',
    'schedule an interview',
    'your interview',
    'interview with',
    'video interview',
    'online assessment',
    'coding assessment',
    'technical assessment',
    'hirevue',
    'next round',
    'next stage',
    // rejections
    'moving forward with',
    'not be moving forward',
    'not to move forward',
    'not be progressing',
    'other candidates',
    'regret to inform',
    'not been successful',
    'been unsuccessful',
    'your candidacy',
    // offers
    'pleased to offer you',
    'delighted to offer you',
    'offer of employment',
    'offer letter',
  ];
}

function headerValue(headers, name) {
  const found = headers.find((h) => h.name.toLowerCase() === name.toLowerCase());
  return found ? found.value : '';
}

// First part (searching nested parts) with this MIME type and some body data.
function findPart(part, mimeType) {
  if (part.mimeType === mimeType && part.body && part.body.data) return part;
  for (const child of part.parts || []) {
    const found = findPart(child, mimeType);
    if (found) return found;
  }
  return null;
}

function htmlToText(html) {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

// Apps Script's Gmail service gives a body's data as an array of signed bytes, already decoded
// (not base64 text as the Gmail web API does). `bytesToText` turns those bytes into a string.
function bodyText(part, bytesToText) {
  const data = part.body.data;
  if (!Array.isArray(data)) {
    throw new Error(`Gmail gave message body data of type ${typeof data}; expected an array of bytes.`);
  }
  return bytesToText(data);
}

// `msg` is a Gmail users.messages.get result (format: full) from Apps Script's Gmail service.
function parseMessage(msg, bytesToText) {
  const headers = msg.payload.headers || [];
  const plain = findPart(msg.payload, 'text/plain');
  const html = findPart(msg.payload, 'text/html');
  let body = '';
  if (plain) {
    body = bodyText(plain, bytesToText).trim();
  } else if (html) {
    body = htmlToText(bodyText(html, bytesToText));
  }
  return {
    id: msg.id,
    date: new Date(Number(msg.internalDate)),
    from: headerValue(headers, 'From'),
    subject: headerValue(headers, 'Subject'),
    body: capText(body, EMAIL_BODY_MAX),
    link: `https://mail.google.com/mail/u/0/#all/${msg.id}`,
  };
}

// e.g. after:2026/09/01 -from:me ("thank you for applying" OR "your application")
function buildSearchQuery(startDate, terms) {
  const day = startDate.toISOString().slice(0, 10).replace(/-/g, '/');
  const phrases = terms.map((term) => `"${term}"`).join(' OR ');
  return `after:${day} -from:me (${phrases})`;
}

// The Gmail message ID inside a link made by parseMessage, or null if the text is not such a link.
function emailIdFromLink(link) {
  const match = /#all\/([A-Za-z0-9]+)$/.exec(String(link || ''));
  return match ? match[1] : null;
}

if (typeof module !== 'undefined') {
  module.exports = { parseMessage, buildSearchQuery, SEARCH_TERMS, emailIdFromLink };
}
