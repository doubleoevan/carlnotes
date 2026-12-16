# Tasks

## 1. Prepare verification

- [x] 1.1 Capture the original failures at `efb30eb8` and confirm 376 paths out of 3,397 files.
- [x] 1.2 Implement the source and compilation proof. Test changed types, literals, directives and missing inputs, and document the invocation.
- [x] 1.3 Batch the full and changed checks through one counter. Test the limit, selection, literal content, declarations and failures in isolation.

## 2. Sweep every failing file

Each batch includes every baseline path in that area. Add only accurate group comments to source. Verify the full baseline again after all batches.

- [x] 2.1 Review all 16 packages/contracts files, fix every violation and pass both the counter and compilation proof.
- [x] 2.2 Review all 6 packages/client files, fix every violation and pass both the counter and compilation proof.
- [x] 2.3 Review all 57 packages/core files, fix every violation and pass both the counter and compilation proof.
- [x] 2.4 Review all 1 packages/nightshift file, fix every violation and pass both the counter and compilation proof.
- [x] 2.5 Review all 9 packages/server files, fix every violation and pass both the counter and compilation proof.
- [x] 2.6 Review all 38 packages/db files, fix every violation and pass both the counter and compilation proof.
- [x] 2.7 Review all 2 packages/emails files, fix every violation and pass both the counter and compilation proof.
- [x] 2.8 Review all 4 packages/models files, fix every violation and pass both the counter and compilation proof.
- [x] 2.9 Review all 93 packages/pipeline files, fix every violation and pass both the counter and compilation proof.
- [x] 2.10 Review all 63 apps/api files, fix every violation and pass both the counter and compilation proof.
- [x] 2.11 Review all 14 apps/worker files, fix every violation and pass both the counter and compilation proof.
- [x] 2.12 Review all 28 apps/web files, fix every violation and pass both the counter and compilation proof.
- [x] 2.13 Review all 22 apps/mobile files, fix every violation and pass both the counter and compilation proof.
- [x] 2.14 Review all 18 evals files, fix every violation and pass both the counter and compilation proof. Refresh the locked tree hash separately and run fixture tests.
- [x] 2.15 Review all 5 scripts files, fix every violation and pass both the counter and compilation proof.

## 3. Unify the agent setup

- [x] 3.1 Consolidate the rules, portable workflows and skill links. Check the root instruction size, both command shortcuts and the generated OpenSpec files.
- [x] 3.2 Wire Gemini, add the agent parity check and document the six agents and onboarding steps. Test bad hooks, missing skills, unsupported commands and the live repository.
- [x] 3.3 Enable the full comment scan and parity gate in preflight. Update code-style, the root guide and README, and verify both selection modes in preflight fixtures.

## 4. Verify the change

- [x] 4.1 Reconcile all 376 files, run the comments-only proof, validate the change strictly and report zero failures across the whole repository.
- [x] 4.2 Preserve the renderer's published build for saved animations. Check the approved compatibility entry separately and verify all 376 comment-only comparisons.
- [x] 4.3 Run `bun run check` and compare the local failures with the baseline. Record the full results and build checks in verification.md.

The full gate must pass on the pushed commit. Check the CI run on that commit for the result, including the tests that require local servers and Chrome.
