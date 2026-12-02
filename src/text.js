// Pure text helpers. Runs unchanged in Apps Script and in Node.

// Lowercase, keep only letters and digits, so "Hewlett-Packard" matches "hewlett packard".
function normalizeName(name) {
  return (name || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

// Cut text to at most `max` characters.
function capText(text, max) {
  return text.length > max ? text.slice(0, max) : text;
}

// A leading = + - or @ would be read by Sheets as a formula; a leading apostrophe keeps it text.
function safeCellText(value) {
  return /^[=+\-@]/.test(value) ? `'${value}` : value;
}

// ["a", "b"] -> "1: a\n2: b"
function numberLines(lines) {
  return lines.map((line, i) => `${i + 1}: ${line}`).join('\n');
}

// Copy lines start..end (1-based, inclusive) exactly as they are.
function selectLines(lines, start, end) {
  return lines.slice(start - 1, end).join('\n');
}

if (typeof module !== 'undefined') {
  module.exports = { normalizeName, capText, safeCellText, numberLines, selectLines };
}
