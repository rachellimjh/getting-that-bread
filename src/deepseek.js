// DeepSeek client: a chat model for reading emails and pages, plus web search and page fetch.
if (typeof require !== 'undefined') {
  var { numberLines, capText } = require('./text.js');
  var { postJson } = require('./http.js');
  var { noopTracer } = require('./trace.js');
}

var DEEPSEEK_BASE = 'https://api.deepseek.com';
var DEEPSEEK_CHAT_MODEL = 'deepseek-flash';
var DEEPSEEK_CHAT_PARAMETERS = { response_format: { type: 'json_object' }, thinking: { type: 'disabled' }, max_tokens: 300 };
var MAX_PAGE_LINES = 600;
var MAX_QUERY_LENGTH = 128;

var EXTRACT_PROMPT =
  'You read a job application confirmation email. Each link in it is shown as [link N], and the links are ' +
  'listed by number after the email. Reply only with json like ' +
  '{"company": "Acme", "title": "Data Engineer", "postingLink": 1}. "company" is the employer the person applied to. ' +
  '"title" is the exact job title they applied for. "postingLink" is the number of the link that opens the job ' +
  'posting or application page for the job this person applied to. Links to other jobs, similar jobs or ' +
  'recommendations, the company home page, unsubscribe, privacy or help pages do not count. ' +
  'Use null for anything the email does not clearly state.';

var MATCH_PROMPT =
  'You read an email about a job application and find the application in a list of rows from a spreadsheet. ' +
  'Reply only with json like {"company": "Acme", "title": "Data Engineer", "sameCompany": [3, 7], "sameRole": 7}. ' +
  '"company" is the employer. "title" is the exact job title the email names. Use null for either one if the ' +
  'email does not clearly state it. "sameCompany" lists the number of every row with that employer, also when ' +
  'the row uses another name or an abbreviation for it, or [] if there is none. "sameRole" is the number of the ' +
  'one row for the job the email names, or null if the email names no job or no row fits it.';

var LINES_PROMPT =
  'You are given a web page split into numbered lines. Find the job description: the responsibilities and ' +
  'requirements of the role. Leave out site navigation, footers, cookie notices and other jobs. ' +
  'Reply only with json like {"start": 12, "end": 48}: the first and last line numbers of the job description. ' +
  'If the page has no job description, reply {"start": null, "end": null}.';

function textOrNull(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function emailAsText(email) {
  return `From: ${email.from}\nSubject: ${email.subject}\n\n${email.body}`;
}

// DeepSeek's usage in Langfuse's buckets, which must not overlap: cached prompt tokens are not also input.
function deepseekUsage(usage) {
  if (!usage) return undefined;
  const { prompt_cache_hit_tokens: hit, prompt_cache_miss_tokens: miss } = usage;
  if (typeof hit === 'number' && typeof miss === 'number') {
    return { input: miss, input_cached_tokens: hit, output: usage.completion_tokens };
  }
  return { input: usage.prompt_tokens, output: usage.completion_tokens };
}

// The reply's content for the trace: parsed JSON, the raw text if it is not JSON, or null if blank.
function chatReplyOutput(reply) {
  const content = reply.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) return null;
  try {
    return JSON.parse(content);
  } catch (e) {
    return content;
  }
}

// `tracer` (see trace.js) records each call for Langfuse; without one nothing is recorded.
function makeDeepSeek(http, key, tracer) {
  tracer = tracer || noopTracer();

  // Ask the chat model for a JSON object. Returns it, or null if the model gave nothing usable.
  // Blank content happens in JSON mode, so it is retried once. `name` names the call in the trace;
  // each attempt is its own generation.
  function chatJson(name, system, user) {
    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ];
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = tracer.observe(
        name,
        'generation',
        messages,
        () => postJson(http, `${DEEPSEEK_BASE}/chat/completions`, key, { model: DEEPSEEK_CHAT_MODEL, messages, ...DEEPSEEK_CHAT_PARAMETERS }),
        (answer) => ({
          model: DEEPSEEK_CHAT_MODEL,
          modelParameters: DEEPSEEK_CHAT_PARAMETERS,
          usage: deepseekUsage(answer.usage),
          output: chatReplyOutput(answer),
        }),
      );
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

  // { company, title, postingUrl }, each null when the email does not clearly say. The model names the
  // posting link by its number in email.links, so the URL always comes from the email itself; a number
  // that was not sent is ignored.
  function extractJob(email) {
    const links = email.links || [];
    const list = links.map((link, i) => `${i + 1}: ${link}`).join('\n');
    const parsed = chatJson('extract-job', EXTRACT_PROMPT, `${emailAsText(email)}\n\nLinks: ${list ? `\n${list}` : '(none)'}`) || {};
    const number = parsed.postingLink;
    const postingUrl = Number.isInteger(number) && number >= 1 && number <= links.length ? links[number - 1] : null;
    return { company: textOrNull(parsed.company), title: textOrNull(parsed.title), postingUrl };
  }

  // Which of `rows` an email is about: { company, title, sameCompany, sameRole }. sameCompany holds the
  // row numbers of that employer, sameRole the one for the job named, or null. The model can make up
  // numbers, so only those of rows it was sent are kept. chooseRow in status.js makes the decision.
  function matchRow(email, rows) {
    const sent = rows.filter((row) => row.company.trim());
    const list = sent.map(({ row, company, title }) => JSON.stringify({ row, company, title })).join('\n');
    const parsed = chatJson('match-row', MATCH_PROMPT, `Rows:\n${list || '(none)'}\n\nEmail:\n${emailAsText(email)}`) || {};
    const title = textOrNull(parsed.title);
    const sameCompany = (Array.isArray(parsed.sameCompany) ? parsed.sameCompany : []).filter((number) =>
      sent.some((row) => row.row === number),
    );
    const sameRole = title && sameCompany.includes(parsed.sameRole) ? parsed.sameRole : null;
    return { company: textOrNull(parsed.company), title, sameCompany, sameRole };
  }

  // { start, end } (1-based, inclusive) of the job description within `lines`, or null.
  function pickDescriptionLines(lines) {
    if (!lines.length) return null;
    const sent = lines.slice(0, MAX_PAGE_LINES);
    const parsed = chatJson('pick-description-lines', LINES_PROMPT, numberLines(sent));
    if (!parsed) return null;
    const { start, end } = parsed;
    if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
    if (start < 1 || end < start || end > sent.length) return null;
    return { start, end };
  }

  // Up to 10 search results as { title, url, summary }. The API allows queries of 128 characters.
  function search(query) {
    const sent = capText(query, MAX_QUERY_LENGTH);
    return tracer.observe(
      'search-postings',
      'retriever',
      { query: sent },
      () => {
        const reply = postJson(http, `${DEEPSEEK_BASE}/v1/tools/search`, key, { query: sent, count: 10 });
        return (reply.results || [])
          .filter((hit) => hit.url)
          .map((hit) => ({ title: hit.title || '', url: hit.url, summary: hit.summary || hit.snippet || '' }));
      },
      (hits) => ({ output: hits.map(({ title, url }) => ({ title, url })) }),
    );
  }

  // The page as Markdown text, or null if it cannot be read: blocked, missing, a bad or oversized URL,
  // empty, or one the fetch tool fails or times out on. These are problems with one page, and the row is
  // worth adding without it. A bad key (401), no balance (402) or a rate limit (429) still raise an error.
  function fetchPage(url) {
    const unreadable = [0, 400, 403, 404, 408, 410, 413, 422, 451, 500, 502, 503, 504];
    // The page text is not traced here: it is the input of pick-description-lines.
    return tracer.observe(
      'fetch-posting-page',
      'retriever',
      { url },
      () => {
        const reply = postJson(http, `${DEEPSEEK_BASE}/v1/tools/fetch`, key, { url }, unreadable);
        return reply && reply.content ? reply.content : null;
      },
      (page) => ({ output: page ? { readable: true, lines: page.split('\n').length } : { readable: false } }),
    );
  }

  return { extractJob, matchRow, pickDescriptionLines, search, fetchPage };
}

if (typeof module !== 'undefined') {
  module.exports = { makeDeepSeek, deepseekUsage };
}
