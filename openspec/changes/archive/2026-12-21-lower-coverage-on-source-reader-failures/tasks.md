## 1. Every read splits

- [x] 1.1 Read through `readAvailableSource` in `planInspectionRead` on every attempt of a durable Inspection, and keep
  the one read of an estimate and of an Inspection on the older workflow, which records no gap
- [x] 1.2 Read the whole selection once more in `readAvailableSource` if its first read ends on a time limit or a
  killed child, give a crash exit its own `crash` reason, and read a one-line check file, three times at most, before a
  split. A reader that fails on it or returns it unread gives a degraded read. An estimate keeps its one read
- [x] 1.3 Confirm that no new Inspection starts on the older workflow: `runInspectionWorkflow` reaches
  `runLegacyInspection` only while replaying a history from before the `inspection-partial-reports` patch

## 2. A reader that cannot run gives a degraded read

- [x] 2.1 Retry a `SourceReaderSetupError` three times in `readAvailableSource`, then return a degraded read: real hash,
  bytes and lines, language `text`, empty lists, every path in `unreadPaths` and `onFailed`, files kept in the snapshot,
  and the error in `readerFailure`
- [x] 2.2 Return the same degraded read for a selection of which no file could be read, and for a setup error during the
  split
- [x] 2.3 Skip the static checks for a degraded read in `prepareInspectionFindingCandidates` through
  `isStaticAnalysisIncomplete`
- [x] 2.4 Keep the Performance control subjects applicable and find the empty subjects without the map in
  `toInspectionApplicableSubjects` for a degraded read
- [x] 2.5 Record a degraded read, the plan read's or a snapshot read's, through `recordSourceReaderGap`: a reader gap,
  an `inspection_steps` row, and one Sentry report for each Inspection
- [x] 2.6 Pass the Inspection to `readSnapshotSource` from the comparison, the rechecks and the guidance
- [x] 2.7 Record a gap in `recordInspectionGap` only until the comparison writes the findings

## 3. A degraded read keeps the last complete baseline

- [x] 3.1 Stage no read evidence for a degraded read in the finding activity
- [x] 3.2 Keep the Topic's inspected commit and read baseline at the publication of a degraded read, as for any
  partial read
- [x] 3.3 Keep a degraded attempt on its Inspection's pinned read mode and on the selection that an earlier attempt
  pinned, in `pinInspectionRead` and `loadFindingReadInputs`

## 4. Badges never say partial

- [x] 4.1 Drop the partial marker from `toInspectionReadmeBadgeSvg` in `packages/nightshift/inspectionReadmeBadge.ts`
- [x] 4.2 Add badge stories for a complete, a partial and an ungraded report on web and mobile

## 5. Tests

- [x] 5.1 `readAvailableSourceFailures.test.ts`: a time limit or a killed child read twice before the split, a memory
  limit or a crash split at once, a limit that passes on the second read, a reader that crashes on every run giving a
  degraded read after four runs, a reader that leaves the check file unread giving a degraded read, a missing binary and
  a refused request giving a degraded read after three tries, and a reader that recovers. `readAvailableSource.test.ts`:
  an unreadable selection, and a mixed TypeScript, Go and Rust repository with Rust read as lines and nothing unread
- [x] 5.2 `inspectionReadEvidence.test.ts`: a first attempt's plan that maps everything but one crashing file and names
  it to `onUnread`, and a plan past a time or memory limit that splits
- [x] 5.3 Finding activity integration tests: a first attempt with a crashing file, a missing binary and a refused
  request that finish the pass with the reader and static gaps, one Sentry report, and a degraded read that keeps the
  last complete baseline, with the next read incremental if the change fits the read allowance and full with reason
  coverage if a neighbor does not. A degraded first read, with the next read full with reason first
- [x] 5.4 The comparison, the rechecks and the fix guidance with a missing binary, each recording the reader gap on its
  Inspection, with one Sentry report across the reads of the snapshot, and a gap after the findings are written that
  changes nothing (`inspectionResultRecovery.integration.test.ts`)
- [x] 5.5 The applicable subjects of a degraded Performance read
- [x] 5.6 Badge tests for a complete, a partial and an ungraded report in `apps/api` and `packages/nightshift`
- [x] 5.7 Publication matrix: the reader gap for every kind, and a source reader that cannot run, with the reader and
  static gaps a missing binary and a refused request both record
- [x] 5.8 `inspectionReadBinding.test.ts`: a degraded read pinned as full, a degraded later attempt of a pinned
  incremental read, and a healthy attempt after a degraded one against the same baseline

## 6. Docs

- [x] 6.1 Update `packages/pipeline/inspections/AGENTS.md`, the `domain-model` badge rule, and
  `apps/docs/telemetry-coverage.md`
