// A fake `http` function for tests. It returns the queued responses in order and records every call.
function fakeHttp(responses) {
  const queue = [...responses];
  const calls = [];
  const http = (url, opts) => {
    calls.push({ url, opts });
    if (!queue.length) throw new Error(`fakeHttp: no response queued for call ${calls.length} (${url})`);
    return queue.shift();
  };
  return { http, calls };
}

// A 200 response whose body is the given object as JSON.
function jsonResponse(body, status = 200) {
  return { status, text: JSON.stringify(body) };
}

module.exports = { fakeHttp, jsonResponse };
