import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const modulePath = '.github/scripts/dependency-native-ci-wake.mjs';
const testPath = '.github/scripts/dependency-native-ci-wake.selfcheck.mjs';
const integrationPath = '.github/scripts/dependency-native-ci-wake-integration.selfcheck.mjs';

test('both native wake entrypoints are wired to trusted fresh assessment and owner identity', () => {
  const source = read('.github/scripts/dependency-governance.mjs');
  assert.ok(source.includes(
    "import { reconcileNativeCiWake, reconcileClosedNativeCiWakes } from './dependency-native-ci-wake.mjs';",
  ));
  assert.ok(source.includes('const nativeWake = await reconcileNativeCiWake({'));
  assert.ok(source.includes('const nativeWakeRecovery = await reconcileClosedNativeCiWakes({'));
  assert.equal(source.split('helpers: { assessPull, verifyOwnerIdentity },').length - 1, 2);
  assert.ok(source.indexOf('const nativeWake = await reconcileNativeCiWake({')
    < source.indexOf('const mergeAttempt = await maybeMerge'));
  assert.ok(source.indexOf('const nativeWakeRecovery = await reconcileClosedNativeCiWakes({')
    < source.indexOf('const listDependabotPulls = async () =>'));
  assert.ok(source.includes('|| nativeWakeRecovery.failures.length)'));
  assert.ok(source.includes('Wake delivery is not qualification, review or merge authority.'));
});

test('wake implementation and tests remain protected and exercised by read-only candidate governance', () => {
  const workflow = read('.github/workflows/dependency-governance.yml');
  const config = JSON.parse(read('.github/dependency-governance.json'));
  for (const path of [modulePath, testPath, integrationPath]) {
    assert.ok(workflow.includes("      - '" + path + "'"));
    assert.ok(config.manualReviewPaths.includes(path));
  }
  const selfTest = workflow.split('\n  self-test:\n')[1].split('\n  govern:\n')[0];
  assert.ok(selfTest.includes(testPath));
  assert.ok(selfTest.includes(integrationPath));
  assert.ok(selfTest.includes('      contents: read'));
  assert.ok(!selfTest.includes('secrets.'));
  assert.ok(!selfTest.includes(': write'));
});

test('native wake surface contains no branch, status, approval or merge mutation', () => {
  const source = read(modulePath);
  assert.ok(source.includes('await helpers.verifyOwnerIdentity(ownerApi, config)'));
  assert.ok(source.includes('await helpers.assessPull('));
  assert.ok(source.includes('allMissing(fresh, config)'));
  assert.ok(!source.includes('api.put('));
  assert.ok(!source.includes('ownerApi.put('));
  assert.ok(!source.includes('api.patch('));
  assert.ok(!source.includes('api.post('));
  for (const authority of ['/merge', '/reviews', '/statuses', '/dispatches']) {
    assert.ok(!source.includes(authority));
  }
  assert.ok(source.includes('POST_WAKE_GRACE_MS = 600_000'));
  assert.ok(source.includes('DISCOVERY_WINDOW_MS = 86_400_000'));
  assert.ok(source.includes('platform intervention is required'));
});
