# Isolated native CI wake acceptance

This temporary acceptance exercise addresses issue #96 without waiting for an accidental production outage. It does not claim that a missing-CI incident recurred on main.

A never-to-main fixture branch contains the previously accepted Cypress 16.5.1 package and lock. Only that isolated branch's four complete qualification workflows are restricted to the reopened PR event. Production main retains Cypress 16.6.0 and its normal opened/synchronized/reopened validation. No run, check, review, signature or existing result is deleted or fabricated.

The temporary additional Dependabot target creates a genuine signed update to the already accepted 16.6.0. The trusted-main harness imports the unchanged production native wake module, verifies its exact Git blob, and uses the real canonical provenance, semantic assessment, qualification, owner-review and merge helpers. The only helper-source change exports two existing functions; their bodies remain unchanged.

Every write is restricted to the unique canonical bot subject whose base is the configured isolated branch. The owner identity may issue that subject's intent, close/reopen state transitions and exact-head approval. The workflow token may perform only its qualified exact-head merge into the isolated branch and dispatch its four post-merge workflows. Every mutation rechecks current production main and isolated source identity. Neither identity can mutate main, refs, rulesets, check results or another PR through this harness. Candidate code never runs with owner credentials.

Positive evidence requires a real unedited owner intent, attributable close and reopen events, the unchanged module's successful wake, all four ordinary PR-event gates, an exact-head owner approval, a GitHub Actions merge into the isolated branch, exact resulting tree/parents and all four post-merge checks. A normal native rebase or initially present validation cannot substitute for this chain. The bounded test emits no success artifact on expiry, ambiguity, failed qualification or timeout.

The fixture expires on 2026-12-22 at 13:00 UTC. After evidence capture, remove the temporary Dependabot target, privileged acceptance workflow and fixture configuration through a reviewed cleanup PR; retain the test report and explain branch disposition on the closed fixture PR. Do not merge the fixture branch into main. Native Dependency Review service access remains its separately tracked administrative exception.
