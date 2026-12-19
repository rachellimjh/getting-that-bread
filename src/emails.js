// Turns Gmail API messages into plain Email objects and builds the Gmail search.
if (typeof require !== 'undefined') {
  var { capText } = require('./text.js');
}

var EMAIL_BODY_MAX = 4000;
var MAX_LINKS = 40;
// Query parameters that carry sign-in secrets or tracking. They never leave the script.
var SECRET_PARAM = /token|sig|auth|session|otp|key|password/i;
var TRACKING_PARAM = /^(utm_|trk)|^(trackingid|refid|lipi|eid)$/i;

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
    .replace(/<[^<>]+>/g, ' ') // stops at the next <, so an unclosed tag cannot make this slow
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

// A link without its secret and tracking parameters, or null if it is not a web address. LinkedIn job
// links become their plain form. Apps Script has no URL class, so the parts are found by hand.
function cleanLink(text) {
  const match = /^(https?:\/\/([^/?#\s]+))([^?#\s]*)(\?[^#\s]*)?(#\S*)?$/i.exec(String(text || '').trim());
  if (!match) return null;
  const [, origin, host, path, query, fragment] = match;
  if (/(^|\.)linkedin\.com$/i.test(host) && /\/jobs\/view\//i.test(path)) {
    const ids = path.match(/\d{6,}/g);
    if (ids) return `https://www.linkedin.com/jobs/view/${ids[ids.length - 1]}/`;
  }
  const kept = keptParams((query || '').slice(1));
  // A fragment that reads like a query (#token=abc) is cleaned the same way; a route (#/jobs/1) is kept.
  let tail = fragment || '';
  if (/^#[^/]*=/.test(tail)) {
    const pairs = keptParams(tail.slice(1));
    tail = pairs.length ? `#${pairs.join('&')}` : '';
  }
  return origin + path + (kept.length ? `?${kept.join('&')}` : '') + tail;
}

// The name=value pairs of a query that are neither secrets nor tracking.
function keptParams(text) {
  return text.split('&').filter((pair) => {
    const name = pair.split('=')[0];
    return name && !SECRET_PARAM.test(name) && !TRACKING_PARAM.test(name);
  });
}

// The links of one email: marker(raw) cleans a link, gives it the next number (a repeated link keeps
// its first one) and returns its marker, or '' if it is not a web address or the list is full.
function makeLinkList() {
  const links = [];
  function marker(raw) {
    const clean = cleanLink(raw);
    if (!clean) return '';
    let index = links.indexOf(clean);
    if (index === -1) {
      if (links.length >= MAX_LINKS) return '';
      links.push(clean);
      index = links.length - 1;
    }
    return `[link ${index + 1}]`;
  }
  return { links, marker };
}

// Replace each web address written in the text by its marker. Punctuation that ends a sentence stays
// (trimmed with a loop: a regex here is slow on long runs of dots). A long link that the sender wrapped
// onto the next line leaves a tail such as "Token=abc&sig=x" there: a line right after a marker that is
// one word containing "=" is dropped, so no piece of a secret is sent on.
function markTextLinks(text, list) {
  const marked = text.replace(/https?:\/\/[^\s<>"'\]]+/gi, (url) => {
    let end = url.length;
    while (end > 0 && '.,;:)'.includes(url[end - 1])) end--;
    return list.marker(url.slice(0, end)) + url.slice(end);
  });
  return marked.replace(/(\[link \d+\][.,;:)]*)\r?\n[^\s=]*=\S*(?=\r?\n|$)/g, '$1');
}

// Put each <a href> link's marker after its text, so buttons such as "View job" keep their link.
// Entities in the href (&amp;, &#38;, &#x26;) are decoded first, or a secret after them would not be
// seen as a parameter. No part of a tag runs past the next < or >, and lengths are bounded, so broken
// HTML with no closing > or </a> stays fast.
function markHtmlLinks(html, list) {
  const anchor = /<a\b[^<>]{0,2000}?\bhref\s*=\s*(?:"([^"<>]{0,4000})"|'([^'<>]{0,4000})')[^<>]{0,2000}>([\s\S]{0,2000}?)<\/a>/gi;
  return html.replace(anchor, (all, dq, sq, inner) => {
    const href = (dq !== undefined ? dq : sq)
      .replace(/&#(\d+);/g, (m, code) => String.fromCharCode(Number(code)))
      .replace(/&#x([0-9a-f]+);/gi, (m, code) => String.fromCharCode(parseInt(code, 16)))
      .replace(/&amp;/g, '&');
    return `${inner} ${list.marker(href)} `;
  });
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
  const list = makeLinkList();
  let body = '';
  if (plain) {
    body = markTextLinks(bodyText(plain, bytesToText), list).trim();
  } else if (html) {
    body = markTextLinks(htmlToText(markHtmlLinks(bodyText(html, bytesToText), list)), list);
  }
  return {
    id: msg.id,
    date: new Date(Number(msg.internalDate)),
    from: headerValue(headers, 'From'),
    subject: headerValue(headers, 'Subject'),
    // Links are replaced by [link N] markers before the cut, so long tracking links use none of it.
    body: capText(body, EMAIL_BODY_MAX),
    links: list.links,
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
  module.exports = { parseMessage, buildSearchQuery, SEARCH_TERMS, emailIdFromLink, cleanLink };
}
