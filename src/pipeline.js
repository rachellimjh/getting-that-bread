// The workflow: decide what to do with one email. Pure apart from the services passed in `deps`:
// { jev, deepseek, existingRows } (see makeJev, makeDeepSeek, findDuplicate).
if (typeof require !== 'undefined') {
  var { thresholds } = require('./settings.js');
  var { findDuplicate, findCompanyRow } = require('./sheet.js');
  var { selectLines } = require('./text.js');
}

var NO_JOB = { company: null, title: null };

function skip(reason, job) {
  return { action: 'skip', reason, fields: null, job };
}

// A row to add. Anything uncertain is listed in `flags`, which becomes the Needs Check cell.
function addRow(email, job, url, description, flags) {
  return {
    action: 'add',
    reason: flags.length ? `added, flagged: ${flags.join('; ')}` : 'added',
    fields: {
      date: email.date,
      url,
      position: job.title || '',
      company: job.company || '',
      description,
      status: 'Applied',
      needsCheck: flags.join('; '),
      emailLink: email.link,
    },
    job,
  };
}

// Returns { action: 'add'|'skip', reason, fields, job }. Errors from the services (with .kind)
// are not caught: the caller decides whether to retry later or stop.
function processEmail(email, deps) {
  const limits = thresholds();
  const flags = [];

  const confirmation = deps.jev.isConfirmation(email);
  if (confirmation < limits.confirmNo) {
    return skip(`not a confirmation (probability ${confirmation})`, NO_JOB);
  }
  if (confirmation < limits.confirmYes) flags.push('unsure this is an application confirmation');

  const job = deps.deepseek.extractJob(email);
  if (!job.company) flags.push('company missing');
  if (!job.title) flags.push('title missing');
  if (!job.company || !job.title) {
    // Without a title a duplicate cannot be ruled in or out, so still add the row, with a pointer.
    const companyRow = job.company ? findCompanyRow(deps.existingRows, job.company) : null;
    if (companyRow) flags.push(`company already in the sheet (row ${companyRow})`);
    return addRow(email, job, '', '', flags);
  }

  const duplicate = findDuplicate(deps.existingRows, job.company, job.title);
  if (duplicate && duplicate.kind === 'exact') {
    return skip(`duplicate of row ${duplicate.row}`, job);
  }
  if (duplicate) flags.push(`possible duplicate of row ${duplicate.row}`);

  const results = deps.deepseek.search(`${job.company} ${job.title}`);
  const pick = deps.jev.pickPosting(job, results);
  const matched =
    pick.index !== null && pick.confidence >= limits.matchConfidence && pick.exists >= limits.matchExists;
  if (!matched) {
    flags.push('no confident matching posting');
    return addRow(email, job, '', '', flags);
  }
  const url = results[pick.index].url;

  const page = deps.deepseek.fetchPage(url);
  if (!page) {
    flags.push('page could not be read');
    return addRow(email, job, url, '', flags);
  }
  const lines = page.split('\n');
  const range = deps.deepseek.pickDescriptionLines(lines);
  if (!range) {
    flags.push('description not found');
    return addRow(email, job, url, '', flags);
  }
  return addRow(email, job, url, selectLines(lines, range.start, range.end), flags);
}

// Handle a list of emails, oldest first, until the deadline. `process(email, existingRows)` returns
// an Outcome (normally processEmail with its services). Rows added here join `existingRows` at once,
// so a second email for the same application is caught as a duplicate, in preview mode too.
// A retryable error is logged and the email left for the next run; any other error stops the run.
function runBatch(args) {
  const { emails, processed, existingRows, process, writeRow, writeLog, now, deadline, preview } = args;
  let nextRow = args.nextRow;
  const summary = { added: 0, skipped: 0, retried: 0, stoppedEarly: false };

  for (const email of emails) {
    if (processed.has(email.id)) continue;
    if (now() >= deadline) {
      summary.stoppedEarly = true;
      break;
    }

    const entry = { id: email.id, date: email.date, subject: email.subject, company: null, title: null, url: '' };
    let outcome;
    try {
      outcome = process(email, existingRows);
    } catch (error) {
      if (error.kind !== 'retryable') throw error;
      writeLog({ ...entry, outcome: 'retry', reason: error.message }, preview);
      summary.retried++;
      continue;
    }

    entry.company = outcome.job.company;
    entry.title = outcome.job.title;
    if (outcome.action === 'add') {
      if (!preview) writeRow(outcome.fields);
      existingRows.push({ row: nextRow++, company: outcome.job.company, title: outcome.job.title });
      writeLog({ ...entry, url: outcome.fields.url, outcome: 'added', reason: outcome.reason }, preview);
      summary.added++;
    } else {
      writeLog({ ...entry, outcome: 'skipped', reason: outcome.reason }, preview);
      summary.skipped++;
    }
  }
  return summary;
}

if (typeof module !== 'undefined') {
  module.exports = { processEmail, runBatch };
}
