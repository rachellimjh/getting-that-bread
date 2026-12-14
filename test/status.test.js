const test = require('node:test');
const assert = require('node:assert/strict');
const { statusForKind, isFinalStatus, canReplaceStatus, chooseRow } = require('../src/status.js');

const row = (number, company, title, status = 'Applied') => ({ row: number, company, title, status });
const match = (overrides = {}) => ({ company: 'BCG', title: null, sameCompany: [], sameRole: null, ...overrides });

test('statusForKind gives the sheet status for each kind of email', () => {
  assert.equal(statusForKind('interview'), 'Pending Interview');
  assert.equal(statusForKind('rejection'), 'Rejected');
  assert.equal(statusForKind('offer'), 'Offer');
  assert.equal(statusForKind('confirmation'), null);
  assert.equal(statusForKind('other'), null);
});

test('isFinalStatus knows Rejected and Offer however the owner typed them', () => {
  for (const status of ['Rejected', 'Offer', 'rejected ', 'REJECTED']) assert.equal(isFinalStatus(status), true, status);
  for (const status of ['Applied', '', 'Pending Interview']) assert.equal(isFinalStatus(status), false, status);
});

test('canReplaceStatus only lets a status move forward', () => {
  const cases = [
    ['Applied', 'Pending Interview', true],
    ['Applied', 'Rejected', true],
    ['Applied', 'Offer', true],
    ['', 'Pending Interview', true],
    ['', 'Rejected', true],
    ['', 'Offer', true],
    ['Pending Interview', 'Rejected', true],
    ['Pending Interview', 'Offer', true],
    ['Pending Interview', 'Pending Interview', false],
    ['Rejected', 'Pending Interview', false],
    ['Rejected', 'Offer', false],
    ['Rejected', 'Rejected', false],
    ['Offer', 'Pending Interview', false],
    ['Offer', 'Rejected', false],
    ['Offer', 'Offer', false],
  ];
  for (const [current, wanted, expected] of cases) {
    assert.equal(canReplaceStatus(current, wanted), expected, `${current} -> ${wanted}`);
  }
});

test("canReplaceStatus keeps the owner's own wording unless the email is a final answer", () => {
  const own = 'Interviewed, pending results';
  assert.equal(canReplaceStatus(own, 'Pending Interview'), false);
  assert.equal(canReplaceStatus(own, 'Rejected'), true);
  assert.equal(canReplaceStatus(own, 'Offer'), true);
});

test('canReplaceStatus treats Interviewed like Pending Interview', () => {
  assert.equal(canReplaceStatus('Interviewed', 'Pending Interview'), false);
  assert.equal(canReplaceStatus('Interviewed', 'Rejected'), true);
  assert.equal(canReplaceStatus('Interviewed', 'Offer'), true);
});

test('chooseRow takes the row of the role the email names', () => {
  const rows = [row(3, 'BCG', 'AI Engineer'), row(4, 'BCG', 'AI Scientist')];
  const chosen = chooseRow(match({ title: 'AI Engineer', sameCompany: [3, 4], sameRole: 3 }), rows);
  assert.deepEqual(chosen, { target: rows[0], flag: '' });
});

test('chooseRow finds an identical company and title itself when the model missed it', () => {
  const rows = [row(3, 'BCG', 'AI Engineer'), row(4, 'BCG', 'AI Scientist')];
  const chosen = chooseRow(match({ company: 'bcg', title: 'AI  scientist' }), rows);
  assert.deepEqual(chosen, { target: rows[1], flag: '' });
});

test('chooseRow finds no row for a company that is not in the sheet', () => {
  const chosen = chooseRow(match({ company: 'Acme', title: 'Data Engineer' }), [row(3, 'BCG', 'AI Engineer')]);
  assert.deepEqual(chosen, { target: null, flag: 'no earlier application found' });
});

test('chooseRow does not match a missing company to a row with a blank company', () => {
  const chosen = chooseRow(match({ company: null }), [row(3, '', 'AI Engineer')]);
  assert.deepEqual(chosen, { target: null, flag: 'no earlier application found' });
});

test("chooseRow takes the company's only row when no role is named", () => {
  const rows = [row(3, 'Govtech', 'TAP'), row(4, 'UBS', 'Graduate')];
  const chosen = chooseRow(match({ company: 'Government Technology Agency', sameCompany: [3] }), rows);
  assert.deepEqual(chosen, { target: rows[0], flag: '' });
});

test('chooseRow guesses the lowest open row when no role is named', () => {
  const rows = [row(3, 'BCG', 'A', 'Pending Interview'), row(4, 'BCG', 'B'), row(5, 'BCG', 'C', 'Rejected')];
  const chosen = chooseRow(match({ sameCompany: [3, 4, 5] }), rows);
  assert.deepEqual(chosen, { target: rows[1], flag: 'role not named, guessed this row' });
});

test('chooseRow guesses the lowest row when no role is named and every row is final', () => {
  const rows = [row(3, 'BCG', 'A', 'Offer'), row(4, 'BCG', 'B', 'Rejected')];
  const chosen = chooseRow(match({ sameCompany: [3, 4] }), rows);
  assert.deepEqual(chosen, { target: rows[1], flag: 'role not named, guessed this row' });
});

test('chooseRow takes an open row with a blank position when the named role is not in the sheet', () => {
  const rows = [row(3, 'OpenAI', ''), row(4, 'OpenAI', ' '), row(5, 'OpenAI', '', 'Rejected'), row(6, 'OpenAI', 'Designer')];
  const chosen = chooseRow(match({ company: 'OpenAI', title: 'Engineer', sameCompany: [3, 4, 5, 6] }), rows);
  assert.deepEqual(chosen, { target: rows[1], flag: 'role not in the sheet, guessed this row' });
});

test('chooseRow takes the row an earlier email already updated when its position is blank', () => {
  const rows = [row(3, 'OpenAI', '', 'Offer')];
  const found = match({ company: 'OpenAI', title: 'Engineer', sameCompany: [3] });
  assert.deepEqual(chooseRow(found, rows, 'Offer'), { target: rows[0], flag: 'role not in the sheet, guessed this row' });
  assert.deepEqual(chooseRow(found, rows, 'Pending Interview'), { target: null, flag: 'possible duplicate of row 3' });
});

test('chooseRow finds no row, but points at the company, when the named role is not in the sheet', () => {
  const rows = [row(3, 'BCG', 'AI Engineer'), row(4, 'BCG', 'AI Scientist')];
  const chosen = chooseRow(match({ title: 'Consultant', sameCompany: [4, 3] }), rows);
  assert.deepEqual(chosen, { target: null, flag: 'possible duplicate of row 3' });
});
