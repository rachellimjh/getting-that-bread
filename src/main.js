// Apps Script entry points. The only file that touches Google services, so it has no unit tests:
// it is checked by running it (see the plan, Tasks 13 to 15). Run setup() once, then run().

var LOG_TAB_NAME = '_log';
var RUN_TIME_BUDGET_MS = 5 * 60 * 1000; // Apps Script stops a run at 6 minutes
var MAX_EMAILS_PER_RUN = 50;

function scriptSettings() {
  return readSettings(PropertiesService.getScriptProperties().getProperties());
}

function findTab(spreadsheet, tabName) {
  const sheet = spreadsheet.getSheetByName(tabName);
  if (!sheet) throw new Error(`There is no tab named "${tabName}". Check the TAB_NAME setting.`);
  return sheet;
}

function readHeaderRow(sheet) {
  return sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0].map(String);
}

// Company and Position of every row, so new emails can be checked for duplicates.
function readExistingRows(sheet, map) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  return values.map((row, i) => ({
    row: i + 2,
    company: String(row[map['Company']]),
    title: String(row[map['Position']]),
  }));
}

function readLogRows(log) {
  const lastRow = log.getLastRow();
  if (lastRow < 2) return [];
  return log.getRange(2, 1, lastRow - 1, LOG_HEADERS().length).getValues();
}

// Add one row below the last filled row. Only the cells of this row are written.
function appendRow(sheet, map, fields) {
  const values = buildRow(map, fields);
  const row = sheet.getLastRow() + 1;
  sheet.getRange(row, 1, 1, values.length).setValues([values]);
  sheet.getRange(row, map['Date Applied'] + 1).setNumberFormat('d/m/yyyy');
}

// Gmail's body data arrives as already-decoded bytes (an array), so no base64 step is needed.
function bytesToText(bytes) {
  return Utilities.newBlob(bytes).getDataAsString();
}

// Gmail messages that look like confirmations, not handled yet, oldest first.
function fetchEmails(settings, processed) {
  const query = buildSearchQuery(settings.startDate, SEARCH_TERMS());
  const ids = [];
  let pageToken;
  do {
    const page = Gmail.Users.Messages.list('me', { q: query, maxResults: 100, pageToken });
    (page.messages || []).forEach((message) => ids.push(message.id));
    pageToken = page.nextPageToken;
  } while (pageToken);
  // Gmail lists newest first. Take the oldest unhandled ones, so a long backlog is worked off in order.
  const pending = ids.filter((id) => !processed.has(id)).reverse().slice(0, MAX_EMAILS_PER_RUN);
  return pending
    .map((id) => parseMessage(Gmail.Users.Messages.get('me', id, { format: 'full' }), bytesToText))
    .sort((a, b) => a.date - b.date);
}

// UrlFetchApp wrapped to the shape the clients expect. A network failure becomes status 0.
function makeHttp() {
  return function (url, opts) {
    const headers = Object.assign({}, opts.headers);
    const contentType = headers['Content-Type'];
    delete headers['Content-Type'];
    try {
      const response = UrlFetchApp.fetch(url, {
        method: opts.method,
        headers,
        contentType,
        payload: opts.body,
        muteHttpExceptions: true,
      });
      return { status: response.getResponseCode(), text: response.getContentText() };
    } catch (error) {
      return { status: 0, text: '' };
    }
  };
}

// Run once by hand: adds the two new columns and the hidden _log tab, and checks the other headers.
function setup() {
  const settings = scriptSettings();
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = findTab(spreadsheet, settings.tabName);

  const headerRow = readHeaderRow(sheet);
  const added = missingNewHeaders(headerRow);
  added.forEach((header, i) => sheet.getRange(1, headerRow.length + 1 + i).setValue(header));
  mapHeaders(readHeaderRow(sheet)); // throws, naming any other missing header

  let createdLog = false;
  if (!spreadsheet.getSheetByName(LOG_TAB_NAME)) {
    const log = spreadsheet.insertSheet(LOG_TAB_NAME);
    log.getRange(1, 1, 1, LOG_HEADERS().length).setValues([LOG_HEADERS()]);
    log.hideSheet();
    createdLog = true;
  }
  console.log(
    `Setup done. Added columns: ${added.join(', ') || 'none'}. ` +
      `Log tab: ${createdLog ? 'created and hidden' : 'already there'}.`,
  );
}

// The daily job. Safe to run by hand too.
function run() {
  const startedAt = Date.now();
  const settings = scriptSettings();
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = findTab(spreadsheet, settings.tabName);
  const log = spreadsheet.getSheetByName(LOG_TAB_NAME);
  if (!log) throw new Error('The _log tab is missing. Run setup() first.');

  const map = mapHeaders(readHeaderRow(sheet));
  const processed = processedIds(readLogRows(log));
  const http = makeHttp();
  const services = {
    jev: makeJev(http, settings.typesafeKey),
    deepseek: makeDeepSeek(http, settings.deepseekKey),
  };

  const summary = runBatch({
    emails: fetchEmails(settings, processed),
    processed,
    existingRows: readExistingRows(sheet, map),
    nextRow: sheet.getLastRow() + 1,
    process: (email, existingRows) => processEmail(email, Object.assign({ existingRows }, services)),
    writeRow: (fields) => appendRow(sheet, map, fields),
    writeLog: (entry, preview) => log.appendRow(buildLogRow(entry, preview)),
    now: () => Date.now(),
    deadline: startedAt + RUN_TIME_BUDGET_MS,
    preview: settings.preview,
  });
  console.log(`Run done${settings.preview ? ' (preview, sheet untouched)' : ''}: ${JSON.stringify(summary)}`);
}
