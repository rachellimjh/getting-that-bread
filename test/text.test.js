const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeName, capText, safeCellText, numberLines, selectLines } = require('../src/text.js');

test('normalizeName ignores case and surrounding spaces', () => {
  assert.equal(normalizeName('  Govtech '), normalizeName('GovTech'));
});

test('normalizeName removes punctuation and spaces', () => {
  assert.equal(normalizeName('Hewlett-Packard Enterprise'), 'hewlettpackardenterprise');
});

test('normalizeName of an empty string is empty', () => {
  assert.equal(normalizeName(''), '');
});

test('capText leaves text shorter than the limit alone', () => {
  assert.equal(capText('short', 10), 'short');
});

test('capText cuts longer text to exactly the limit', () => {
  assert.equal(capText('x'.repeat(6000), 5000).length, 5000);
});

test('safeCellText prefixes text that could be read as a formula', () => {
  for (const value of ['=SUM(A1)', '+1', '-2', '@x']) {
    assert.equal(safeCellText(value), `'${value}`);
  }
});

test('safeCellText leaves ordinary text unchanged', () => {
  assert.equal(safeCellText('Acme'), 'Acme');
});

test('numberLines prefixes each line with its 1-based number', () => {
  assert.equal(numberLines(['a', 'b']), '1: a\n2: b');
});

test('selectLines copies a 1-based inclusive range of lines', () => {
  assert.equal(selectLines(['a', 'b', 'c'], 2, 3), 'b\nc');
});
