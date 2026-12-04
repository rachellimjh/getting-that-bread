// Jev client: two judgments, "is this a confirmation?" and "which result is the posting?".
// Jev answers with probabilities; the thresholds that act on them live in settings.js.
if (typeof require !== 'undefined') {
  var { postJson, fail } = require('./http.js');
}

var JEV_URL = 'https://api.typesafe.ai/v1/systemone';
var JEV_MODEL = 'jev-1.14.0';

var CONFIRMED_QUESTION = {
  type: 'noul',
  instructions:
    'Is this email confirming that the person has submitted an application for a specific job? ' +
    'Answer no for job alerts, job recommendations, newsletters, rejections, interview invitations, ' +
    'assessment invitations and any message about something else.',
  criteria: {
    true: 'The email says an application for a job was submitted or received.',
    false: 'The email is anything else, such as a job alert, a rejection, an interview invitation or marketing.',
  },
};

var EXISTS_QUESTION = {
  type: 'noul',
  instructions:
    'Is at least one of the results the posting for this exact job (this role at this company), ' +
    'not a list of jobs, a company page or a different role?',
};

function makeJev(http, key) {
  // Ask Jev some questions about one piece of state. Returns the answers by question name.
  function ask(state, questions) {
    const reply = postJson(http, JEV_URL, key, { model: JEV_MODEL, state, questions });
    return reply.answers || {};
  }

  function noulOf(answer) {
    if (!answer || typeof answer.noul !== 'number') throw fail('retryable', 'Jev reply was missing an answer');
    return answer.noul;
  }

  // Probability (0 to 1) that the email confirms a job application.
  function isConfirmation(email) {
    const answers = ask({ from: email.from, subject: email.subject, body: email.body }, {
      confirmed: CONFIRMED_QUESTION,
    });
    return noulOf(answers.confirmed);
  }

  // Which search result is the job's posting. index is null when Jev picks none of them.
  // `exists` is a second opinion on whether any result is the posting, because a "none of these"
  // option inside a choice can work poorly.
  function pickPosting(job, results) {
    if (!results.length) return { index: null, confidence: 0, exists: 0 };
    const state = {
      job: { company: job.company, title: job.title },
      results: results.map((result, i) => ({ id: `r${i}`, title: result.title, url: result.url, summary: result.summary })),
    };
    const criteria = {};
    results.forEach((result, i) => {
      criteria[`r${i}`] = `The posting for this job is \`results[${i}]\`.`;
    });
    criteria.none =
      'None of the results is the posting for this job: each is a different company, a different role, ' +
      'a list of jobs or an unrelated page.';
    const answers = ask(state, {
      match: {
        type: 'choice',
        instructions: 'Which search result is the posting for the job in `job`?',
        criteria,
      },
      exists: EXISTS_QUESTION,
    });
    const match = answers.match;
    if (!match || typeof match.choice !== 'string' || typeof match.confidence !== 'number') {
      throw fail('retryable', 'Jev reply was missing an answer');
    }
    const picked = /^r(\d+)$/.exec(match.choice);
    const index = picked && Number(picked[1]) < results.length ? Number(picked[1]) : null;
    return { index, confidence: match.confidence, exists: noulOf(answers.exists) };
  }

  return { isConfirmation, pickPosting };
}

if (typeof module !== 'undefined') {
  module.exports = { makeJev };
}
