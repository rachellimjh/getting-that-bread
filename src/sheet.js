// Pure sheet logic: find columns by header name, build a row, spot duplicates.
if (typeof require !== 'undefined') {
  var { normalizeName, safeCellText, capText } = require('./text.js');
}

var DESCRIPTION_MAX = 5000;

function REQUIRED_HEADERS() {
  return ['Date Applied', 'URL', 'Position', 'Company', 'Job Description', 'Status', 'Needs Check', 'Email Link'];
}

// Columns the script adds itself when they are missing.
function NEW_HEADERS() {
  return ['Needs Check', 'Email Link'];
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
    throw new Error(`The sheet is missing these column headers in row 1: ${missing.join(', ')}.`);
  }
  return map;
}

function missingNewHeaders(headerRow) {
  const indexes = headerIndexes(headerRow);
  return NEW_HEADERS().filter((header) => !(header.toLowerCase() in indexes));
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
  return row;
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
    NEW_HEADERS,
    mapHeaders,
    missingNewHeaders,
    buildRow,
    findDuplicate,
    findCompanyRow,
  };
}
