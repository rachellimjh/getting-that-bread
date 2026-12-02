const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeName } = require('../src/text.js');

test('normalizeName ignores case and surrounding spaces', () => {
  assert.equal(normalizeName('  Govtech '), normalizeName('GovTech'));
});

test('normalizeName removes punctuation and spaces', () => {
  assert.equal(normalizeName('Hewlett-Packard Enterprise'), 'hewlettpackardenterprise');
});

test('normalizeName of an empty string is empty', () => {
  assert.equal(normalizeName(''), '');
});
