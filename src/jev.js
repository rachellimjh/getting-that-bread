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

var ABOUT_QUESTION = {
  type: 'noul',
  instructions:
    'Is this email about a specific job application this person made, at any stage, or about an ' +
    'interview, assessment or offer for a job? Answer no for job alerts, job recommendations, ' +
    'newsletters, marketing, and applications that are not for a job, such as a bank account, a visa or a school.',
};

var KIND_QUESTION = {
  type: 'choice',
  instructions: 'What does this email tell the person about their job application?',
  criteria: {
    confirmation: 'Their application was submitted or received.',
    interview:
      'They are invited to the next stage: an interview, an online assessment or test, a recorded video ' +
      'interview such as HireVue, or another round.',
    rejection: 'They are not going further: the application was unsuccessful or the role went to someone else.',
    offer: 'They are offered the job.',
    other:
      'Anything else, such as an application still under review, a reminder that brings no new stage, ' +
      'a survey, or an email that is not about a job application.',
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

  // What an email is, in one call: the probability (0 to 1) that it is about a job application, which
  // kind it is (a key of KIND_QUESTION.criteria), and how sure Jev is of the kind.
  function classify(email) {
    const answers = ask({ from: email.from, subject: email.subject, body: email.body }, {
      about: ABOUT_QUESTION,
      kind: KIND_QUESTION,
    });
    const kind = answers.kind;
    if (!kind || !Object.keys(KIND_QUESTION.criteria).includes(kind.choice) || typeof kind.confidence !== 'number') {
      throw fail('retryable', 'Jev reply was missing an answer');
    }
    return { about: noulOf(answers.about), kind: kind.choice, confidence: kind.confidence };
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

  return { isConfirmation, classify, pickPosting };
}

if (typeof module !== 'undefined') {
  module.exports = { makeJev };
}
