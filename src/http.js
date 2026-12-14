// Shared HTTP handling. `http` is a function (url, { method, headers, body }) => { status, text }:
// UrlFetchApp in Apps Script, a fake in tests.

// kind is 'retryable' (try again on a later run) or 'fatal' (stop the run).
function fail(kind, message) {
  const error = new Error(message);
  error.kind = kind;
  return error;
}

// Status 0 means the request never got an answer. TypeSafe documents no codes for a bad key,
// no balance or a rate limit, so these groups are an assumption (a bad key was confirmed live as 401).
// 400, 413 and 422 can be about the content of one email, so they must not stop the whole run. If they
// keep coming back, runBatch gives up on that email.
function classifyStatus(status) {
  if (status >= 200 && status < 300) return 'ok';
  if ([0, 400, 408, 413, 422, 429].includes(status) || status >= 500) return 'retryable';
  return 'fatal';
}

// POST a JSON body with a Bearer key. Returns the parsed reply, or null if the status is one the
// caller lists in `okStatuses`. Never puts the key or the reply body in an error message.
function postJson(http, url, key, body, okStatuses) {
  const response = http(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if ((okStatuses || []).includes(response.status)) return null;
  const kind = classifyStatus(response.status);
  if (kind !== 'ok') throw fail(kind, `${url} answered with status ${response.status}`);
  try {
    return JSON.parse(response.text);
  } catch (e) {
    throw fail('retryable', `${url} answered with something that is not JSON`);
  }
}

if (typeof module !== 'undefined') {
  module.exports = { fail, classifyStatus, postJson };
}
