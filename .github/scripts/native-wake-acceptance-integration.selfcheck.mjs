import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gitBlob } from './native-wake-acceptance.mjs';

const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const controlled = ['.github/native-wake-acceptance.json',
  '.github/scripts/native-wake-acceptance.mjs', '.github/scripts/native-wake-acceptance.selfcheck.mjs',
  '.github/scripts/native-wake-acceptance-integration.selfcheck.mjs', '.github/workflows/native-wake-acceptance.yml'];

test('temporary acceptance does not alter the production wake executable or production base', () => {
  const config = JSON.parse(read('.github/native-wake-acceptance.json'));
  const policy = JSON.parse(read('.github/dependency-governance.json'));
  assert.equal(policy.baseBranch, 'main');
  assert.notEqual(config.baseBranch, 'main');
  assert.equal(gitBlob(read('.github/scripts/dependency-native-ci-wake.mjs')), config.moduleBlob);
  assert.equal(config.moduleBlob, '237eb2d2454e62c405d229adda332a559e04c80c');
  const source = read('.github/scripts/dependency-governance.mjs');
  assert.ok(source.includes('export async function assessPull('));
  assert.ok(source.includes('export async function maybeMerge('));
});

test('all temporary authority is protected, watched and tested without PR secrets', () => {
  const policy = JSON.parse(read('.github/dependency-governance.json'));
  const governor = read('.github/workflows/dependency-governance.yml');
  for (const file of controlled) {
    assert.ok(policy.manualReviewPaths.includes(file));
    assert.ok(governor.includes("      - '" + file + "'"));
  }
  const workflow = read('.github/workflows/native-wake-acceptance.yml');
  assert.ok(!workflow.includes('pull_request_target:'));
  assert.ok(!workflow.includes('workflow_run:'));
  const tests = workflow.split('\n  self-test:\n')[1].split('\n  live:\n')[0];
  assert.ok(!tests.includes('secrets.') && !tests.includes(': write'));
  assert.ok(tests.includes('native-wake-acceptance.selfcheck.mjs'));
  assert.ok(tests.includes('native-wake-acceptance-integration.selfcheck.mjs'));
  const live = workflow.split('\n  live:\n')[1];
  assert.ok(live.includes("github.event_name != 'pull_request'"));
  assert.ok(live.includes("github.ref == 'refs/heads/main'"));
  assert.ok(live.includes('          ref: main\n'));
  assert.ok(live.includes('          persist-credentials: false'));
  assert.ok(live.indexOf('test "$(git rev-parse HEAD)" = "$TRUSTED_SHA"') < live.indexOf('secrets.DEPENDABOT_OWNER_TOKEN'));
  assert.ok(!live.includes('actions/upload-artifact'));
  const source = read('.github/scripts/native-wake-acceptance.mjs');
  assert.ok(source.includes("import acceptanceConfig from '../native-wake-acceptance.json' with { type: 'json' }"));
  assert.ok(source.includes('NATIVE_WAKE_ACCEPTANCE_EVIDENCE='));
  assert.ok(!source.includes('writeFileSync') && !source.includes('mkdirSync'));
  assert.ok(!source.includes("JSON.parse(readFileSync"));
});

test('only one separately scoped npm target is added and production schedules remain', () => {
  const config = JSON.parse(read('.github/native-wake-acceptance.json'));
  const source = read('.github/dependabot.yml');
  assert.equal(source.split('    target-branch:').length - 1, 1);
  assert.ok(source.includes('    target-branch: "' + config.baseBranch + '"'));
  assert.ok(source.includes('      - dependency-name: "cypress"'));
  assert.ok(source.includes('native-wake-acceptance:'));
  assert.ok(source.includes('      cronjob: "0 9 * * *"'));
  assert.ok(source.includes('        - "github/codeql-action/*"'));
});
