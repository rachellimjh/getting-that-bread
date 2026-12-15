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

// A tracer for tests that records what would be traced, in the order the observations start, and runs
// each traced call. `described` is what describe() returned, or { error } if the call threw.
function recordingTracer() {
  const events = [];
  const tracer = {
    enabled: true,
    observe(name, type, input, fn, describe) {
      const event = { name, type, input, described: {} };
      events.push(event);
      try {
        const result = fn();
        event.described = describe ? describe(result) : {};
        return result;
      } catch (error) {
        event.described = { error: error.message };
        throw error;
      }
    },
    setTraceMetadata(metadata) {
      events.push({ metadata });
    },
    flush: () => true,
  };
  return { tracer, events };
}

module.exports = { fakeHttp, jsonResponse, recordingTracer };
