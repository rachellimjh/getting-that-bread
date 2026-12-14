// Pure sheet logic: find columns by header name, build a row, spot duplicates.
if (typeof require !== 'undefined') {
  var { normalizeName, safeCellText, capText } = require('./text.js');
}

var DESCRIPTION_MAX = 5000;

function REQUIRED_HEADERS() {
  return [
    'Date Applied', 'URL', 'Position', 'Company', 'Job Description', 'Status', 'Needs Check', 'Email Link',
    'Latest Email',
  ];
}

function headerIndexes(headerRow) {
  const indexes = {};
  headerRow.forEach((header, i) => {
    const key = String(header).trim().toLowerCase();
    if (!(key in indexes)) indexes[key] = i;
  });
  return indexes;
}

// ["Date Applied", "URL", ...] -> { "Date Applied": 0, "URL": 1, ... } for the required headers.
function mapHeaders(headerRow) {
  const indexes = headerIndexes(headerRow);
  const map = {};
  const missing = [];
  for (const header of REQUIRED_HEADERS()) {
    const index = indexes[header.toLowerCase()];
    if (index === undefined) missing.push(header);
    else map[header] = index;
  }
  if (missing.length) {
    throw new Error(`The sheet is missing these column headers in row 1: ${missing.join(', ')}. Run setup() to add them.`);
  }
  return map;
}

// The required headers row 1 does not have yet, in the order a new tab should have them.
// Columns of the owner's own (Salary, Comments...) are neither required nor touched.
function missingHeaders(headerRow) {
  const indexes = headerIndexes(headerRow);
  return REQUIRED_HEADERS().filter((header) => !(header.toLowerCase() in indexes));
}

// Position (1-based) of the last non-empty header, 0 for an empty row. New headers go after it.
function headerCount(headerRow) {
  let count = 0;
  headerRow.forEach((header, i) => {
    if (String(header).trim()) count = i + 1;
  });
  return count;
}

// Row of cell values. Columns the script does not write (Salary, Comments...) stay ''.
function buildRow(map, fields) {
  const row = new Array(Math.max(...Object.values(map)) + 1).fill('');
  row[map['Date Applied']] = fields.date;
  row[map['URL']] = safeCellText(fields.url);
  row[map['Position']] = safeCellText(fields.position);
  row[map['Company']] = safeCellText(fields.company);
  row[map['Job Description']] = safeCellText(capText(fields.description, DESCRIPTION_MAX));
  row[map['Status']] = safeCellText(fields.status);
  row[map['Needs Check']] = safeCellText(fields.needsCheck);
  row[map['Email Link']] = safeCellText(fields.emailLink);
  row[map['Latest Email']] = safeCellText(fields.latestEmail || '');
  return row;
}

// Needs Check text with a note added after what is there, unless it already says so.
function addNote(existing, note) {
  if (!note || `; ${existing}; `.includes(`; ${note}; `)) return existing;
  return existing ? `${existing}; ${note}` : note;
}

// Whether a row read just now still holds the application it held when the run started. The owner may
// have sorted or inserted rows, or changed the status, since.
function rowStillMatches(values, map, target) {
  return (
    normalizeName(String(values[map['Company']])) === normalizeName(target.company) &&
    normalizeName(String(values[map['Position']])) === normalizeName(target.title) &&
    normalizeName(String(values[map['Status']])) === normalizeName(target.status)
  );
}

// 'exact': same company and title. 'possible': same company, different title (e.g. "FDE").
function findDuplicate(rows, company, title) {
  const wantedCompany = normalizeName(company);
  const wantedTitle = normalizeName(title);
  if (!wantedCompany || !wantedTitle) return null;
  let possible = null;
  for (const existing of rows) {
    if (normalizeName(existing.company) !== wantedCompany) continue;
    if (normalizeName(existing.title) === wantedTitle) return { kind: 'exact', row: existing.row };
    if (!possible) possible = { kind: 'possible', row: existing.row };
  }
  return possible;
}

// Row number of the first existing row for this company, or null. Used when an email names no title.
function findCompanyRow(rows, company) {
  const wanted = normalizeName(company);
  if (!wanted) return null;
  const found = rows.find((existing) => normalizeName(existing.company) === wanted);
  return found ? found.row : null;
}

if (typeof module !== 'undefined') {
  module.exports = {
    REQUIRED_HEADERS,
    mapHeaders,
    missingHeaders,
    headerCount,
    buildRow,
    addNote,
    rowStillMatches,
    findDuplicate,
    findCompanyRow,
  };
}
