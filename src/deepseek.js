// DeepSeek client: a chat model for reading emails and pages, plus web search and page fetch.
if (typeof require !== 'undefined') {
  var { numberLines, capText } = require('./text.js');
  var { postJson } = require('./http.js');
}

var DEEPSEEK_BASE = 'https://api.deepseek.com';
var MAX_PAGE_LINES = 600;
var MAX_QUERY_LENGTH = 128;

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

  // Up to 10 search results as { title, url, summary }. The API allows queries of 128 characters.
  function search(query) {
    const reply = postJson(http, `${DEEPSEEK_BASE}/v1/tools/search`, key, {
      query: capText(query, MAX_QUERY_LENGTH),
      count: 10,
    });
    return (reply.results || [])
      .filter((hit) => hit.url)
      .map((hit) => ({ title: hit.title || '', url: hit.url, summary: hit.summary || hit.snippet || '' }));
  }

  // The page as Markdown text, or null if it cannot be read: blocked, missing, a bad or oversized URL,
  // or empty. These are problems with one page, so they must not stop the whole run. A bad key (401),
  // no balance (402) or a rate limit (429) still raise an error.
  function fetchPage(url) {
    const unreadable = [400, 403, 404, 410, 413, 422, 451];
    const reply = postJson(http, `${DEEPSEEK_BASE}/v1/tools/fetch`, key, { url }, unreadable);
    return reply && reply.content ? reply.content : null;
  }

  return { extractJob, pickDescriptionLines, search, fetchPage };
}

if (typeof module !== 'undefined') {
  module.exports = { makeDeepSeek };
}
