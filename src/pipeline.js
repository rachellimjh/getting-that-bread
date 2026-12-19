// The workflow: decide what to do with one email. Pure apart from the services passed in `deps`:
// { jev, deepseek, existingRows } (see makeJev, makeDeepSeek, findDuplicate).
if (typeof require !== 'undefined') {
  var { thresholds } = require('./settings.js');
  var { findDuplicate, findCompanyRow } = require('./sheet.js');
  var { selectLines, normalizeName } = require('./text.js');
  var { statusForKind, isFinalStatus, canReplaceStatus, isOwnWording, chooseRow } = require('./status.js');
  var { noopTracer } = require('./trace.js');
}

// Give up on an email after this many failed tries, so that one bad email is not checked every day.
var MAX_TRIES = 5;
var NO_JOB = { company: null, title: null };

function skip(reason, job) {
  return { action: 'skip', reason, fields: null, job };
}

// A row to add. Anything uncertain is listed in `flags`, which becomes the Needs Check cell.
// `values` overrides the cells that differ from a plain confirmation.
function addRow(email, job, flags, values) {
  return {
    action: 'add',
    reason: flags.length ? `added, flagged: ${flags.join('; ')}` : 'added',
    fields: Object.assign(
      {
        date: email.date,
        url: '',
        position: job.title || '',
        company: job.company || '',
        description: '',
        status: 'Applied',
        needsCheck: flags.join('; '),
        emailLink: email.link,
        latestEmail: '',
      },
      values,
    ),
    job,
  };
}

function missingDetails(job) {
  const missing = [];
  if (!job.company) missing.push('company missing');
  if (!job.title) missing.push('title missing');
  return missing;
}

// Returns { action: 'add'|'update'|'skip', reason, fields, job }, and for an update also target, status
// and note (see processUpdate). Errors from the services (with .kind) are not caught: the caller
// decides whether to retry later or stop.
function processEmail(email, deps) {
  const limits = thresholds();
  const verdict = deps.jev.classify(email);
  if (verdict.about < limits.confirmNo) {
    return skip(`not about an application (probability ${verdict.about})`, NO_JOB);
  }
  if (verdict.kind === 'other') {
    return skip(`no status change (confidence ${verdict.confidence})`, NO_JOB);
  }
  return verdict.kind === 'confirmation'
    ? processConfirmation(email, verdict, deps)
    : processUpdate(email, verdict, deps);
}

// An application was received: add a row for it, unless it is already in the sheet.
function processConfirmation(email, verdict, deps) {
  const limits = thresholds();
  const flags = [];
  if (verdict.about < limits.confirmYes || verdict.confidence < limits.confirmYes) {
    flags.push('unsure this is an application confirmation');
  }

  const job = deps.deepseek.extractJob(email);
  flags.push(...missingDetails(job));
  if (!job.company || !job.title) {
    // Without a title a duplicate cannot be ruled in or out, so still add the row, with a pointer.
    const companyRow = job.company ? findCompanyRow(deps.existingRows, job.company) : null;
    if (companyRow) flags.push(`company already in the sheet (row ${companyRow})`);
    // A link from the email needs no company or title to be read.
    return addRow(email, job, flags, job.postingUrl ? findPosting(job, deps, flags) : {});
  }

  const duplicate = findDuplicate(deps.existingRows, job.company, job.title);
  if (duplicate && duplicate.kind === 'exact') {
    return skip(`duplicate of row ${duplicate.row}`, job);
  }
  if (duplicate) flags.push(`possible duplicate of row ${duplicate.row}`);

  const posting = findPosting(job, deps, flags);
  return addRow(email, job, flags, posting);
}

// An interview, rejection or offer: change the status of the row it is about, or add a row if there is
// none. An update outcome has `target` (the existing row), `status` (null to leave it) and `note`
// (text to add to Needs Check).
function processUpdate(email, verdict, deps) {
  const limits = thresholds();
  const status = statusForKind(verdict.kind);
  const flags = [];
  if (verdict.about < limits.confirmYes) flags.push('unsure this is about an application');
  if (verdict.confidence < limits.confirmYes) {
    flags.push(`unsure this is ${verdict.kind === 'rejection' ? 'a' : 'an'} ${verdict.kind}`);
  }

  const match = deps.deepseek.matchRow(email, deps.existingRows);
  const job = { company: match.company, title: match.title };
  const { target, flag } = chooseRow(match, deps.existingRows, status);
  if (flag) flags.push(flag);

  if (!target) {
    const missing = missingDetails(job);
    flags.push(...missing);
    // The posting is no use once the answer is no.
    const posting = missing.length || verdict.kind === 'rejection' ? {} : findPosting(job, deps, flags);
    // The date applied is not known: this email came later.
    return addRow(email, job, flags, { date: '', status, emailLink: '', latestEmail: email.link, ...posting });
  }

  const change = (newStatus, note, reason) => ({
    action: 'update', target, status: newStatus, note, reason: `row ${target.row}: ${reason}`, fields: null, job,
  });
  if (normalizeName(target.status) === normalizeName(status)) {
    return skip(`row ${target.row} is already ${status}`, job);
  }
  if (canReplaceStatus(target.status, status)) {
    const oldStatus = target.status || 'blank';
    let note = '';
    if (flags.length) note = `${flags.join('; ')} (was ${oldStatus})`;
    else if (isOwnWording(target.status)) note = `was ${oldStatus}`;
    return change(status, note, `${oldStatus} -> ${status}`);
  }
  // A rejection that names no role may well be about another application, so it is not worth a note.
  if (!isFinalStatus(target.status) || (verdict.kind === 'rejection' && !job.title)) {
    return skip(`row ${target.row} keeps its status`, job);
  }
  const conflict = `${verdict.kind} email arrived but status is ${target.status}`;
  return change(null, [...flags, conflict].join('; '), conflict);
}

// The job's posting as { url, description }, each '' if not found. Adds the reason to `flags`.
// With a link from the email (job.postingUrl) that page is read and no search is done, unless the page
// has no job description. Then the link may be a company site or portal, or a sign-in page in front of
// the right posting: the search runs (if there is a company and title), and the email's link is kept,
// flagged, unless the search finds a posting. Traced as one find-posting span.
function findPosting(job, deps, flags) {
  const tracer = deps.tracer || noopTracer();
  const before = flags.length;
  let source = 'search';
  return tracer.observe(
    'find-posting',
    'span',
    { company: job.company, title: job.title },
    () => {
      const posting = postingFor(job, deps, flags, () => (source = 'email'));
      tracer.setTraceMetadata({ posting_source: source });
      return posting;
    },
    (posting) => ({ output: { url: posting.url, flags: flags.slice(before), source } }),
  );
}

function postingFor(job, deps, flags, usedEmailLink) {
  if (job.postingUrl) {
    const page = readPosting(job.postingUrl, deps, flags);
    if (!page.noDescription) {
      usedEmailLink();
      return { url: page.url, description: page.description };
    }
    if (job.company && job.title) {
      const searchFlags = [];
      const found = searchPosting(job, deps, searchFlags);
      if (found.url) {
        flags.push('email link was not a job posting', ...searchFlags);
        return found;
      }
    }
    usedEmailLink();
    flags.push('email link page had no job description');
    return { url: job.postingUrl, description: '' };
  }
  return searchPosting(job, deps, flags);
}

function searchPosting(job, deps, flags) {
  const limits = thresholds();
  const results = deps.deepseek.search(`${job.company} ${job.title}`);
  const pick = deps.jev.pickPosting(job, results);
  const matched =
    pick.index !== null && pick.confidence >= limits.matchConfidence && pick.exists >= limits.matchExists;
  if (!matched) {
    flags.push('no confident matching posting');
    return { url: '', description: '' };
  }
  const page = readPosting(results[pick.index].url, deps, flags);
  if (page.noDescription) flags.push('description not found');
  return { url: page.url, description: page.description };
}

// Read one posting page and pick out its description. An unreadable page is flagged here; a page with
// no description is left to the caller (noDescription), which decides what that means.
function readPosting(url, deps, flags) {
  const page = deps.deepseek.fetchPage(url);
  if (!page) {
    flags.push('page could not be read');
    return { url, description: '', noDescription: false };
  }
  const lines = page.split('\n');
  const range = deps.deepseek.pickDescriptionLines(lines);
  if (!range) return { url, description: '', noDescription: true };
  return { url, description: selectLines(lines, range.start, range.end), noDescription: false };
}

// Handle a list of emails, oldest first, until the deadline. `process(email, existingRows)` returns
// an Outcome (normally processEmail with its services). Rows added here join `existingRows` at once,
// so a second email for the same application is caught as a duplicate, in preview mode too. Updated
// statuses are tracked there as well. `updateRow(target, change)` throws a retryable error if the row
// has moved since the run started.
// A retryable error is logged and the email left for the next run, until MAX_TRIES (`tries` says how often
// each email failed before, see failedTries). Any other error stops the run.
function runBatch(args) {
  const { emails, processed, existingRows, process, writeRow, updateRow, writeLog, now, deadline, preview } = args;
  const tries = args.tries || new Map();
  let nextRow = args.nextRow;
  const summary = { added: 0, updated: 0, skipped: 0, retried: 0, failed: 0, stoppedEarly: false };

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
      if (outcome.action === 'update' && !preview) {
        updateRow(outcome.target, { status: outcome.status, note: outcome.note, link: email.link });
      }
    } catch (error) {
      if (error.kind !== 'retryable') throw error;
      if (!preview && (tries.get(email.id) || 0) + 1 >= MAX_TRIES) {
        writeLog({ ...entry, outcome: 'failed', reason: `gave up after ${MAX_TRIES} tries: ${error.message}` }, preview);
        summary.failed++;
      } else {
        writeLog({ ...entry, outcome: 'retry', reason: error.message }, preview);
        summary.retried++;
      }
      continue;
    }

    entry.company = outcome.job.company;
    entry.title = outcome.job.title;
    if (outcome.action === 'add') {
      if (!preview) writeRow(outcome.fields);
      const { company, position, status } = outcome.fields;
      existingRows.push({ row: nextRow++, company, title: position, status });
      writeLog({ ...entry, url: outcome.fields.url, outcome: 'added', reason: outcome.reason }, preview);
      summary.added++;
    } else if (outcome.action === 'update') {
      if (outcome.status) outcome.target.status = outcome.status;
      writeLog({ ...entry, outcome: 'updated', reason: outcome.reason }, preview);
      summary.updated++;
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
