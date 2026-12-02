// Pure text helpers. Runs unchanged in Apps Script and in Node.

// Lowercase, keep only letters and digits, so "Hewlett-Packard" matches "hewlett packard".
function normalizeName(name) {
  return (name || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

if (typeof module !== 'undefined') {
  module.exports = { normalizeName };
}
