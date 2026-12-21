import assert from 'node:assert/strict';
import test from 'node:test';
import { gitBlob, validateFixture, bindPull, assertAssessment, verifyWakeHistory, verifyCanaryMerge, guardClient } from './native-wake-acceptance.mjs';

const BASE = 'a'.repeat(40), HEAD = 'b'.repeat(40), MAIN = 'c'.repeat(40), MERGE = 'd'.repeat(40);
const AT = new Date('2026-12-21T14:00:00Z');
const owner = { login: 'portyu9', id: 35150859 };
const config = { schemaVersion: 1, repository: 'portyu9/qa-automation-ui-cypress',
  baseBranch: 'verification/native-ci-wake-20261221', fixtureSha: BASE, productionSourceSha: MAIN,
  moduleBlob: 'e'.repeat(40), sourceBranchPrefix: 'dependabot/npm_and_yarn/',
  dependency: 'cypress', fromVersion: '16.5.1', toVersion: '16.6.0',
  expiresAt: '2026-12-21T20:00:00Z', mergeActorLogin: 'github-actions[bot]', mergeActorId: 41898282 };
const governance = { baseBranch: 'main', botLogin: 'dependabot[bot]', botUserId: 49699333,
  ownerApprovalRequired: true, automergeEnabled: true, ownerApprovalLogin: owner.login,
  ownerApprovalUserId: owner.id, mergeMethod: 'merge',
  requiredWorkflows: ['ci', 'extended', 'security', 'docs'].map(x => ({ workflow: x, file: x + '.yml', gate: x + '-gate' })) };
const pull = { number: 7, state: 'open', merged: false, draft: false,
  user: { login: governance.botLogin, id: governance.botUserId },
  head: { sha: HEAD, ref: 'dependabot/npm_and_yarn/native-wake-acceptance-1234', repo: { full_name: config.repository } },
  base: { ref: config.baseBranch, sha: BASE, repo: { full_name: config.repository } } };
const clone = x => structuredClone(x);
const policy = validateFixture(config, governance, AT);
const marker = `<!-- dependency-native-ci-wake:v1:7:${HEAD}:${BASE} -->`;
const intent = { id: 10, user: owner, performed_via_github_app: null, body: marker,
  created_at: '2026-12-21T13:40:00Z', updated_at: '2026-12-21T13:40:00Z' };
const events = [{ id: 20, event: 'closed', actor: owner, created_at: '2026-12-21T13:40:01Z' },
  { id: 21, event: 'reopened', actor: owner, created_at: '2026-12-21T13:40:02Z' }];

function assessment() {
  return { pull: clone(pull), baseSha: BASE, ecosystem: 'npm',
    provenance: { eligible: true, reasons: [], commit: { sha: HEAD, parents: [{ sha: BASE }] } },
    metadataAssessment: { eligible: true, metadata: [{ name: 'cypress', version: '16.6.0' }] },
    semantic: { eligible: true }, files: [{ filename: 'package.json' }, { filename: 'package-lock.json' }] };
}

test('fixture is temporary, isolated, canonical and retains every production qualification', () => {
  assert.equal(policy.baseBranch, config.baseBranch);
  assert.equal(governance.baseBranch, 'main');
  assert.equal(gitBlob('test\n'), '9daeafb9864cf43055ae93beb0afd6c7d144bfa4');
  for (const [key, value] of [['repository', 'portyu9/trading'], ['baseBranch', 'main'], ['fixtureSha', 'main'],
    ['sourceBranchPrefix', 'human/'], ['expiresAt', '2026-12-21T13:59:59Z'], ['expiresAt', '2026-12-23T00:00:00Z'],
    ['mergeActorLogin', 'portyu9'], ['toVersion', '16.5.1']]) {
    assert.throws(() => validateFixture({ ...config, [key]: value }, governance, AT));
  }
  for (const [key, value] of [['botLogin', 'github-actions[bot]'], ['botUserId', 1],
    ['ownerApprovalRequired', false], ['automergeEnabled', false], ['requiredWorkflows', []]]) {
    assert.throws(() => validateFixture(config, { ...governance, [key]: value }, AT));
  }
});

test('real native identity and exact signed dependency-only assessment are mandatory', () => {
  assert.deepEqual(bindPull(pull, config, policy), { number: 7, head: HEAD, ref: pull.head.ref });
  assertAssessment(assessment(), config, policy);
  for (const mutate of [p => { p.user.id = 1; }, p => { p.user.login = 'owner'; },
    p => { p.base.ref = 'main'; }, p => { p.head.repo.full_name = 'fork/repo'; },
    p => { p.head.ref = 'human/fixture'; }, p => { p.head.sha = 'main'; }, p => { p.draft = true; }]) {
    const bad = clone(pull); mutate(bad); assert.throws(() => bindPull(bad, config, policy));
  }
  for (const mutate of [a => { a.baseSha = MAIN; }, a => { a.provenance.eligible = false; },
    a => { a.provenance.reasons.push('unsigned'); }, a => { a.semantic.eligible = false; },
    a => { a.metadataAssessment.metadata[0].version = '99.0.0'; },
    a => { a.metadataAssessment.metadata[0].name = 'other'; },
    a => { a.files.push({ filename: '.github/workflows/security.yml' }); },
    a => { a.provenance.commit.parents[0].sha = MAIN; }]) {
    const bad = assessment(); mutate(bad); assert.throws(() => assertAssessment(bad, config, policy));
  }
});

test('positive live intent/close/reopen evidence cannot be replaced with ordinary CI', () => {
  const proof = verifyWakeHistory(pull, [intent], events, config, policy);
  assert.equal(proof.intentId, 10); assert.equal(proof.closedEventId, 20); assert.equal(proof.reopenedEventId, 21);
  for (const comments of [[], [intent, { ...intent, id: 11 }], [{ ...intent, updated_at: '2026-12-21T13:40:05Z' }],
    [{ ...intent, user: { ...owner, id: 1 } }], [{ ...intent, performed_via_github_app: { id: 1 } }],
    [{ ...intent, body: marker.replace(HEAD, MAIN) }]]) {
    assert.throws(() => verifyWakeHistory(pull, comments, events, config, policy));
  }
  for (const bad of [[], events.slice(0, 1), [events[1], { ...events[1], id: 22 }],
    [{ ...events[0], actor: { ...owner, id: 1 } }, events[1]],
    [{ ...events[0], created_at: '2026-12-21T13:45:00Z' }, { ...events[1], created_at: '2026-12-21T13:45:01Z' }]]) {
    assert.throws(() => verifyWakeHistory(pull, [intent], bad, config, policy));
  }
});

test('only exact GitHub-bot merge into the isolated target qualifies', () => {
  const merged = { ...clone(pull), merged: true, state: 'closed', merge_commit_sha: MERGE,
    merged_by: { login: config.mergeActorLogin, id: config.mergeActorId } };
  const commit = { sha: MERGE, parents: [{ sha: BASE }, { sha: HEAD }] };
  const subject = bindPull(pull, config, policy);
  verifyCanaryMerge(merged, commit, config, subject);
  for (const bad of [{ ...merged, merged: false }, { ...merged, head: { ...merged.head, sha: MAIN } },
    { ...merged, base: { ...merged.base, ref: 'main' } }, { ...merged, merged_by: owner }]) {
    assert.throws(() => verifyCanaryMerge(bad, commit, config, subject));
  }
  assert.throws(() => verifyCanaryMerge(merged, { ...commit, parents: [{ sha: MAIN }, { sha: HEAD }] }, config, subject));
  assert.throws(() => verifyCanaryMerge(merged, { ...commit, parents: [{ sha: BASE }] }, config, subject));
});

test('live client boundary allows only scoped wake/review/merge/dispatch writes', async () => {
  let live = clone(pull), base = BASE, writes = [], proofs = 0;
  const reader = { async get(p) {
    if (p === '/pulls/7') return clone(live);
    if (p.startsWith('/git/ref/heads/')) return { object: { sha: base } };
    throw Error('unexpected read');
  } };
  const target = { config, reader, subject: bindPull(pull, config, policy) };
  const make = scope => guardClient({ root: 'https://api.github.com/repos/' + config.repository,
    async request(method, url, body) { writes.push({ method, url, body }); return {}; } }, scope, target, policy, async () => { proofs += 1; });
  const ownerClient = make('owner'), worker = make('worker'), root = ownerClient.root;
  await ownerClient.request('PATCH', root + '/pulls/7', { state: 'closed' });
  await ownerClient.request('POST', root + '/issues/7/comments', { body: marker });
  await ownerClient.request('POST', root + '/pulls/7/reviews', { event: 'APPROVE', commit_id: HEAD });
  await worker.request('PUT', root + '/pulls/7/merge', { sha: HEAD, merge_method: 'merge' });
  const accepted = writes.length;
  for (const [client, method, endpoint, body] of [
    [ownerClient, 'PUT', '/pulls/7/merge', { sha: HEAD }],
    [ownerClient, 'PATCH', '/git/refs/heads/main', { sha: HEAD }],
    [ownerClient, 'POST', '/issues/8/comments', { body: marker }],
    [worker, 'POST', '/pulls/7/reviews', { event: 'APPROVE', commit_id: HEAD }],
    [worker, 'PUT', '/pulls/7/merge', { sha: MAIN, merge_method: 'merge' }],
    [worker, 'POST', '/actions/workflows/ci.yml/dispatches', { ref: 'main' }],
  ]) await assert.rejects(client.request(method, root + endpoint, body));
  assert.equal(writes.length, accepted);
  live.base.ref = 'main';
  await assert.rejects(worker.request('PUT', root + '/pulls/7/merge', { sha: HEAD, merge_method: 'merge' }));
  live = { ...clone(pull), merged: true, state: 'closed', merge_commit_sha: MERGE }; base = MERGE;
  await worker.request('POST', root + '/actions/workflows/ci.yml/dispatches', { ref: config.baseBranch });
  await assert.rejects(worker.request('POST', root + '/actions/workflows/ci.yml/dispatches', { ref: 'main' }));
  assert.ok(proofs >= writes.length);
});
