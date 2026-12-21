/** Temporary live native-Dependabot acceptance harness. Never targets production main. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import acceptanceConfig from '../native-wake-acceptance.json' with { type: 'json' };
import governanceConfig from '../dependency-governance.json' with { type: 'json' };
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SHA = /^[0-9a-f]{40}$/u;
const MODULE_PATH = '.github/scripts/dependency-native-ci-wake.mjs';
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export function gitBlob(content) {
  const data = Buffer.from(content);
  return createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
}

export function validateFixture(config, governance, now = new Date()) {
  assert.equal(config.schemaVersion, 1);
  assert.equal(config.repository, 'portyu9/qa-automation-ui-cypress');
  assert.match(config.baseBranch, /^verification\/native-ci-wake-[0-9]{8}$/u);
  assert.notEqual(config.baseBranch, governance.baseBranch);
  assert.equal(governance.baseBranch, 'main');
  assert.match(config.fixtureSha, SHA);
  assert.match(config.productionSourceSha, SHA);
  assert.match(config.moduleBlob, SHA);
  assert.equal(config.sourceBranchPrefix, 'dependabot/npm_and_yarn/');
  assert.equal(config.dependency, 'cypress');
  assert.match(config.fromVersion, /^\d+\.\d+\.\d+$/u);
  assert.match(config.toVersion, /^\d+\.\d+\.\d+$/u);
  assert.notEqual(config.fromVersion, config.toVersion);
  const deadline = Date.parse(config.expiresAt);
  assert.ok(Number.isFinite(deadline) && deadline > now.getTime(), 'acceptance fixture is expired');
  assert.ok(deadline - now.getTime() <= 86_400_000, 'fixture lease exceeds one day');
  assert.equal(governance.botLogin, 'dependabot[bot]');
  assert.equal(governance.botUserId, 49699333);
  assert.equal(governance.ownerApprovalRequired, true);
  assert.equal(governance.automergeEnabled, true);
  assert.deepEqual(governance.requiredWorkflows.map(x => x.file).sort(),
    ['ci.yml', 'docs.yml', 'extended.yml', 'security.yml']);
  assert.equal(config.mergeActorLogin, 'github-actions[bot]');
  assert.ok(Number.isSafeInteger(config.mergeActorId) && config.mergeActorId > 0);
  return { ...structuredClone(governance), baseBranch: config.baseBranch };
}

export function bindPull(pull, config, policy) {
  assert.ok(Number.isSafeInteger(pull?.number) && pull.number > 0);
  assert.equal(pull.user?.login, policy.botLogin);
  assert.equal(pull.user?.id, policy.botUserId);
  assert.equal(pull.head?.repo?.full_name, config.repository);
  assert.equal(pull.base?.repo?.full_name, config.repository);
  assert.equal(pull.base?.ref, config.baseBranch);
  assert.notEqual(pull.base.ref, 'main');
  assert.ok(pull.head?.ref?.startsWith(config.sourceBranchPrefix));
  assert.match(pull.head.sha, SHA);
  assert.equal(pull.draft, false);
  return { number: pull.number, head: pull.head.sha, ref: pull.head.ref };
}

export function assertAssessment(assessment, config, policy) {
  bindPull(assessment.pull, config, policy);
  assert.equal(assessment.baseSha, config.fixtureSha);
  assert.equal(assessment.provenance.eligible, true);
  assert.deepEqual(assessment.provenance.reasons, []);
  assert.equal(assessment.metadataAssessment.eligible, true);
  assert.equal(assessment.semantic.eligible, true);
  assert.equal(assessment.ecosystem, 'npm');
  assert.deepEqual(assessment.files.map(x => x.filename).sort(), ['package-lock.json', 'package.json']);
  const changes = assessment.metadataAssessment.metadata;
  assert.equal(changes.length, 1);
  assert.equal(changes[0].name, config.dependency);
  assert.equal(changes[0].version, config.toVersion);
  assert.equal(assessment.provenance.commit.parents[0].sha, config.fixtureSha);
  assert.equal(assessment.provenance.commit.sha, assessment.pull.head.sha);
}

export function verifyWakeHistory(pull, comments, events, config, policy) {
  const subject = bindPull(pull, config, policy);
  const marker = `<!-- dependency-native-ci-wake:v1:${subject.number}:${subject.head}:${config.fixtureSha} -->`;
  const owned = user => user?.login === policy.ownerApprovalLogin && user?.id === policy.ownerApprovalUserId;
  const receipts = comments.filter(x => owned(x.user) && x.performed_via_github_app == null
    && String(x.body || '').split('\n').includes(marker));
  assert.equal(receipts.length, 1, 'exactly one real owner intent is required');
  const intent = receipts[0];
  assert.ok(Number.isSafeInteger(intent.id) && intent.id > 0);
  assert.equal(intent.created_at, intent.updated_at);
  const issued = Date.parse(intent.created_at);
  assert.ok(Number.isFinite(issued));
  const transitions = events.filter(x => ['closed', 'reopened'].includes(x.event)
    && Date.parse(x.created_at) >= issued).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
  assert.ok(transitions.length >= 2 && transitions.length <= 3);
  assert.equal(transitions[0].event, 'closed');
  assert.equal(transitions[1].event, 'reopened');
  assert.ok(owned(transitions[0].actor) && owned(transitions[1].actor));
  assert.ok(transitions.slice(0, 2).every(x => Number.isSafeInteger(x.id) && x.id > 0));
  assert.notEqual(transitions[0].id, transitions[1].id);
  assert.ok(Date.parse(transitions[0].created_at) - issued <= 120_000);
  assert.ok(Date.parse(transitions[1].created_at) >= Date.parse(transitions[0].created_at));
  if (transitions.length === 3) {
    assert.equal(pull.merged, true);
    assert.equal(transitions[2].event, 'closed');
    assert.equal(transitions[2].actor?.login, config.mergeActorLogin);
    assert.equal(transitions[2].actor?.id, config.mergeActorId);
  }
  return { intentId: intent.id, closedEventId: transitions[0].id, reopenedEventId: transitions[1].id,
    intentAt: intent.created_at, closedAt: transitions[0].created_at, reopenedAt: transitions[1].created_at };
}

export function verifyCanaryMerge(pull, commit, config, subject) {
  assert.equal(pull.state, 'closed');
  assert.equal(pull.merged, true);
  assert.equal(pull.head.sha, subject.head);
  assert.equal(pull.base.ref, config.baseBranch);
  assert.equal(pull.merged_by?.login, config.mergeActorLogin);
  assert.equal(pull.merged_by?.id, config.mergeActorId);
  assert.match(pull.merge_commit_sha, SHA);
  assert.equal(commit.sha, pull.merge_commit_sha);
  assert.deepEqual(commit.parents.map(x => x.sha), [config.fixtureSha, subject.head]);
}

export function guardClient(client, scope, target, policy, trusted) {
  const original = client.request.bind(client);
  client.request = async (method, url, body) => {
    if (method === 'GET') {
      assert.ok(url === 'https://api.github.com/user' || url.startsWith(client.root + '/'));
      return original(method, url, body);
    }
    await trusted();
    const { config, subject } = target;
    assert.ok(subject, 'a unique real native subject must be bound before a mutation');
    const live = await target.reader.get(`/pulls/${subject.number}`);
    assert.deepEqual(bindPull(live, config, policy), subject);
    const base = await target.reader.get('/git/ref/heads/' + encodeURIComponent(config.baseBranch));
    assert.ok(base.object.sha === config.fixtureSha || (live.merged === true && base.object.sha === live.merge_commit_sha));
    const endpoint = url.slice(client.root.length);
    assert.ok(url.startsWith(client.root + '/'));
    if (scope === 'owner') {
      if (method === 'PATCH' && endpoint === `/pulls/${subject.number}`) {
        assert.deepEqual(Object.keys(body), ['state']);
        assert.ok(['open', 'closed'].includes(body.state));
        assert.equal(live.merged, false);
      } else if (method === 'POST' && endpoint === `/issues/${subject.number}/comments`) {
        assert.deepEqual(Object.keys(body), ['body']);
        assert.ok(typeof body.body === 'string' && body.body.includes(subject.head));
      } else if (method === 'POST' && endpoint === `/pulls/${subject.number}/reviews`) {
        assert.equal(body.event, 'APPROVE');
        assert.equal(body.commit_id, subject.head);
      } else {
        throw new Error('owner mutation is outside the isolated wake/review contract');
      }
    } else if (scope === 'worker' && method === 'PUT' && endpoint === `/pulls/${subject.number}/merge`) {
      assert.equal(live.merged, false);
      assert.equal(base.object.sha, config.fixtureSha);
      assert.equal(body.sha, subject.head);
      assert.equal(body.merge_method, policy.mergeMethod);
    } else if (scope === 'worker' && method === 'POST') {
      assert.equal(live.merged, true);
      assert.ok(policy.requiredWorkflows.some(x => endpoint === `/actions/workflows/${encodeURIComponent(x.file)}/dispatches`));
      assert.deepEqual(body, { ref: config.baseBranch });
    } else {
      throw new Error('worker mutation is outside the isolated merge/qualification contract');
    }
    return original(method, url, body);
  };
  return client;
}

async function verifyResultingBranch(api, pull, config, policy, subject) {
  const commit = await api.get(`/git/commits/${pull.merge_commit_sha}`);
  verifyCanaryMerge(pull, commit, config, subject);
  const source = await api.get(`/git/commits/${subject.head}`);
  assert.equal(commit.tree.sha, source.tree.sha, 'canary merge changed unreviewed content');
  const ref = await api.get('/git/ref/heads/' + encodeURIComponent(config.baseBranch));
  assert.equal(ref.object.sha, pull.merge_commit_sha);
  const evidence = [];
  for (const item of policy.requiredWorkflows) {
    const runs = await api.paginate(`/actions/workflows/${encodeURIComponent(item.file)}/runs?head_sha=${pull.merge_commit_sha}`, 'workflow_runs');
    const matches = runs.filter(x => x.head_sha === pull.merge_commit_sha && x.head_branch === config.baseBranch
      && x.path === `.github/workflows/${item.file}` && x.event === 'workflow_dispatch');
    if (!matches.length || matches.some(x => x.status !== 'completed')) return null;
    matches.sort((a, b) => b.id - a.id);
    const run = matches[0];
    assert.equal(run.conclusion, 'success', `post-merge canary workflow ${item.file} failed`);
    assert.equal(run.head_repository?.full_name, config.repository);
    const jobs = await api.paginate(`/actions/runs/${run.id}/jobs`, 'jobs');
    const gates = jobs.filter(x => x.name === item.gate);
    assert.equal(gates.length, 1);
    assert.equal(gates[0].conclusion, 'success');
    evidence.push({ workflow: item.workflow, runId: run.id, gateJobId: gates[0].id, headSha: run.head_sha });
  }
  return evidence;
}

export async function runAcceptance({ api, ownerApi, reader, helpers, config, governance, sourceSha, now = () => new Date(), pause = sleep, attempts = 90 }) {
  const policy = validateFixture(config, governance, now());
  assert.ok(Number.isSafeInteger(attempts) && attempts > 0 && attempts <= 90);
  const target = { config, reader, subject: null };
  const trusted = async () => {
    validateFixture(config, governance, now());
    const main = await reader.get('/git/ref/heads/main');
    assert.equal(main.object.sha, sourceSha, 'trusted main changed; no further mutation is allowed');
  };
  await trusted();
  guardClient(api, 'worker', target, policy, trusted);
  guardClient(ownerApi, 'owner', target, policy, trusted);
  const fixture = await reader.get(`/git/commits/${config.fixtureSha}`);
  assert.equal(fixture.sha, config.fixtureSha);
  assert.deepEqual(fixture.parents.map(x => x.sha), [config.productionSourceSha]);
  let wakeResult = null;
  let candidateQualification = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    await trusted();
    const pulls = await reader.paginate(`/pulls?state=all&base=${encodeURIComponent(config.baseBranch)}&sort=created&direction=desc`);
    const candidates = pulls.filter(x => x.user?.login === policy.botLogin && x.user?.id === policy.botUserId
      && x.head?.ref?.startsWith(config.sourceBranchPrefix));
    assert.ok(candidates.length <= 1, 'ambiguous native acceptance subjects');
    if (candidates.length) {
      const pull = await reader.get(`/pulls/${candidates[0].number}`);
      const subject = bindPull(pull, config, policy);
      if (target.subject) assert.deepEqual(subject, target.subject, 'native subject changed during the canary');
      target.subject = subject;
      if (pull.merged === true) {
        const postMerge = await verifyResultingBranch(reader, pull, config, policy, subject);
        if (postMerge) {
          const comments = await reader.paginate(`/issues/${pull.number}/comments`);
          const events = await reader.paginate(`/issues/${pull.number}/events`);
          const wake = verifyWakeHistory(pull, comments, events, config, policy);
          const reviews = await reader.paginate(`/pulls/${pull.number}/reviews`);
          const approvals = reviews.filter(x => x.state === 'APPROVED' && x.commit_id === subject.head
            && x.user?.login === policy.ownerApprovalLogin && x.user?.id === policy.ownerApprovalUserId);
          assert.ok(approvals.length > 0, 'real exact-head owner review is absent');
          return { schemaVersion: 1, kind: 'isolated-native-ci-wake-live-acceptance', repository: config.repository,
            productionMainSha: sourceSha, unchangedWakeModuleBlob: config.moduleBlob,
            isolatedBaseBranch: config.baseBranch, fixtureSha: config.fixtureSha, nativePull: subject,
            wakeResult, ownerWake: wake, ownerReviewIds: approvals.map(x => x.id), candidateQualification,
            canaryMergeSha: pull.merge_commit_sha, postMerge,
            claim: 'The unchanged production wake executed against a real signed Dependabot subject on an isolated branch; no production missing-CI incident or production dependency downgrade is claimed.' };
        }
      } else {
        const assessment = await helpers.assessPull(api, pull.number, policy, { includeQualification: true });
        assertAssessment(assessment, config, policy);
        assert.equal(assessment.qualification.anyFailed, false, 'real candidate qualification failed');
        const wake = await helpers.reconcileNativeCiWake({ api, ownerApi, assessment, config: policy,
          helpers: { assessPull: helpers.assessPull, verifyOwnerIdentity: helpers.verifyOwnerIdentity },
          allowMutations: true, now });
        console.log(JSON.stringify({ attempt, nativePr: pull.number, head: subject.head, wakeState: wake.state,
          qualification: assessment.qualification.qualifications.map(x => ({ workflow: x.workflow, state: x.state, runId: x.runId })) }));
        if (['native-owner-wake-requested', 'native-owner-wake-resumed'].includes(wake.state)) wakeResult = wake;
        if (assessment.qualification.allSuccess) {
          const comments = await reader.paginate(`/issues/${pull.number}/comments`);
          const events = await reader.paginate(`/issues/${pull.number}/events`);
          verifyWakeHistory(pull, comments, events, config, policy);
          candidateQualification = assessment.qualification.qualifications.map(row => ({
            workflow: row.workflow, file: row.file, gate: row.gate, runId: row.runId, state: row.state,
          }));
          const result = await helpers.maybeMerge(api, ownerApi, assessment, policy, true);
          if (result.merged) {
            assert.equal(result.dispatches.length, policy.requiredWorkflows.length);
            assert.ok(result.dispatches.every(x => x.state === 'requested'), 'a post-merge canary dispatch failed');
          }
        }
      }
    } else {
      console.log(JSON.stringify({ attempt, state: 'awaiting-real-native-canary-pr' }));
    }
    if (attempt < attempts) await pause(10_000);
  }
  throw new Error('Bounded live acceptance did not complete; no success evidence is emitted');
}

async function main() {
  assert.equal(process.env.GITHUB_REPOSITORY, 'portyu9/qa-automation-ui-cypress');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.ok(['push', 'workflow_run', 'workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME));
  assert.match(process.env.GITHUB_SHA || '', SHA);
  // Reviewed static modules, not arbitrary local file data, define API subjects.
  const config = structuredClone(acceptanceConfig);
  const governance = structuredClone(governanceConfig);
  assert.equal(gitBlob(readFileSync(MODULE_PATH)), config.moduleBlob, 'production wake bytes must remain unchanged');
  const helpers = await import('./dependency-governance.mjs');
  const wake = await import('./dependency-native-ci-wake.mjs');
  const make = token => new helpers.GitHubApi({ token, repository: config.repository, maxPaginationPages: governance.maxPaginationPages });
  const evidence = await runAcceptance({ api: make(process.env.GITHUB_TOKEN), reader: make(process.env.GITHUB_TOKEN),
    ownerApi: make(process.env.DEPENDABOT_OWNER_TOKEN), helpers: { ...helpers, ...wake }, config, governance,
    sourceSha: process.env.GITHUB_SHA });
  // Publish a bounded structured receipt to this immutable Actions job log only.
  // Network responses never become repository/local files or executable input.
  console.log('NATIVE_WAKE_ACCEPTANCE_EVIDENCE=' + JSON.stringify(evidence));
}

const invoked = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (import.meta.url === invoked) main().catch(error => { console.error(error.message); process.exitCode = 1; });
