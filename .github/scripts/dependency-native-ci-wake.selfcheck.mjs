import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileNativeCiWake, reconcileClosedNativeCiWakes } from './dependency-native-ci-wake.mjs';

const HEAD = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const NEXT = 'c'.repeat(40);
const REPO = 'owner/qa';
const OWNER = { login: 'owner', id: 17 };
const BOT = { login: 'dependabot[bot]', id: 49699333 };
const START = Date.parse('2026-12-20T12:00:00Z');
const clone = (value) => structuredClone(value);

function fixture() {
  const config = {
    automergeEnabled: true, botLogin: BOT.login, botUserId: BOT.id,
    ownerApprovalLogin: OWNER.login, ownerApprovalUserId: OWNER.id,
    baseBranch: 'main', manualReviewLabels: ['manual-review', 'do-not-merge'],
    requiredWorkflows: ['ci', 'extended', 'security', 'docs'].map((workflow) => ({
      workflow, gate: workflow + '-gate', file: workflow + '.yml',
    })),
  };
  const assessment = {
    pull: {
      number: 7, state: 'open', draft: false, merged: false, merged_at: null,
      user: clone(BOT), created_at: new Date(START - 600_000).toISOString(),
      updated_at: new Date(START - 600_000).toISOString(), closed_at: null, labels: [],
      head: { sha: HEAD, ref: 'dependabot/npm_and_yarn/routine-123', repo: { full_name: REPO } },
      base: { ref: 'main', sha: BASE, repo: { full_name: REPO } },
    },
    baseSha: BASE, ecosystem: 'npm',
    provenance: { eligible: true, reasons: [], commit: {
      sha: HEAD, parents: [{ sha: BASE }],
      commit: { committer: { date: new Date(START - 600_000).toISOString() } },
    } },
    metadataAssessment: { eligible: true }, semantic: { eligible: true },
    qualification: {
      allSuccess: false, anyFailed: false,
      qualifications: config.requiredWorkflows.map((row) => ({ ...row, state: 'missing', runId: null })),
    },
  };
  const state = {
    time: START, live: clone(assessment), comments: [], events: [], writes: [], reads: [],
    ownerChecks: 0, assesses: 0, beforeAssess: null, beforeRead: null,
    refSha: HEAD, refType: 'commit', failCloseAfterCommit: false,
    failReopenBeforeCommit: false, failReopenAfterCommit: false,
    commentVisible: true, closedInventory: null,
  };
  function tick() { state.time += 1000; return new Date(state.time).toISOString(); }
  const api = {
    repository: REPO,
    async get(path) {
      state.reads.push(['get', path]);
      state.beforeRead?.(path, state);
      if (path === '/pulls/7') return clone(state.live.pull);
      if (path.startsWith('/git/ref/heads/')) return { object: { type: state.refType, sha: state.refSha } };
      throw new Error('unexpected GET: ' + path);
    },
    async paginate(path) {
      state.reads.push(['paginate', path]);
      state.beforeRead?.(path, state);
      if (path === '/issues/7/comments') return clone(state.commentVisible ? state.comments : []);
      if (path === '/issues/7/events') return clone(state.events);
      if (path === '/pulls?state=closed&sort=updated&direction=desc') {
        return clone(state.closedInventory ?? (state.live.pull.state === 'closed' ? [state.live.pull] : []));
      }
      throw new Error('unexpected pagination: ' + path);
    },
  };
  const ownerApi = {
    repository: REPO,
    async post(path, body) {
      assert.equal(path, '/issues/7/comments');
      assert.deepEqual(Object.keys(body), ['body']);
      state.writes.push(['post', path, clone(body)]);
      const at = tick();
      const comment = { id: 100 + state.comments.length, body: body.body,
        user: clone(OWNER), performed_via_github_app: null, created_at: at, updated_at: at };
      state.comments.push(comment);
      return clone(comment);
    },
    async patch(path, body) {
      assert.equal(path, '/pulls/7');
      assert.deepEqual(Object.keys(body), ['state']);
      assert.ok(['open', 'closed'].includes(body.state));
      state.writes.push(['patch', path, clone(body)]);
      if (body.state === 'open' && state.failReopenBeforeCommit) throw new Error('reopen interrupted');
      const at = tick();
      state.live.pull.state = body.state;
      state.live.pull.updated_at = at;
      state.live.pull.closed_at = body.state === 'closed' ? at : null;
      state.events.push({ id: 200 + state.events.length, event: body.state === 'closed' ? 'closed' : 'reopened',
        actor: clone(OWNER), created_at: at });
      if (body.state === 'closed' && state.failCloseAfterCommit) throw new Error('close response interrupted');
      if (body.state === 'open' && state.failReopenAfterCommit) throw new Error('reopen response interrupted');
      return clone(state.live.pull);
    },
  };
  const helpers = {
    async verifyOwnerIdentity(candidate, expected) {
      assert.equal(candidate, ownerApi); assert.equal(expected, config);
      state.ownerChecks += 1;
      if (state.ownerWrong) throw new Error('owner identity mismatch');
    },
    async assessPull(candidate, number, expected, options) {
      assert.equal(candidate, api); assert.equal(number, 7); assert.equal(expected, config);
      assert.deepEqual(options, { includeQualification: true });
      state.assesses += 1;
      state.beforeAssess?.(state.assesses, state);
      return clone(state.live);
    },
  };
  const args = { api, ownerApi, config, helpers, allowMutations: true, now: () => new Date(state.time) };
  return { state, args, assessment, config,
    wake: (override = {}) => reconcileNativeCiWake({ ...args, assessment: clone(state.live), ...override }),
    discover: (override = {}) => reconcileClosedNativeCiWakes({ ...args, ...override }),
  };
}

function addIntent(f, { age = 1000 } = {}) {
  const at = new Date(f.state.time - age).toISOString();
  const source = f.state.live;
  const body = `<!-- dependency-native-ci-wake:v1:7:${source.pull.head.sha}:${source.provenance.commit.parents[0].sha} -->`;
  f.state.comments.push({ id: 100, body, user: clone(OWNER), performed_via_github_app: null,
    created_at: at, updated_at: at });
}
function closeWithEvent(f, { afterIntent = 1000, actor = OWNER } = {}) {
  const at = new Date(Date.parse(f.state.comments[0]?.created_at ?? new Date(f.state.time - 1000).toISOString()) + afterIntent).toISOString();
  f.state.time = Math.max(f.state.time, Date.parse(at));
  f.state.live.pull.state = 'closed';
  f.state.live.pull.closed_at = at;
  f.state.live.pull.updated_at = at;
  f.state.events.push({ id: 200, event: 'closed', actor: clone(actor), created_at: at });
}

function mutations(f) { return f.state.writes.filter(([method]) => method === 'patch').map(([, , body]) => body.state); }

// Live writes advance the clock: receipt and event timestamps are read after each request,
// never compared against a stale snapshot from before network I/O.
test('one exact owner wake writes intent then closes/reopens and preserves source', async () => {
  const f = fixture();
  const result = await f.wake();
  assert.equal(result.state, 'native-owner-wake-requested');
  assert.deepEqual(mutations(f), ['closed', 'open']);
  assert.equal(f.state.live.pull.head.sha, HEAD);
  assert.equal(f.state.refSha, HEAD);
  assert.equal(f.state.ownerChecks, 1);
  assert.equal(f.state.comments.length, 1);
  assert.equal(f.state.live.pull.state, 'open');
});

test('completed wake is idempotent even when no qualification is yet visible', async () => {
  const f = fixture(); await f.wake(); const count = f.state.writes.length;
  assert.equal((await f.wake()).state, 'native-owner-wake-already-completed');
  assert.equal(f.state.writes.length, count);
});

for (const failure of ['failCloseAfterCommit', 'failReopenBeforeCommit']) {
  test('discovers and restores only owned interrupted handoff: ' + failure, async () => {
    const f = fixture(); f.state[failure] = true;
    await assert.rejects(f.wake(), /interrupted/);
    assert.equal(f.state.live.pull.state, 'closed');
    f.state[failure] = false; f.state.time += 300_000;
    const result = await f.discover();
    assert.deepEqual(result.failures, []);
    assert.equal(result.results[0].state, 'native-owner-wake-resumed');
    assert.equal(f.state.live.pull.state, 'open');
    assert.equal(f.state.comments.length, 1);
    assert.equal(mutations(f).filter(x => x === 'closed').length, 1);
  });
}

test('lost reopen response never causes a second close/reopen', async () => {
  const f = fixture(); f.state.failReopenAfterCommit = true;
  await assert.rejects(f.wake(), /interrupted/);
  f.state.failReopenAfterCommit = false;
  const count = f.state.writes.length;
  assert.equal((await f.wake()).state, 'native-owner-wake-already-completed');
  assert.equal(f.state.writes.length, count);
});

test('accepted main advancing during interruption permits only restoring original source', async () => {
  const f = fixture(); addIntent(f); closeWithEvent(f); f.state.time += 300_000;
  f.state.live.baseSha = NEXT;
  f.state.live.provenance = { ...f.state.live.provenance, eligible: false,
    reasons: ['PR is not rebased directly on the current base branch head'] };
  f.state.live.semantic.eligible = false;
  f.state.live.qualification.qualifications.forEach(row => { row.state = 'not-evaluated'; });
  assert.equal((await f.wake()).state, 'native-owner-wake-resumed');
  assert.deepEqual(mutations(f), ['open']);
  assert.equal(f.state.live.provenance.eligible, false);
});

test('a genuinely newer signed head has its own bounded wake without replaying old history', async () => {
  const f = fixture(); await f.wake(); f.state.time += 600_000;
  f.state.live.pull.head.sha = NEXT; f.state.live.provenance.commit.sha = NEXT; f.state.refSha = NEXT;
  f.state.live.provenance.commit.commit.committer.date = new Date(f.state.time).toISOString();
  f.state.time += 180_000;
  assert.equal((await f.wake()).state, 'native-owner-wake-requested');
  assert.equal(f.state.comments.length, 2);
  assert.deepEqual(mutations(f), ['closed', 'open', 'closed', 'open']);
});

for (const [name, change] of [
  ['kill-switch', f => { f.config.automergeEnabled = false; }],
  ['non-bot', f => { f.state.live.pull.user.login = 'human'; }],
  ['foreign-repo', f => { f.state.live.pull.head.repo.full_name = 'other/repo'; }],
  ['wrong-base', f => { f.state.live.pull.base.ref = 'other'; }],
  ['draft', f => { f.state.live.pull.draft = true; }],
  ['merged', f => { f.state.live.pull.merged = true; }],
  ['manual-label', f => { f.state.live.pull.labels = [{ name: 'manual-review' }]; }],
  ['bad-branch', f => { f.state.live.pull.head.ref = 'dependabot/../main'; }],
  ['metadata', f => { f.state.live.metadataAssessment.eligible = false; }],
  ['semantic', f => { f.state.live.semantic.eligible = false; }],
  ['unsigned-proof', f => { f.state.live.provenance.eligible = false; f.state.live.provenance.reasons = ['bad signature']; }],
  ['wrong-parent', f => { f.state.live.provenance.commit.parents[0].sha = NEXT; }],
  ['wrong-source-head', f => { f.state.live.provenance.commit.sha = NEXT; }],
  ['merge-commit', f => { f.state.live.provenance.commit.parents.push({ sha: NEXT }); }],
  ['future-source', f => { f.state.live.provenance.commit.commit.committer.date = new Date(START + 1000).toISOString(); }],
  ['invalid-source-time', f => { f.state.live.provenance.commit.commit.committer.date = 'invalid'; }],
  ['invalid-created-time', f => { f.state.live.pull.created_at = 'invalid'; }],
  ['invalid-number', f => { f.state.live.pull.number = 0; }],
]) {
  test('ineligible subject cannot receive a wake: ' + name, async () => {
    const f = fixture(); change(f); await f.wake();
    assert.deepEqual(f.state.writes, []); assert.equal(f.state.ownerChecks, 0);
  });
}

test('disabled caller mutation does not read owner credentials or mutate', async () => {
  const f = fixture(); await f.wake({ allowMutations: false });
  assert.deepEqual(f.state.reads, []); assert.deepEqual(f.state.writes, []);
});

test('native startup grace does not race normal PR event propagation', async () => {
  const f = fixture(); f.state.live.provenance.commit.commit.committer.date = new Date(START - 30_000).toISOString();
  assert.equal((await f.wake()).state, 'native-startup-grace');
  assert.deepEqual(f.state.writes, []);
});

for (const status of ['pending', 'run-failure', 'run-cancelled', 'success', 'gate-missing', 'run-action_required', 'not-evaluated']) {
  test('existing or unqualified validation is never replaced: ' + status, async () => {
    const f = fixture(); f.state.live.qualification.qualifications[0].state = status;
    await f.wake(); assert.deepEqual(f.state.writes, []);
  });
}
for (const change of ['truncated', 'duplicate', 'wrong-file', 'wrong-gate', 'run-id', 'aggregate-failed', 'aggregate-success']) {
  test('complete exact missing inventory is mandatory: ' + change, async () => {
    const f = fixture(), q = f.state.live.qualification;
    if (change === 'truncated') q.qualifications.pop();
    if (change === 'duplicate') q.qualifications[1] = clone(q.qualifications[0]);
    if (change === 'wrong-file') q.qualifications[0].file = 'other.yml';
    if (change === 'wrong-gate') q.qualifications[0].gate = 'other';
    if (change === 'run-id') q.qualifications[0].runId = 99;
    if (change === 'aggregate-failed') q.anyFailed = true;
    if (change === 'aggregate-success') q.allSuccess = true;
    await f.wake(); assert.deepEqual(f.state.writes, []);
  });
}

test('wrong owner token never posts intent or changes PR state', async () => {
  const f = fixture(); f.state.ownerWrong = true;
  await assert.rejects(f.wake(), /owner identity/); assert.deepEqual(f.state.writes, []);
});
test('owner client must be bound to the same repository', async () => {
  const f = fixture(); f.args.ownerApi.repository = 'other/repo';
  await assert.rejects(f.wake(), /same repository/); assert.deepEqual(f.state.writes, []);
});

for (const change of ['edited', 'duplicate', 'foreign', 'app-authored', 'future', 'old-epoch', 'bad-id']) {
  test('closed handoff rejects invalid owner receipt: ' + change, async () => {
    const f = fixture(); addIntent(f); closeWithEvent(f);
    const c = f.state.comments[0];
    if (change === 'edited') c.updated_at = new Date(START).toISOString();
    if (change === 'duplicate') f.state.comments.push({ ...clone(c), id: 101 });
    if (change === 'foreign') c.user.id += 1;
    if (change === 'app-authored') c.performed_via_github_app = { id: 10 };
    if (change === 'future') c.created_at = c.updated_at = new Date(START + 100_000).toISOString();
    if (change === 'old-epoch') c.created_at = c.updated_at = new Date(START - 700_000).toISOString();
    if (change === 'bad-id') c.id = true;
    await assert.rejects(f.wake(), /Native CI wake:/); assert.deepEqual(f.state.writes, []);
  });
}

for (const change of ['foreign', 'duplicate', 'no-event', 'reopened-only', 'two-closes', 'future', 'bad-id', 'late-close', 'wrong-close-time']) {
  test('interrupted closure requires exact owned history: ' + change, async () => {
    const f = fixture(); addIntent(f); closeWithEvent(f);
    if (change === 'foreign') f.state.events[0].actor.id += 1;
    if (change === 'duplicate') f.state.events.push(clone(f.state.events[0]));
    if (change === 'no-event') f.state.events = [];
    if (change === 'reopened-only') f.state.events[0].event = 'reopened';
    if (change === 'two-closes') f.state.events.push({ ...clone(f.state.events[0]), id: 201 });
    if (change === 'future') f.state.events[0].created_at = new Date(START + 1000).toISOString();
    if (change === 'bad-id') f.state.events[0].id = 0;
    if (change === 'late-close') { f.state.time += 180_000; f.state.live.pull.closed_at = f.state.events[0].created_at = new Date(f.state.time).toISOString(); }
    if (change === 'wrong-close-time') f.state.live.pull.closed_at = new Date(START - 20_000).toISOString();
    await assert.rejects(f.wake(), /Native CI wake:/); assert.deepEqual(f.state.writes, []);
  });
}

test('deliberate closure after a completed owner wake stays closed', async () => {
  const f = fixture(); await f.wake(); f.state.time += 600_000;
  f.state.live.pull.state = 'closed'; f.state.live.pull.updated_at = f.state.live.pull.closed_at = new Date(f.state.time).toISOString();
  f.state.events.push({ id: 202, event: 'closed', actor: clone(OWNER), created_at: f.state.live.pull.closed_at });
  const before = f.state.writes.length;
  const result = await f.discover();
  assert.equal(result.failures.length, 1); assert.equal(f.state.live.pull.state, 'closed');
  assert.equal(f.state.writes.length, before);
});

test('manual close without an intent remains untouched by closed discovery', async () => {
  const f = fixture(); closeWithEvent(f);
  assert.deepEqual(await f.discover(), { results: [], failures: [] });
  assert.deepEqual(f.state.writes, []);
});

test('pending intent visibility never closes the PR or duplicates the receipt', async () => {
  const f = fixture(); f.state.commentVisible = false;
  assert.equal((await f.wake()).state, 'native-wake-intent-visibility-pending');
  assert.deepEqual(mutations(f), []);
  f.state.commentVisible = true;
  assert.equal((await f.wake()).state, 'native-owner-wake-requested');
  assert.equal(f.state.comments.length, 1);
});

test('native runs arriving during fresh proof abort the wake without closing', async () => {
  const f = fixture(); f.state.beforeAssess = (_n, state) => { state.live.qualification.qualifications[0].state = 'pending'; };
  assert.equal((await f.wake()).state, 'native-validation-arrived-no-wake');
  assert.deepEqual(mutations(f), []);
  f.state.beforeAssess = null; f.state.live.qualification.qualifications[0].state = 'missing';
  assert.equal((await f.wake()).state, 'native-wake-aborted');
  assert.equal(f.state.comments.length, 2);
});

for (const change of ['head', 'main', 'label', 'state', 'signature', 'branch-ref', 'branch-type']) {
  test('fresh subject race refuses closure: ' + change, async () => {
    const f = fixture();
    f.state.beforeAssess = (_n, s) => {
      if (change === 'head') s.live.pull.head.sha = NEXT;
      if (change === 'main') s.live.baseSha = NEXT;
      if (change === 'label') s.live.pull.labels = ['do-not-merge'];
      if (change === 'state') s.live.pull.state = 'closed';
      if (change === 'signature') s.live.provenance.eligible = false;
      if (change === 'branch-ref') s.refSha = NEXT;
      if (change === 'branch-type') s.refType = 'tag';
    };
    await assert.rejects(f.wake(), /Native CI wake:/); assert.deepEqual(mutations(f), []);
  });
}

test('changed source after close is never reopened under an obsolete receipt', async () => {
  const f = fixture(); f.state.beforeAssess = (n, s) => { if (n === 2) s.live.pull.head.sha = NEXT; };
  await assert.rejects(f.wake(), /live PR identity/);
  assert.deepEqual(mutations(f), ['closed']);
});

test('an unused expired intent cannot authorize a later arbitrary close', async () => {
  const f = fixture(); addIntent(f, { age: 180_000 });
  await assert.rejects(f.wake(), /unused owner intent expired/);
  assert.deepEqual(f.state.writes, []);
});

for (const inventory of ['comments', 'events', 'closed']) {
  test('malformed inventory is not absence proof: ' + inventory, async () => {
    const f = fixture();
    if (inventory === 'comments') f.state.comments = null;
    if (inventory === 'events') f.state.events = null;
    if (inventory === 'closed') f.state.closedInventory = {};
    await assert.rejects(inventory === 'closed' ? f.discover() : f.wake(), /Native CI wake:/);
    assert.deepEqual(f.state.writes, []);
  });
}

test('closed discovery ignores old, merged and human proposals', async () => {
  const f = fixture(); addIntent(f); closeWithEvent(f);
  const old = clone(f.state.live.pull); old.updated_at = new Date(START - 2 * 86_400_000).toISOString();
  const merged = { ...clone(f.state.live.pull), merged_at: new Date(START).toISOString() };
  const human = { ...clone(f.state.live.pull), user: clone(OWNER) };
  f.state.closedInventory = [old, merged, human];
  assert.deepEqual(await f.discover(), { results: [], failures: [] });
  assert.deepEqual(f.state.writes, []);
});

test('invalid and backwards observation clocks fail closed', async () => {
  const f = fixture(); await assert.rejects(f.wake({ now: () => new Date('invalid') }), /clock/);
  let n = 0;
  await assert.rejects(f.wake({ now: () => new Date(START - (++n * 1000)) }), /clock/);
  assert.deepEqual(f.state.writes, []);
});


test('one completed wake without native runs becomes an explicit incident, not endless green waiting', async () => {
  const f = fixture(); await f.wake(); const count = f.state.writes.length;
  f.state.time += 601_000;
  await assert.rejects(f.wake(), /owner wake was exhausted/);
  assert.equal(f.state.writes.length, count);
});

test('owner intent edited during revalidation cannot authorize any close', async () => {
  const f = fixture();
  f.state.beforeAssess = (_n, state) => {
    state.time += 1000;
    state.comments[0].updated_at = new Date(state.time).toISOString();
  };
  await assert.rejects(f.wake(), /owner intent/);
  assert.deepEqual(mutations(f), []);
});

test('manual close and reopen during assessment cannot be overwritten by another wake', async () => {
  const f = fixture();
  f.state.beforeAssess = (n, state) => {
    if (n !== 1) return;
    for (const event of ['closed', 'reopened']) {
      state.time += 1000;
      state.events.push({ id: 300 + state.events.length, event, actor: clone(OWNER), created_at: new Date(state.time).toISOString() });
    }
  };
  await assert.rejects(f.wake(), /history changed/);
  assert.deepEqual(mutations(f), []);
});

test('edited intent after a committed close cannot authorize reopening', async () => {
  const f = fixture();
  f.state.beforeAssess = (_n, state) => {
    if (state.live.pull.state === 'closed') {
      state.time += 1000;
      state.comments[0].updated_at = new Date(state.time).toISOString();
    }
  };
  await assert.rejects(f.wake(), /owner intent/);
  assert.deepEqual(mutations(f), ['closed']);
});

test('later manual closure during interrupted restoration stays closed', async () => {
  const f = fixture(); addIntent(f); closeWithEvent(f);
  f.state.beforeAssess = (_n, state) => {
    for (const event of ['reopened', 'closed']) {
      state.time += 1000;
      state.events.push({ id: 300 + state.events.length, event, actor: clone(OWNER), created_at: new Date(state.time).toISOString() });
    }
    state.live.pull.closed_at = state.live.pull.updated_at = new Date(state.time).toISOString();
  };
  await assert.rejects(f.wake(), /closure/);
  assert.deepEqual(mutations(f), []);
});
