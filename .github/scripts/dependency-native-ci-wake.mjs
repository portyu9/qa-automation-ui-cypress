/** One bounded owner-authenticated PR wake; never a qualification or merge proof. */
const SHA = /^[0-9a-f]{40}$/u;
const PREFIX = '<!-- dependency-native-ci-wake:v1:';
const STARTUP_GRACE_MS = 120_000;
const CLOSE_WINDOW_MS = 120_000;
const POST_WAKE_GRACE_MS = 600_000;
const DISCOVERY_WINDOW_MS = 86_400_000;
const STALE_REASON = 'PR is not rebased directly on the current base branch head';

function requireProof(condition, message) {
  if (!condition) throw new Error(`Native CI wake: ${message}`);
}

function timestamp(value, now) {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed <= now ? parsed : null;
}

function observationClock(now) {
  requireProof(typeof now === 'function', 'observation clock must be a function');
  let previous = -Infinity;
  return () => {
    const current = now();
    requireProof(current instanceof Date && Number.isFinite(current.getTime())
      && current.getTime() >= previous, 'observation clock is invalid or moved backwards');
    previous = current.getTime();
    return previous;
  };
}

function owner(user, config) {
  return user?.login === config.ownerApprovalLogin && user?.id === config.ownerApprovalUserId;
}

function sameSubject(left, right) {
  return left?.pull?.number === right?.pull?.number
    && left?.pull?.head?.sha === right?.pull?.head?.sha
    && left?.pull?.head?.ref === right?.pull?.head?.ref
    && left?.pull?.base?.ref === right?.pull?.base?.ref
    && left?.provenance?.commit?.parents?.[0]?.sha === right?.provenance?.commit?.parents?.[0]?.sha;
}

function subjectProof(assessment, api, config, now, { restoring = false } = {}) {
  const pull = assessment?.pull;
  const commit = assessment?.provenance?.commit;
  const reasons = assessment?.provenance?.reasons;
  const branch = pull?.head?.ref;
  const sameRepository = pull?.head?.repo?.full_name === api.repository
    && pull?.base?.repo?.full_name === api.repository;
  const sourceTime = timestamp(commit?.commit?.committer?.date, now);
  const createdTime = timestamp(pull?.created_at, now);
  if (!pull || !Number.isSafeInteger(pull.number) || pull.number < 1
    || !SHA.test(pull.head?.sha || '') || !SHA.test(assessment.baseSha || '')
    || pull.user?.login !== config.botLogin || pull.user?.id !== config.botUserId
    || !sameRepository || pull.base?.ref !== config.baseBranch || pull.merged !== false
    || pull.draft !== false || !['open', 'closed'].includes(pull.state)
    || typeof branch !== 'string' || !/^dependabot\/[A-Za-z0-9._/-]+$/u.test(branch)
    || branch.includes('..') || branch.includes('//') || branch.endsWith('/')
    || branch.endsWith('.') || branch.endsWith('.lock')
    || sourceTime === null || createdTime === null
    || commit?.sha !== pull.head.sha || commit?.parents?.length !== 1
    || !SHA.test(commit.parents[0].sha || '')
    || !Array.isArray(reasons) || assessment.metadataAssessment?.eligible !== true) return null;
  const labels = new Set((pull.labels || []).map((label) => typeof label === 'string' ? label : label.name));
  if ((config.manualReviewLabels || []).some((label) => labels.has(label))) return null;
  if (restoring) {
    // Restore only the immutable signed source covered by the durable intent.
    // Main may advance while a close/reopen is interrupted; reopening that stale
    // PR cannot authorize merging it. Ordinary provenance/refresh remains intact.
    if (reasons.some((reason) => reason !== STALE_REASON)
      || (reasons.length === 0 && assessment.provenance.eligible !== true)
      || reasons.length > 1) return null;
  } else if (assessment.provenance.eligible !== true || reasons.length !== 0
    || assessment.semantic?.eligible !== true || commit.parents[0].sha !== assessment.baseSha) return null;
  return { pull, head: pull.head.sha, base: commit.parents[0].sha, since: Math.max(sourceTime, createdTime) };
}

function allMissing(assessment, config) {
  const rows = assessment?.qualification?.qualifications;
  const required = config.requiredWorkflows;
  return assessment?.qualification?.allSuccess === false
    && assessment?.qualification?.anyFailed === false
    && Array.isArray(rows) && Array.isArray(required) && required.length > 0
    && rows.length === required.length
    && new Set(required.map((item) => item.file)).size === required.length
    && required.every((item) => {
      const matches = rows.filter((row) => row.workflow === item.workflow
        && row.gate === item.gate && row.file === item.file);
      return matches.length === 1 && matches[0].state === 'missing' && matches[0].runId === null;
    });
}

function receiptMarker(subject, suffix = '') {
  return `${PREFIX}${subject.pull.number}:${subject.head}:${subject.base}${suffix} -->`;
}

function receipts(comments, subject, config, now) {
  requireProof(Array.isArray(comments), 'comment inventory is incomplete');
  const marker = receiptMarker(subject);
  const matching = comments.filter((item) => owner(item.user, config)
    && item.performed_via_github_app == null
    && String(item.body || '').split('\n').includes(marker));
  requireProof(matching.length <= 1, 'ambiguous owner intent receipts');
  const intent = matching[0];
  if (intent) {
    const at = timestamp(intent.created_at, now);
    requireProof(Number.isSafeInteger(intent.id) && intent.id > 0
      && at !== null && at >= subject.since && intent.created_at === intent.updated_at,
    'owner intent is edited, malformed or outside the signed subject lifetime');
  }
  const aborted = comments.some((item) => owner(item.user, config)
    && item.performed_via_github_app == null
    && String(item.body || '').split('\n').includes(receiptMarker(subject, ':aborted')));
  return { intent, aborted };
}

function transitionProof(events, subject, config, now) {
  requireProof(Array.isArray(events), 'event inventory is incomplete');
  const transitions = [];
  for (const event of events) {
    if (!['closed', 'reopened'].includes(event.event)) continue;
    const at = timestamp(event.created_at, now);
    requireProof(at !== null && Number.isSafeInteger(event.id) && event.id > 0,
      'closure event identity or time is invalid');
    if (at >= subject.since) transitions.push(event);
  }
  requireProof(new Set(transitions.map((item) => item.id)).size === transitions.length,
    'closure event inventory is duplicated');
  requireProof(transitions.length <= 2 && transitions.every((item) => owner(item.actor, config)),
    'prior manual, repeated or foreign closure must not be overridden');
  transitions.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
  if (transitions.length > 0) requireProof(transitions[0].event === 'closed', 'reopen lacks its original close');
  if (transitions.length === 2) requireProof(transitions[1].event === 'reopened', 'multiple closes are ambiguous');
  return transitions;
}

function verifyInterruptedClosure(pull, transitions, intent, subject, now) {
  requireProof(intent && transitions.length === 1 && transitions[0].event === 'closed',
    'closed PR lacks a unique interrupted owner wake');
  const intentAt = timestamp(intent.created_at, now);
  const closedAt = timestamp(pull.closed_at, now);
  const eventAt = timestamp(transitions[0].created_at, now);
  requireProof(intentAt !== null && closedAt !== null && eventAt !== null
    && closedAt >= intentAt && closedAt - intentAt <= CLOSE_WINDOW_MS
    && Math.abs(closedAt - eventAt) <= 2000 && intentAt >= subject.since,
  'closure does not match the bounded owner intent');
}

async function revalidate(api, assessment, config, helpers, clock, state, restoring) {
  const fresh = await helpers.assessPull(api, assessment.pull.number, config, { includeQualification: true });
  const subject = subjectProof(fresh, api, config, clock(), { restoring });
  requireProof(subject && sameSubject(assessment, fresh) && fresh.pull.state === state,
    'live PR identity, provenance, state or exact head changed');
  if (!restoring) requireProof(fresh.baseSha === assessment.baseSha, 'accepted main advanced before the wake');
  const ref = await api.get('/git/ref/heads/' + encodeURIComponent(fresh.pull.head.ref));
  requireProof(ref?.object?.type === 'commit' && ref.object.sha === subject.head,
    'native branch no longer points to the proven signed head');
  return { fresh, subject };
}

async function liveIntentHistory(api, subject, config, clock, expectedIntent) {
  const [comments, events] = await Promise.all([
    api.paginate(`/issues/${subject.pull.number}/comments`),
    api.paginate(`/issues/${subject.pull.number}/events`),
  ]);
  const record = receipts(comments, subject, config, clock());
  requireProof(record.intent && !record.aborted
    && record.intent.id === expectedIntent.id
    && record.intent.body === expectedIntent.body
    && record.intent.created_at === expectedIntent.created_at,
  'owner intent changed during live revalidation');
  return { record, transitions: transitionProof(events, subject, config, clock()) };
}

async function proveReopen(api, assessment, config, helpers, clock, intent) {
  const { fresh, subject } = await revalidate(api, assessment, config, helpers, clock, 'closed', true);
  const history = await liveIntentHistory(api, subject, config, clock, intent);
  verifyInterruptedClosure(fresh.pull, history.transitions, history.record.intent, subject, clock());
  return subject;
}

export async function reconcileNativeCiWake({
  api, ownerApi, assessment, config, helpers, allowMutations = false, now = () => new Date(),
}) {
  if (!allowMutations || config.automergeEnabled !== true) return { state: 'wake-mutations-disabled' };
  const clock = observationClock(now);
  const observed = clock();
  const restoring = assessment?.pull?.state === 'closed';
  const subject = subjectProof(assessment, api, config, observed, { restoring });
  if (!subject) return { state: 'wake-subject-ineligible' };
  if (!restoring && !allMissing(assessment, config)) return { state: 'native-validation-present-or-ineligible' };
  if (!restoring && observed - subject.since < STARTUP_GRACE_MS) return { state: 'native-startup-grace' };
  requireProof(ownerApi?.repository === api.repository, 'owner API is not bound to the same repository');
  await helpers.verifyOwnerIdentity(ownerApi, config);
  const number = subject.pull.number;
  let comments = await api.paginate(`/issues/${number}/comments`);
  const events = await api.paginate(`/issues/${number}/events`);
  let record = receipts(comments, subject, config, clock());
  if (record.aborted) return { state: 'native-wake-aborted' };
  const transitions = transitionProof(events, subject, config, clock());
  if (subject.pull.state === 'open' && transitions.length === 2) {
    requireProof(record.intent && Date.parse(transitions[0].created_at) >= Date.parse(record.intent.created_at),
      'completed wake does not have its owner intent');
    requireProof(clock() - Date.parse(transitions[1].created_at) <= POST_WAKE_GRACE_MS,
      'one owner wake was exhausted without native validation; platform intervention is required');
    return { state: 'native-owner-wake-already-completed' };
  }
  if (subject.pull.state === 'open' && transitions.length > 0) {
    return { state: 'native-wake-event-visibility-pending' };
  }
  if (restoring) {
    verifyInterruptedClosure(subject.pull, transitions, record.intent, subject, clock());
    await proveReopen(api, assessment, config, helpers, clock, record.intent);
    await ownerApi.patch(`/pulls/${number}`, { state: 'open' });
    const after = await api.get(`/pulls/${number}`);
    requireProof(after?.state === 'open' && after.head?.sha === subject.head,
      'reopened PR identity could not be confirmed');
    return { state: 'native-owner-wake-resumed', head: subject.head };
  }
  if (!record.intent) {
    await ownerApi.post(`/issues/${number}/comments`, { body: [
      receiptMarker(subject),
      'One owner-authorized close/reopen wake for this canonical signed Dependabot subject.',
      'No source ref is written and no status, approval, test result or merge authority is created.',
      'A deliberate later closure, changed head or ambiguous history must never be reopened.',
    ].join('\n') });
    comments = await api.paginate(`/issues/${number}/comments`);
    record = receipts(comments, subject, config, clock());
    if (!record.intent) return { state: 'native-wake-intent-visibility-pending' };
  }
  const decisionAt = clock();
  const intentAt = timestamp(record.intent.created_at, decisionAt);
  requireProof(intentAt !== null && decisionAt - intentAt <= CLOSE_WINDOW_MS,
    'unused owner intent expired; refusing a delayed unproven closure');
  const { fresh } = await revalidate(api, assessment, config, helpers, clock, 'open', false);
  if (!allMissing(fresh, config)) {
    await ownerApi.post(`/issues/${number}/comments`, {
      body: receiptMarker(subject, ':aborted') + '\nNative validation appeared; no close/reopen was performed.',
    });
    return { state: 'native-validation-arrived-no-wake' };
  }
  const liveHistory = await liveIntentHistory(api, subject, config, clock, record.intent);
  requireProof(liveHistory.transitions.length === 0, 'closure history changed before owner wake');
  await ownerApi.patch(`/pulls/${number}`, { state: 'closed' });
  // A transport failure here is NOT retried blindly. A later trusted sweep
  // discovers the closed PR and proves the exact immutable intent and events.
  await proveReopen(api, assessment, config, helpers, clock, record.intent);
  await ownerApi.patch(`/pulls/${number}`, { state: 'open' });
  const after = await api.get(`/pulls/${number}`);
  requireProof(after?.state === 'open' && after.head?.sha === subject.head,
    'owner wake did not leave the exact PR open');
  return { state: 'native-owner-wake-requested', head: subject.head };
}

export async function reconcileClosedNativeCiWakes({
  api, ownerApi, config, helpers, allowMutations = false, now = () => new Date(),
}) {
  const results = [];
  const failures = [];
  if (!allowMutations || config.automergeEnabled !== true) return { results, failures };
  const clock = observationClock(now);
  const observed = clock();
  const pulls = await api.paginate('/pulls?state=closed&sort=updated&direction=desc');
  requireProof(Array.isArray(pulls), 'closed PR inventory is incomplete');
  for (const pull of pulls) {
    const updated = timestamp(pull.updated_at, observed);
    if (pull.state !== 'closed' || pull.merged_at != null || pull.user?.login !== config.botLogin
      || pull.user?.id !== config.botUserId || updated === null || observed - updated > DISCOVERY_WINDOW_MS) continue;
    try {
      const comments = await api.paginate(`/issues/${pull.number}/comments`);
      requireProof(Array.isArray(comments), 'closed PR comments are incomplete');
      const headPrefix = `${PREFIX}${pull.number}:${pull.head?.sha}:`;
      if (!comments.some((item) => owner(item.user, config) && item.performed_via_github_app == null
        && String(item.body || '').split('\n').some((line) => line.startsWith(headPrefix)))) continue;
      const assessment = await helpers.assessPull(api, pull.number, config, { includeQualification: true });
      results.push({ number: pull.number, ...(await reconcileNativeCiWake({
        api, ownerApi, assessment, config, helpers, allowMutations, now,
      })) });
    } catch (error) {
      failures.push({ number: pull.number, error: error?.message || String(error) });
    }
  }
  return { results, failures };
}
