// The hidden `_log` tab: one row per email looked at. Also the list of emails already handled.
if (typeof require !== 'undefined') {
  var { safeCellText } = require('./text.js');
  var { emailIdFromLink } = require('./emails.js');
}

function LOG_HEADERS() {
  return ['Message ID', 'Email Date', 'Subject', 'Company', 'Title', 'URL', 'Outcome', 'Reason', 'Preview'];
}

function logText(value) {
  return safeCellText(value == null ? '' : String(value));
}

// entry: { id, date, subject, company, title, url, outcome: 'added'|'updated'|'skipped'|'retry'|'failed', reason }
function buildLogRow(entry, preview) {
  return [
    entry.id,
    entry.date,
    logText(entry.subject),
    logText(entry.company),
    logText(entry.title),
    logText(entry.url),
    entry.outcome,
    logText(entry.reason),
    preview ? 'preview' : '',
  ];
}

// Emails never to look at again: really added, updated, skipped or given up on (not retries, not previews),
// plus any email linked from a row in the sheet (Email Link or Latest Email). The second source covers a run that
// was cut off after writing a row but before logging it. IDs are always compared as text, because
// Sheets turns an all-digit ID into a number.
// Emails skipped as "not a confirmation" date from before status updates, and may be a rejection or an
// interview. They are looked at once more; skips are worded differently now, so it does not repeat.
function processedIds(logRows, emailLinks) {
  const headers = LOG_HEADERS();
  const idColumn = headers.indexOf('Message ID');
  const outcomeColumn = headers.indexOf('Outcome');
  const reasonColumn = headers.indexOf('Reason');
  const previewColumn = headers.indexOf('Preview');
  const ids = new Set();
  for (const row of logRows) {
    const handled = ['added', 'updated', 'skipped', 'failed'].includes(row[outcomeColumn]);
    const outdated = String(row[reasonColumn]).startsWith('not a confirmation');
    if (handled && !outdated && row[previewColumn] !== 'preview') ids.add(String(row[idColumn]));
  }
  for (const link of emailLinks || []) {
    const id = emailIdFromLink(link);
    if (id) ids.add(id);
  }
  return ids;
}

// How many times each email was put off by a temporary error: Map of message ID to count.
function failedTries(logRows) {
  const headers = LOG_HEADERS();
  const tries = new Map();
  for (const row of logRows) {
    if (row[headers.indexOf('Outcome')] !== 'retry' || row[headers.indexOf('Preview')] === 'preview') continue;
    const id = String(row[headers.indexOf('Message ID')]);
    tries.set(id, (tries.get(id) || 0) + 1);
  }
  return tries;
}

if (typeof module !== 'undefined') {
  module.exports = { LOG_HEADERS, buildLogRow, processedIds, failedTries };
}
