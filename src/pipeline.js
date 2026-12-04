// The workflow: decide what to do with one email. Pure apart from the services passed in `deps`:
// { jev, deepseek, existingRows } (see makeJev, makeDeepSeek, findDuplicate).
if (typeof require !== 'undefined') {
  var { thresholds } = require('./settings.js');
  var { findDuplicate } = require('./sheet.js');
  var { selectLines } = require('./text.js');
}

var NO_JOB = { company: null, title: null };

function skip(reason, job) {
  return { action: 'skip', reason, fields: null, job };
}

// Returns { action: 'add'|'skip', reason, fields, job }. Errors from the services (with .kind)
// are not caught: the caller decides whether to retry later or stop.
function processEmail(email, deps) {
  const limits = thresholds();

  const confirmation = deps.jev.isConfirmation(email);
  if (confirmation < limits.confirmNo) {
    return skip(`not a confirmation (probability ${confirmation})`, NO_JOB);
  }

  const job = deps.deepseek.extractJob(email);
  const duplicate = findDuplicate(deps.existingRows, job.company, job.title);
  if (duplicate && duplicate.kind === 'exact') {
    return skip(`duplicate of row ${duplicate.row}`, job);
  }

  const results = deps.deepseek.search(`${job.company} ${job.title}`);
  const pick = deps.jev.pickPosting(job, results);
  const url = pick.index === null ? '' : results[pick.index].url;

  let description = '';
  const page = deps.deepseek.fetchPage(url);
  if (page) {
    const lines = page.split('\n');
    const range = deps.deepseek.pickDescriptionLines(lines);
    if (range) description = selectLines(lines, range.start, range.end);
  }

  return {
    action: 'add',
    reason: 'added',
    fields: {
      date: email.date,
      url,
      position: job.title,
      company: job.company,
      description,
      status: 'Applied',
      needsCheck: '',
      emailLink: email.link,
    },
    job,
  };
}

if (typeof module !== 'undefined') {
  module.exports = { processEmail };
}
