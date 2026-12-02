// DeepSeek client: a chat model for reading emails and pages. Search and fetch are added in Task 8.
if (typeof require !== 'undefined') {
  var { numberLines } = require('./text.js');
  var { postJson } = require('./http.js');
}

var DEEPSEEK_BASE = 'https://api.deepseek.com';
var MAX_PAGE_LINES = 600;

var EXTRACT_PROMPT =
  'You read a job application confirmation email. Reply only with json like ' +
  '{"company": "Acme", "title": "Data Engineer"}. "company" is the employer the person applied to. ' +
  '"title" is the exact job title they applied for. Use null for anything the email does not clearly state.';

var LINES_PROMPT =
  'You are given a web page split into numbered lines. Find the job description: the responsibilities and ' +
  'requirements of the role. Leave out site navigation, footers, cookie notices and other jobs. ' +
  'Reply only with json like {"start": 12, "end": 48}: the first and last line numbers of the job description. ' +
  'If the page has no job description, reply {"start": null, "end": null}.';

function textOrNull(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function makeDeepSeek(http, key) {
  // Ask the chat model for a JSON object. Returns it, or null if the model gave nothing usable.
  // Blank content happens in JSON mode, so it is retried once.
  function chatJson(system, user) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = postJson(http, `${DEEPSEEK_BASE}/chat/completions`, key, {
        model: 'deepseek-flash',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        response_format: { type: 'json_object' },
        thinking: { type: 'disabled' },
        max_tokens: 300,
      });
      const content = reply.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) continue;
      try {
        const parsed = JSON.parse(content);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  // { company, title }, each null when the email does not clearly say.
  function extractJob(email) {
    const parsed = chatJson(EXTRACT_PROMPT, `From: ${email.from}\nSubject: ${email.subject}\n\n${email.body}`) || {};
    return { company: textOrNull(parsed.company), title: textOrNull(parsed.title) };
  }

  // { start, end } (1-based, inclusive) of the job description within `lines`, or null.
  function pickDescriptionLines(lines) {
    if (!lines.length) return null;
    const sent = lines.slice(0, MAX_PAGE_LINES);
    const parsed = chatJson(LINES_PROMPT, numberLines(sent));
    if (!parsed) return null;
    const { start, end } = parsed;
    if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
    if (start < 1 || end < start || end > sent.length) return null;
    return { start, end };
  }

  return { extractJob, pickDescriptionLines };
}

if (typeof module !== 'undefined') {
  module.exports = { makeDeepSeek };
}
