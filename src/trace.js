// Langfuse tracing, sent as OpenTelemetry spans (OTLP over HTTP, JSON). The Langfuse SDKs need Node, so
// the spans are built here by hand. The code it traces is synchronous, so a stack of open observations
// gives the nesting. Nothing is sent until flush(), and tracing never stops a run: flush() reports
// failure by returning false, and an error inside a traced call is recorded and passed on unchanged.
if (typeof require !== 'undefined') {
  var { capText } = require('./text.js');
}

var TRACE_NAME = 'process-email';
var SERVICE_NAME = 'getting-that-bread';
var MAX_ATTRIBUTE_LENGTH = 20000;

// The tracer used when Langfuse is not set up: same functions, no requests.
function noopTracer() {
  return {
    enabled: false,
    observe: (name, type, input, fn) => fn(),
    setTraceMetadata: () => {},
    flush: () => true,
  };
}

// settings: LangfuseSettings with projectId filled in. now() gives milliseconds, newId() 32 hex characters.
// After one failed flush the tracer turns itself off for the rest of the run: an unreachable Langfuse
// would otherwise cost a slow request after every email, eating into the run's time limit.
function makeTracer({ http, settings, environment, sessionId, now, newId }) {
  const stack = []; // open observations, innermost last
  let finished = []; // closed observations waiting for flush
  let off = false;

  // Run fn() as an observation and return its result. describe(result) adds output, model, usage and so
  // on. A top-level observe starts a new trace.
  function observe(name, type, input, fn, describe) {
    if (off) return fn();
    const parent = stack[stack.length - 1];
    const observation = {
      name,
      type,
      input,
      trace: parent ? parent.trace : { traceId: newId(), metadata: {} },
      spanId: newId().slice(16),
      parentSpanId: parent ? parent.spanId : undefined,
      start: now(),
      details: {},
    };
    stack.push(observation);
    try {
      const result = fn();
      observation.details = safeDescribe(describe, result);
      return result;
    } catch (error) {
      observation.error = (error && error.message) || String(error);
      throw error;
    } finally {
      observation.end = now();
      stack.pop();
      finished.push(observation);
    }
  }

  // Add metadata to the trace being recorded (filterable in Langfuse). Ignored outside a trace.
  function setTraceMetadata(metadata) {
    if (stack.length) Object.assign(stack[0].trace.metadata, metadata);
  }

  // Send every finished trace in one request. Returns false if it could not be sent; never throws.
  // Spans of a trace that is still open wait for a later flush.
  function flush() {
    if (off) return true;
    const openTrace = stack.length ? stack[0].trace : null;
    const ready = finished.filter((observation) => observation.trace !== openTrace);
    if (!ready.length) return true;
    finished = finished.filter((observation) => observation.trace === openTrace);
    try {
      const response = http(`${settings.baseUrl}/api/public/otel/v1/traces`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.secretKey}`,
          'langfuse-project-id': settings.projectId,
          'x-langfuse-ingestion-version': '4',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(buildOtlpBody(ready, { environment, sessionId }, settings.content)),
      });
      if (response.status >= 200 && response.status < 300) return true;
    } catch (error) {
      // Same as a failed status: handled below.
    }
    off = true;
    finished = [];
    return false;
  }

  const tracer = { observe, setTraceMetadata, flush };
  Object.defineProperty(tracer, 'enabled', { get: () => !off, enumerable: true });
  return tracer;
}

// describe() is tracing code: if it fails, the traced call must not.
function safeDescribe(describe, result) {
  if (!describe) return {};
  try {
    return describe(result) || {};
  } catch (error) {
    return {};
  }
}

function stringAttribute(key, value) {
  return { key, value: { stringValue: capText(String(value), MAX_ATTRIBUTE_LENGTH) } };
}

function jsonAttribute(key, value) {
  const text = JSON.stringify(value);
  return text === undefined ? null : stringAttribute(key, text);
}

// Milliseconds to the nanosecond string OTLP wants. Multiplying would overflow a number's exact range.
function nanoTime(ms) {
  return `${Math.round(ms)}000000`;
}

// The OTLP JSON body for finished observations. Trace-level attributes go on every span, because
// Langfuse filters on them per span. With content off, inputs and outputs are left out.
function buildOtlpBody(observations, traceInfo, content) {
  const spans = observations.map((observation) => {
    const { details } = observation;
    const level = observation.error ? 'ERROR' : details.level;
    const statusMessage = observation.error || details.statusMessage;
    const attributes = [
      stringAttribute('langfuse.trace.name', TRACE_NAME),
      stringAttribute('langfuse.environment', traceInfo.environment),
      stringAttribute('langfuse.session.id', traceInfo.sessionId),
      ...Object.entries(observation.trace.metadata).map(([key, value]) =>
        stringAttribute(`langfuse.trace.metadata.${key}`, value),
      ),
      stringAttribute('langfuse.observation.type', observation.type),
      content ? jsonAttribute('langfuse.observation.input', observation.input) : null,
      content ? jsonAttribute('langfuse.observation.output', details.output) : null,
      details.model ? stringAttribute('langfuse.observation.model.name', details.model) : null,
      details.modelParameters ? jsonAttribute('langfuse.observation.model.parameters', details.modelParameters) : null,
      details.usage ? jsonAttribute('langfuse.observation.usage_details', details.usage) : null,
      level ? stringAttribute('langfuse.observation.level', level) : null,
      statusMessage ? stringAttribute('langfuse.observation.status_message', statusMessage) : null,
    ].filter(Boolean);
    const span = {
      traceId: observation.trace.traceId,
      spanId: observation.spanId,
      name: observation.name,
      kind: 1,
      startTimeUnixNano: nanoTime(observation.start),
      endTimeUnixNano: nanoTime(observation.end),
      attributes,
    };
    if (observation.parentSpanId) span.parentSpanId = observation.parentSpanId;
    if (observation.error) span.status = { code: 2, message: capText(observation.error, MAX_ATTRIBUTE_LENGTH) };
    return span;
  });
  return {
    resourceSpans: [
      {
        resource: { attributes: [stringAttribute('service.name', SERVICE_NAME)] },
        scopeSpans: [{ scope: { name: SERVICE_NAME }, spans }],
      },
    ],
  };
}

var OUTCOME_NAMES = { add: 'added', update: 'updated', skip: 'skipped' };

// Handle one email inside its own trace, the root `process-email` observation, then send the trace.
// processFn() returns the pipeline's Outcome. An error is recorded (outcome `retry`, or `error` if it
// will stop the run) and passed on unchanged. If the trace cannot be sent, warn(message) is called once.
function traceEmail(tracer, email, processFn, warn) {
  const input = {
    from: email.from,
    subject: email.subject,
    // An invalid Date would make toISOString throw, and tracing must never stop a run.
    date: email.date instanceof Date && !isNaN(email.date) ? email.date.toISOString() : String(email.date),
    body: email.body,
  };
  try {
    return tracer.observe(
      TRACE_NAME,
      'span',
      input,
      () => {
        // The Message ID is the first column of _log, so a trace and its log row can be matched.
        tracer.setTraceMetadata({ email_id: String(email.id) });
        try {
          const outcome = processFn();
          tracer.setTraceMetadata({ outcome: OUTCOME_NAMES[outcome.action] || outcome.action });
          return outcome;
        } catch (error) {
          tracer.setTraceMetadata({ outcome: error && error.kind === 'retryable' ? 'retry' : 'error' });
          throw error;
        }
      },
      (outcome) => ({
        output: {
          action: outcome.action,
          reason: outcome.reason,
          company: outcome.job.company,
          title: outcome.job.title,
          url: outcome.fields ? outcome.fields.url : '',
        },
      }),
    );
  } finally {
    if (!tracer.flush()) {
      warn('Could not send a trace to Langfuse, so tracing is off for the rest of this run. The run carries on.');
    }
  }
}

// The ID of the project the keys belong to, which the trace endpoint needs. null if it cannot be read.
// base64(text) is Utilities.base64Encode in Apps Script.
function lookupProjectId(http, settings, base64) {
  try {
    const response = http(`${settings.baseUrl}/api/public/projects`, {
      method: 'GET',
      headers: { Authorization: `Basic ${base64(`${settings.publicKey}:${settings.secretKey}`)}` },
    });
    if (response.status !== 200) return null;
    const project = (JSON.parse(response.text).data || [])[0];
    return project && typeof project.id === 'string' && project.id ? project.id : null;
  } catch (error) {
    return null;
  }
}

if (typeof module !== 'undefined') {
  module.exports = { noopTracer, makeTracer, buildOtlpBody, lookupProjectId, traceEmail };
}
