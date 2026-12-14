// Rules for status updates: which status an email means, when a row's status may change, and which
// row an email is about. Pure logic, no services.
if (typeof require !== 'undefined') {
  var { normalizeName } = require('./text.js');
  var { findDuplicate } = require('./sheet.js');
}

// The status an email of this kind (see classify in jev.js) sets, or null if it sets none.
function statusForKind(kind) {
  const statuses = { interview: 'Pending Interview', rejection: 'Rejected', offer: 'Offer' };
  return statuses[kind] || null;
}

// Rejected and Offer are final: only the owner changes them.
function isFinalStatus(status) {
  return ['rejected', 'offer'].includes(normalizeName(status));
}

// Statuses only move forward. One the owner typed in their own words gives way only to a final one.
function canReplaceStatus(current, wanted) {
  if (isFinalStatus(current)) return false;
  if (isFinalStatus(wanted)) return true;
  return ['', 'applied'].includes(normalizeName(current));
}

// Whether a status is one of the owner's own wordings, not one of the sheet's usual choices.
function isOwnWording(status) {
  return !['', 'applied', 'pendinginterview', 'interviewed', 'rejected', 'offer'].includes(normalizeName(status));
}

// Which existing row an email is about. `match` comes from matchRow in deepseek.js, and `wanted` is the
// status the email sets. Returns
// { target, flag }: target is null when no row fits, and flag says what is uncertain ('' if nothing).
// "Lowest" means furthest down the sheet. Dates are not used, because the sheet mixes date formats.
function chooseRow(match, rows, wanted) {
  const named = rows.find((row) => row.row === match.sameRole);
  if (named) return { target: named, flag: '' };
  const duplicate = findDuplicate(rows, match.company, match.title);
  if (duplicate && duplicate.kind === 'exact') {
    return { target: rows.find((row) => row.row === duplicate.row), flag: '' };
  }

  const company = normalizeName(match.company);
  const companyRows = rows
    .filter((row) => match.sameCompany.includes(row.row) || (company && normalizeName(row.company) === company))
    .sort((a, b) => a.row - b.row);
  if (!companyRows.length) return { target: null, flag: 'no earlier application found' };
  const openRows = companyRows.filter((row) => !isFinalStatus(row.status));

  if (match.title) {
    // A row that already has the wanted status was most likely updated by an earlier email for this role.
    const open = openRows.filter((row) => !normalizeName(row.title));
    const done = companyRows.filter(
      (row) => !normalizeName(row.title) && normalizeName(row.status) === normalizeName(wanted),
    );
    const untitled = open.length ? open : done;
    if (untitled.length) return { target: untitled[untitled.length - 1], flag: 'role not in the sheet, guessed this row' };
    return { target: null, flag: `possible duplicate of row ${companyRows[0].row}` };
  }

  if (companyRows.length === 1) return { target: companyRows[0], flag: '' };
  const candidates = openRows.length ? openRows : companyRows;
  return { target: candidates[candidates.length - 1], flag: 'role not named, guessed this row' };
}

if (typeof module !== 'undefined') {
  module.exports = { statusForKind, isFinalStatus, canReplaceStatus, isOwnWording, chooseRow };
}
