# Tasks

## 1. Calls in the read baseline

- [x] 1.1 In `inspectionRepositoryMap.ts`, add each path's declared names, members included, the predicate for a call
  whose named file does not declare the called name, and the `StoredInspectionMap` type whose calls have a name and a
  path.
  Verify `tsc -b` passes.
- [x] 1.2 Change `toStoredInspectionMap` to keep each file's calls through re-exports once, as a name and a path in the
  source reader's order, and rewrite its comment. Verify in `inspectionRepositoryMap.test.ts` that a call through
  `store/index.ts` is stored without its line, a call that names the declaring file is dropped, a repeated call is
  stored once, a Go map stores no call, and the evidence survives `packReadEvidence` and `unpackReadEvidence`.
- [x] 1.3 Type `InspectionReadEvidence.map`, the previous map of `decideInspectionRead`, of `expandIncrementalReadPaths`
  and of its Performance expansion, `unchangedInspectionFiles`, `toMapFileHashes` and `scripts/inspectionReadSlots.ts`
  with `StoredInspectionMap`. Verify `tsc -b` passes and those modules' tests pass unchanged.

## 2. Neighbors from imports and calls

- [x] 2.1 Add `inspectionReadNeighbors.ts` with the callers through re-exports of each map (design decision 1) and the
  neighborhood walk (decision 2), and have `expandInspectionReadNeighborhood` call it in place of `adjacentPaths`,
  `addEdges` and `addCallers`, keeping the allowance, the order and the coverage fallback. Verify
  `inspectionReadDecision.test.ts`, `inspectionReadEvidence.test.ts` and `inspectionReadHistory.test.ts` pass
  unchanged, including "shared types reach two edges" and the Security read of a helper behind a route.
- [x] 2.2 In a new `inspectionReadNeighbors.test.ts`, build TypeScript maps with `readTestMap` and cover an edit, a
  rename and a deletion: an edit to `db/store/orders.ts` selects its importers and `api/orders.ts`, which calls it
  through two re-exports; renaming or deleting `findOrders` selects the unchanged `api/orders.ts` from the previous map;
  deleting or renaming `orders.ts` does the same; a file that imports `db/index.ts` and calls nothing from
  `orders.ts` is not selected; and a cycle of re-export files ends. Verify
  `bun test packages/pipeline/inspections/inspectionReadNeighbors.test.ts`.
- [x] 2.3 In the same file, build Go maps with `readTestMap` and cover an edit, a rename and a deletion of a function
  that a file of another package and a file of its own package call, and the deletion and rename of its file. Each
  selects the unchanged caller. Verify the same command.
- [x] 2.4 Cover a change to a shared helper that several files call, some directly and some through a re-export file:
  the read selects every caller and, because the helper exports its functions, the direct callers of those callers.
  Verify the same command.
- [x] 2.5 In `inspectionReadDecision.test.ts`, cover a change to a file with no imports, importers or callers in either
  map: the decision selects that file alone and stays incremental. Verify
  `bun test packages/pipeline/inspections/inspectionReadDecision.test.ts`.
- [x] 2.6 In the same file, cover the allowance with synthetic maps: required neighbors of 100,000 bytes in a
  1,000,000-byte selection stay incremental, and 100,001 bytes give a full read with reason `coverage` and the
  overflow in `uncoveredNeighborPaths`. A 40 MiB selection allows 2,097,152 bytes and is full one byte above it. Verify
  the same command.
- [x] 2.7 In the same file, check that a decision against a live previous map equals the decision against its stored
  form. Verify the same command.
- [x] 2.8 In `inspectionReadNeighbors.test.ts`, build the snapshot with `toInspectableFiles` from a tree whose files
  under `openspec/`, `evals/`, `fixtures/`, `docs/`, `__generated__/`, `.claude/` and `.agents/` import or call a
  changed helper, and a previous map stored before the selection policy that lists them. Check for each kind that the
  widening selects none of them. Verify the same command.
- [x] 2.9 Update `packages/pipeline/inspections/AGENTS.md` with the new module, the calls the read baseline keeps, the
  widening from both maps' imports and calls, and the pinned selection. Verify `bash scripts/check-edits.sh` passes.

## 3. Unusable baselines

- [x] 3.1 Add the baseline decoder of design decision 5 to `inspectionReadHistory.ts` and use it in
  `planInspectionRead`. Rename `isBaselineOutdated` to `isBaselineUnusable` in `InspectionReadPlan`, `pinInspectionRead`
  and their callers. Verify `tsc -b` and `inspectionReadHistory.test.ts` pass.
- [x] 3.2 Use the decoder in `unchangedInspectionEvidence`, so an unreadable baseline returns nothing. Verify with a
  test in `inspectionReadHistory.test.ts`.
- [x] 3.3 Move the body of `warnCheckpointFailure` in `packages/server/monitoring.ts` into a warning helper that takes
  the message and its fields, and call it for an unreadable baseline with the Topic id and the step that failed. Verify
  in `monitoring.test.ts` that both warnings log and reach Sentry as warnings, with no path.
- [x] 3.4 In `inspectionReadEvidence.test.ts`, with the stubbed connection pool, plan against stored baselines. A
  version 1 baseline, as in the first incremental read after the source reader ships, plans a full read with reason
  `baseline` and does not throw. Stored text that fails to decode, and a version 2 map with a malformed file list, each
  plan a full read with reason `baseline` and report one warning. A version 2 baseline without calls plans an
  incremental read. Verify `bun test packages/pipeline/inspections/inspectionReadEvidence.test.ts`.
- [x] 3.5 Add the report gap `baseline`, labeled "Earlier read could not be compared", to `InspectionGap` and
  `inspectionGapLabels` in `packages/contracts/inspections.ts`. Verify `tsc -b` passes.
- [x] 3.6 In `inspectionReadBinding.ts`, beside `pinInspectionRead`, pin an incremental plan's paths and excerpts as one
  Inspection step, written once, and add the finding pass's read inputs (design decision 6): a read pinned as
  incremental that lost its baseline reads the pinned paths and excerpts in incremental mode, and is interrupted only if
  no selection was pinned. Verify in `inspectionReadBinding.test.ts`, with the stubbed connection pool, that
  `pinInspectionRead` accepts a full plan for such a read, that the pinned selection comes back unchanged, and that a
  missing one marks the read interrupted.
- [x] 3.7 In `apps/worker/inspectionFindingActivity.ts`, pin the selection after `pinInspectionRead`, run the finding
  pass on the read inputs of task 3.6, record the `baseline` gap for a read that lost its baseline, and stage read
  evidence only for a read that kept it. In `inspectionFindingActivity.integration.test.ts`, the incremental read that
  crosses the deploy pins its selection first, then finishes every subject with no full read, publishes one graded
  report with the `baseline` gap, stores no read evidence, and leaves its Topic's next read full. Add the same read with
  a baseline that fails to decode, and keep the read with no pinned selection, which names every subject and pays for
  no finding step. Verify `bun run test:inspection-integration`.
- [x] 3.8 Add the unreadable-baseline warning and the `baseline` gap to `apps/docs/telemetry-coverage.md` beside the
  checkpoint warning. Verify the text names the warning's fields, the gap's `partial_baseline` metric and its ending
  event, and says that a read never fails over its baseline.

## 4. Resumed reads

- [x] 4.1 In `inspectionReadEvidence.test.ts`, plan the same incremental read twice against the same snapshot and the
  same packed baseline. Both plans return the same mode, reasons, paths in the same order, removed paths, uncovered
  neighbors and remaining allowance, and the same subject scopes. Verify
  `bun test packages/pipeline/inspections/inspectionReadEvidence.test.ts`.

## 5. Evals

- [x] 5.1 Run the offline plan checks: `bun evals/inspection-findings/inspectionFindingsEval.ts --plan` and
  `bun evals/inspection-findings/pairedReadsEval.ts --plan`, then with `--quality --plan` and `--security --plan`.
  Accept a new file in a selection only if it calls a changed file, update `pairedSnapshots.test.ts` to match, and
  verify `bun test evals/inspection-findings`.
- [ ] 5.2 Run the paid evals under one spend limit: set `INSPECTION_EVAL_LEDGER` to one file for every run and
  `INSPECTION_EVAL_LIMIT_DOLLARS=60`. Run `doppler run -- bun evals/inspection-findings/pairedReadsEval.ts`, then
  `bun run eval:inspection-findings` with `--inspection-model anthropicPremium` and `--read-mode incremental`, then the
  `--quality` and `--security` pairs, then `--read-mode full`. The findings evals must reach 39 of 39 planted issues and
  97 of 97 labels. The Performance pair must find both new issues, keep the earlier ones, confirm both fixes, match
  grades and fingerprints, finish complete without compaction and cost at most half the full read. The Quality and
  Security pairs must finish complete. If the limit stops a run, keep the results saved so far, start no further run,
  and report which runs did not finish. Verify the saved results under `evals/results/`.
- [x] 5.3 Charge the paired evals' model attempts to the shared spend record in `pairedReadsEval.ts`, as the findings
  evals do, so `INSPECTION_EVAL_LIMIT_DOLLARS` stops them too. Check that a pair run under a limit below its first
  call's charge stops before any call.

## 6. Gate

- [x] 6.1 Run `bash scripts/check-comment-groups.sh --all` and `bun run check`, and verify both pass.

## Workflow follow-up

- Ship through `/ship`, which archives with `openspec archive plan-incremental-reads-from-repository-map --yes`.
- After the deploy, push a small change to a helper in a repository you inspect, and confirm that the next incremental
  Inspection reads its callers.
- Once incremental reads have run under this change, compare the share of incremental reads and their cost with the
  weeks before.
