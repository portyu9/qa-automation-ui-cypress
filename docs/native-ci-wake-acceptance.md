# Native CI wake: completed isolated live acceptance

Issue: [#96](https://github.com/portyu9/qa-automation-ui-cypress/issues/96).
Observed: 2026-12-21 UTC.
Result: the unchanged production close/reopen fallback completed a real signed native update cycle on an explicitly isolated target.

## Exact scope

This was not a mock, native rebase, assistant-issued close/reopen, or claim that an uncontrolled production-main missing-CI incident recurred. Production main retained Cypress 16.6.0 and its ordinary CI triggers throughout.

A separate never-to-main fixture branch restored the previously accepted 16.5.1 manifest/lock and restricted only its four complete qualification workflows to reopened events. Native Dependabot generated the real signed update to already accepted 16.6.0. The production governor correctly refused that non-main base; the separately reviewed trusted-main harness exercised the unchanged production wake and existing provenance, qualification, owner-review and merge helpers.

The temporary target, configuration, privileged workflow and harness are now removed. The four production discovery/governance source files are restored byte-for-byte to their accepted pre-exercise versions. The original wake implementation and all existing regressions remain unchanged. No long-lived test mutation authority or weakened production gate remains.

## Immutable evidence

- Trusted harness source: `4feb0fc4006ea144c78f045de0fdf361c6f71144`, accepted through [#99](https://github.com/portyu9/qa-automation-ui-cypress/pull/99).
- Unchanged production wake blob: `237eb2d2454e62c405d229adda332a559e04c80c`.
- Original isolated fixture: `8e707b7bf0adfa5b3696062e43fd8b35f7a93726`; fixture carrier [#98](https://github.com/portyu9/qa-automation-ui-cypress/pull/98) is closed unmerged.
- Genuine signed native [#100](https://github.com/portyu9/qa-automation-ui-cypress/pull/100): `a7f44fa2f16d1abf05bd7a064c22b0af9466f499`, parented directly on the fixture. GitHub verifies Dependabot author 49699333 and web-flow commit signature. Only package.json and package-lock.json changed.
- Initial exact-head qualification inventory: empty.
- Owner intent [7916001819](https://github.com/portyu9/qa-automation-ui-cypress/pull/100#issuecomment-7916001819): created and last updated at 14:47:20 UTC, bound to exact PR/head/parent.
- Real owner close event: `40131203459` at 14:47:24 UTC.
- Real owner reopen event: `40131211161` at 14:47:27 UTC.
- Both transitions were performed by configured owner portyu9 / 35150859 through the unchanged module, not by this assistant.
- Exact-head owner approval: [6442476145](https://github.com/portyu9/qa-automation-ui-cypress/pull/100#pullrequestreview-6442476145).
- Isolated merge: `f819d4196112c2204d2e79c3a4fa4a10c61f3451`, performed by github-actions[bot] / 41898282. Its exact parents are the fixture and signed native head; its tree equals the qualified native source tree.
- Successful complete exercise: [run 50825436640 / job 156858662596](https://github.com/portyu9/qa-automation-ui-cypress/actions/runs/50825436640/job/156858662596). The log records `native-owner-wake-requested` with all four gates initially missing and emits its positive structured receipt at 14:52:34 UTC.

| Full workflow | Ordinary reopened PR run | Resulting isolated-merge run | Result |
|---|---|---|---|
| CI | 50826072038 | 50826578840 | Both successful |
| Extended browsers/runtime | 50826071535 | 50826586641 | Both successful |
| Security | 50826071880 | 50826592752 | Both successful |
| Documentation | 50826071856 | 50826599367 | Both successful |

The adjacent `native-ci-wake-acceptance.json` preserves the exact structured job-log receipt, not a newly inferred result. Actual resulting gate jobs were independently reread after the exercise.

## Preserved boundaries and branch disposition

The source module's grace period, exact signed-subject provenance, owner intent, repeated live identity checks, bounded closed-state recovery, no-replacement-of-present-validation rule, real owner approval and qualification gates were not changed for this test. No failed or missing result was rewritten as success.

The isolated branch's final tree differs from pre-exercise production only in the four deliberately reopened-only workflow triggers; package/lock content converged to production bytes. Its history and original fixture remain preserved in closed #98 and merged #100. It is deletion-safe after the temporary target is removed; it must never merge into main. The reviewed harness history remains available through #99 for audit, but is not left executable on production main.

Native Dependency Review service access remains a separate administrative coverage issue. Successful independent security jobs in this acceptance exercise do not claim restoration of that service.
