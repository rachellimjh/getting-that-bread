// The hidden `_log` tab: one row per email looked at. Also the list of emails already handled.
if (typeof require !== 'undefined') {
  var { safeCellText } = require('./text.js');
}

function LOG_HEADERS() {
  return ['Message ID', 'Email Date', 'Subject', 'Company', 'Title', 'URL', 'Outcome', 'Reason', 'Preview'];
}

function logText(value) {
  return safeCellText(value == null ? '' : String(value));
}

// entry: { id, date, subject, company, title, url, outcome: 'added'|'skipped'|'retry', reason }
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

// Emails never to look at again: really added or skipped, not retries and not previews.
function processedIds(logRows) {
  const headers = LOG_HEADERS();
  const idColumn = headers.indexOf('Message ID');
  const outcomeColumn = headers.indexOf('Outcome');
  const previewColumn = headers.indexOf('Preview');
  const ids = new Set();
  for (const row of logRows) {
    const handled = row[outcomeColumn] === 'added' || row[outcomeColumn] === 'skipped';
    if (handled && row[previewColumn] !== 'preview') ids.add(row[idColumn]);
  }
  return ids;
}

if (typeof module !== 'undefined') {
  module.exports = { LOG_HEADERS, buildLogRow, processedIds };
}
