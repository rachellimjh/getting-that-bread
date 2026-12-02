const test = require('node:test');
const assert = require('node:assert/strict');
const { readSettings, thresholds } = require('../src/settings.js');

const props = () => ({
  DEEPSEEK_API_KEY: 'ds-key',
  TYPESAFE_API_KEY: 'ts-key',
  TAB_NAME: '26/27 grad apps',
  START_DATE: '2026-09-01',
});

test('readSettings returns every setting, with the start date as a Date', () => {
  const s = readSettings(props());
  assert.equal(s.deepseekKey, 'ds-key');
  assert.equal(s.typesafeKey, 'ts-key');
  assert.equal(s.tabName, '26/27 grad apps');
  assert.ok(s.startDate instanceof Date);
  assert.equal(s.startDate.getTime(), new Date('2026-09-01').getTime());
  assert.equal(s.preview, false);
});

test('readSettings names each missing required setting', () => {
  for (const key of ['DEEPSEEK_API_KEY', 'TYPESAFE_API_KEY', 'TAB_NAME', 'START_DATE']) {
    const p = props();
    delete p[key];
    assert.throws(() => readSettings(p), new RegExp(key));
  }
});

test('readSettings treats a blank required setting as missing', () => {
  assert.throws(() => readSettings({ ...props(), TAB_NAME: '   ' }), /TAB_NAME/);
});

test('readSettings trims whitespace pasted around values', () => {
  const s = readSettings({ ...props(), DEEPSEEK_API_KEY: ' ds-key\n' });
  assert.equal(s.deepseekKey, 'ds-key');
});

test('readSettings turns preview on only for the text "true"', () => {
  assert.equal(readSettings({ ...props(), PREVIEW: 'true' }).preview, true);
  assert.equal(readSettings({ ...props(), PREVIEW: 'false' }).preview, false);
  assert.equal(readSettings(props()).preview, false);
});

test('readSettings rejects a START_DATE that is not a real YYYY-MM-DD date', () => {
  for (const bad of ['01/09/2026', 'soon', '2026-13-45']) {
    assert.throws(() => readSettings({ ...props(), START_DATE: bad }), /START_DATE/);
  }
});

test('thresholds returns the values from the design', () => {
  assert.deepEqual(thresholds(), {
    confirmYes: 0.8,
    confirmNo: 0.3,
    matchConfidence: 0.8,
    matchExists: 0.7,
  });
});
