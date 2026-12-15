// Apps Script entry points. The only file that touches Google services, so it has no unit tests:
// it is checked by running it (see the plan, Tasks 13 to 15). Run setup() once, then run().

var LOG_TAB_NAME = '_log';
// Apps Script stops a run at 6 minutes. The budget only decides when to START an email, and one email
// can take a minute or more of web calls, so stop starting new ones with two minutes to spare.
var RUN_TIME_BUDGET_MS = 4 * 60 * 1000;
var MAX_EMAILS_PER_RUN = 50;

function scriptSettings() {
  return readSettings(PropertiesService.getScriptProperties().getProperties());
}

function findTab(spreadsheet, tabName) {
  const sheet = spreadsheet.getSheetByName(tabName);
  if (!sheet) throw new Error(`There is no tab named "${tabName}". Check TAB_NAME, or run setup() to create it.`);
  return sheet;
}

function readHeaderRow(sheet) {
  return sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0].map(String);
}

// Company, Position and Status of every row, so new emails can be matched to them.
function readExistingRows(sheet, map) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  return values.map((row, i) => ({
    row: i + 2,
    company: String(row[map['Company']]),
    title: String(row[map['Position']]),
    status: String(row[map['Status']]),
  }));
}

function readLogRows(log) {
  const lastRow = log.getLastRow();
  if (lastRow < 2) return [];
  return log.getRange(2, 1, lastRow - 1, LOG_HEADERS().length).getValues();
}

// Writing past the end of a sheet's grid is an error, so add rows or columns when it is full.
function growRowsTo(sheet, row) {
  const missing = row - sheet.getMaxRows();
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
}

function growColumnsTo(sheet, column) {
  const missing = column - sheet.getMaxColumns();
  if (missing > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), missing);
}

// Add one row below the last filled row. Only the cells of this row are written.
function appendRow(sheet, map, fields) {
  const values = buildRow(map, fields);
  const row = sheet.getLastRow() + 1;
  growRowsTo(sheet, row);
  sheet.getRange(row, 1, 1, values.length).setValues([values]);
  sheet.getRange(row, map['Date Applied'] + 1).setNumberFormat('d/m/yyyy');
}

// Change the row an email is about: only its Status, Needs Check and Latest Email cells are written.
// `target` is the row as it was when the run started. If it has moved since, nothing is written and the
// email is left for the next run. The status goes last but one, so a run cut off here still left its note.
function applyUpdate(sheet, map, target, change) {
  const inSheet = target.row <= sheet.getLastRow();
  const values = inSheet ? sheet.getRange(target.row, 1, 1, sheet.getLastColumn()).getValues()[0] : null;
  if (!values || !rowStillMatches(values, map, target)) {
    throw fail('retryable', `row ${target.row} changed during the run`);
  }
  const write = (header, text) => sheet.getRange(target.row, map[header] + 1).setValue(safeCellText(text));
  if (change.note) write('Needs Check', addNote(String(values[map['Needs Check']]), change.note));
  if (change.status) write('Status', change.status);
  write('Latest Email', change.link);
}

// Add a log row. The message ID cell is set to plain text first: Sheets would otherwise turn an ID of
// all digits into a number, or one like 18e4... into scientific notation, and the email would never
// be recognised as handled.
function appendLogRow(log, values) {
  const row = log.getLastRow() + 1;
  growRowsTo(log, row);
  log.getRange(row, 1).setNumberFormat('@');
  log.getRange(row, 1, 1, values.length).setValues([values]);
}

// The email links of every row, used to spot emails that were already handled.
function readEmailLinks(sheet, map) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  return values.flatMap((row) => [String(row[map['Email Link']]), String(row[map['Latest Email']])]);
}

// Gmail's body data arrives as already-decoded bytes (an array), so no base64 step is needed.
function bytesToText(bytes) {
  return Utilities.newBlob(bytes).getDataAsString();
}

// Gmail messages that look like they are about an application, not handled yet, oldest first.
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
      // A GET has no body: contentType and payload are left out rather than passed as undefined.
      const options = { method: opts.method, headers, muteHttpExceptions: true };
      if (contentType !== undefined) options.contentType = contentType;
      if (opts.body !== undefined) options.payload = opts.body;
      const response = UrlFetchApp.fetch(url, options);
      return { status: response.getResponseCode(), text: response.getContentText() };
    } catch (error) {
      return { status: 0, text: '' };
    }
  };
}

// The Langfuse tracer for this run, or a no-op one when the Langfuse keys are not set. Finding the
// project ID is one request; if it fails (wrong keys or region), this run is not traced.
function makeRunTracer(settings, http) {
  const langfuse = settings.langfuse;
  if (!langfuse) return noopTracer();
  const projectId = langfuse.projectId || lookupProjectId(http, langfuse, (text) => Utilities.base64Encode(text));
  if (!projectId) {
    console.warn('Langfuse is set up, but its project could not be found. Check the keys and LANGFUSE_BASE_URL. This run is not traced.');
    return noopTracer();
  }
  return makeTracer({
    http,
    settings: Object.assign({}, langfuse, { projectId }),
    environment: settings.preview ? 'preview' : 'production',
    sessionId: `run-${new Date().toISOString()}`,
    now: () => Date.now(),
    newId: () => Utilities.getUuid().replace(/-/g, ''),
  });
}

// Run once by hand. Creates the tab named in TAB_NAME if there is none, adds any required column
// that is missing after the last existing header (a new tab gets all of them), and creates the hidden
// _log tab. Nothing that is already there is changed. Safe to run again.
function setup() {
  const settings = scriptSettings();
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName(settings.tabName);
  const createdTab = !sheet;
  if (createdTab) sheet = spreadsheet.insertSheet(settings.tabName);

  const headerRow = readHeaderRow(sheet);
  const added = missingHeaders(headerRow);
  const firstNewColumn = headerCount(headerRow) + 1;
  added.forEach((header, i) => {
    growColumnsTo(sheet, firstNewColumn + i);
    sheet.getRange(1, firstNewColumn + i).setValue(header);
  });
  if (createdTab) {
    sheet.getRange(1, 1, 1, added.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }

  let createdLog = false;
  if (!spreadsheet.getSheetByName(LOG_TAB_NAME)) {
    const log = spreadsheet.insertSheet(LOG_TAB_NAME);
    log.getRange(1, 1, 1, LOG_HEADERS().length).setValues([LOG_HEADERS()]);
    log.hideSheet();
    createdLog = true;
  }
  console.log(
    `Setup done. Tab "${settings.tabName}": ${createdTab ? 'created' : 'already there'}. ` +
      `Added columns: ${added.join(', ') || 'none'}. ` +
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
  const logRows = readLogRows(log);
  const processed = processedIds(logRows, readEmailLinks(sheet, map));
  const http = makeHttp();
  const tracer = makeRunTracer(settings, http);
  const services = {
    jev: makeJev(http, settings.typesafeKey, tracer),
    deepseek: makeDeepSeek(http, settings.deepseekKey, tracer),
    tracer,
  };

  const summary = runBatch({
    emails: fetchEmails(settings, processed),
    processed,
    tries: failedTries(logRows),
    existingRows: readExistingRows(sheet, map),
    nextRow: sheet.getLastRow() + 1,
    // Each email is one Langfuse trace, sent as soon as the email is done.
    process: (email, existingRows) =>
      traceEmail(tracer, email, () => processEmail(email, Object.assign({ existingRows }, services)), (message) =>
        console.warn(message),
      ),
    writeRow: (fields) => appendRow(sheet, map, fields),
    updateRow: (target, change) => applyUpdate(sheet, map, target, change),
    writeLog: (entry, preview) => appendLogRow(log, buildLogRow(entry, preview)),
    now: () => Date.now(),
    deadline: startedAt + RUN_TIME_BUDGET_MS,
    preview: settings.preview,
  });
  console.log(`Run done${settings.preview ? ' (preview, sheet untouched)' : ''}: ${JSON.stringify(summary)}`);
  // Everything else is already saved. Ending in an error makes Google email the owner about it, once.
  if (summary.failed) {
    throw new Error(`Gave up on ${summary.failed} email(s). Look for "failed" under Outcome in the _log tab.`);
  }
}
