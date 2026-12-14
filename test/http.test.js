const test = require('node:test');
const assert = require('node:assert/strict');
const { fail, classifyStatus, postJson } = require('../src/http.js');
const { fakeHttp, jsonResponse } = require('./helpers.js');

test('classifyStatus treats success as ok', () => {
  assert.equal(classifyStatus(200), 'ok');
  assert.equal(classifyStatus(204), 'ok');
});

test('classifyStatus treats network failures, timeouts, rate limits and server errors as retryable', () => {
  for (const status of [0, 408, 429, 500, 503]) {
    assert.equal(classifyStatus(status), 'retryable', String(status));
  }
});

test('classifyStatus treats bad keys, no balance and a wrong address as fatal', () => {
  for (const status of [401, 402, 403, 404]) {
    assert.equal(classifyStatus(status), 'fatal', String(status));
  }
});

test('classifyStatus treats a request the API cannot accept as a problem with one email, not the run', () => {
  for (const status of [400, 413, 422]) {
    assert.equal(classifyStatus(status), 'retryable', String(status));
  }
});

test('fail builds an error carrying its kind', () => {
  const error = fail('fatal', 'no balance');
  assert.ok(error instanceof Error);
  assert.equal(error.kind, 'fatal');
  assert.equal(error.message, 'no balance');
});

test('postJson sends a JSON body with a Bearer key and returns the parsed reply', () => {
  const { http, calls } = fakeHttp([jsonResponse({ answer: 42 })]);
  const reply = postJson(http, 'https://api.example/x', 'secret', { question: 'q' });
  assert.deepEqual(reply, { answer: 42 });
  assert.equal(calls[0].url, 'https://api.example/x');
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer secret');
  assert.equal(calls[0].opts.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].opts.body), { question: 'q' });
});

test('postJson throws a fatal error for no balance and a retryable one for a rate limit', () => {
  const noBalance = fakeHttp([{ status: 402, text: '' }]);
  assert.throws(() => postJson(noBalance.http, 'https://api.example/x', 'k', {}), (e) => e.kind === 'fatal');
  const rateLimited = fakeHttp([{ status: 429, text: '' }]);
  assert.throws(() => postJson(rateLimited.http, 'https://api.example/x', 'k', {}), (e) => e.kind === 'retryable');
});

test('postJson returns null for a status the caller says is acceptable', () => {
  const { http } = fakeHttp([{ status: 404, text: '' }]);
  assert.equal(postJson(http, 'https://api.example/x', 'k', {}, [403, 404]), null);
});

test('postJson treats a successful reply that is not JSON as retryable', () => {
  const { http } = fakeHttp([{ status: 200, text: '<html>oops</html>' }]);
  assert.throws(() => postJson(http, 'https://api.example/x', 'k', {}), (e) => e.kind === 'retryable');
});

test('postJson never puts the key in an error message', () => {
  const { http } = fakeHttp([{ status: 401, text: 'bad key secret-key' }]);
  assert.throws(() => postJson(http, 'https://api.example/x', 'secret-key', {}), (e) => !e.message.includes('secret-key'));
});
