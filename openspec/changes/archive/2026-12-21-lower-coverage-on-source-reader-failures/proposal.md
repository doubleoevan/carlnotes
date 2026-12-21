## Why

An Inspection reports what Carl found, and a gap lowers its coverage. The source reader breaks that rule in three
places. A read of the whole selection that ends on a time limit is split at once, though the same read often passes a
second time, and a reader that crashes on every run splits a selection into one run per file. A binary that is
missing or rejects its request throws `SourceReaderSetupError` out of `readAvailableSource` and ends the read on every
attempt. `readSnapshotSource` throws the same way, so the comparison and the fix guidance stop with it.

The README badge has its own problem. It appends " · partial" to a partial report's score and shows "N issues ·
partial" if nothing is graded. The report card and the Inspection log already show coverage, and the marker on the
badge reads as a defect in the repository it sits in.

## What Changes

- Every read of a durable Inspection splits. `planInspectionRead` reads through `readAvailableSource` on every attempt,
  so a batch that fails on its own is split until each unreadable file is alone, the rest is mapped, and the unread
  files are recorded as a reader gap with their paths. A read of the whole selection that ends on a time limit or a
  killed child is read once more before it splits, and a reader that fails on a one-line check file is not split. An
  estimate keeps its one read, and so does an Inspection on the older workflow, which records no gap. No new
  Inspection starts on the older workflow, which only replays Inspections under way before its replacement shipped.
- A reader that cannot run lowers coverage instead of stopping the read. After its retries, a missing binary, a rejected
  request or a failed setup check gives a degraded read: a map that holds the selected paths, sizes and hashes and no
  symbols, imports or calls. The read records one reader gap for the whole selection, runs no static check that needs
  the map, and the finding pass reads files through its tools as usual. The comparison, the rechecks and the fix
  guidance read the same degraded map instead of throwing an error, and record the same reader gap on their
  Inspection. The setup failure is reported to Sentry once per Inspection, from whichever read degrades first.
- A degraded read keeps the last complete baseline. It stores no read evidence, its report is partial through its
  reader gap, and the Topic keeps its read baseline and inspected commit. The next read plans against them:
  incremental if the changes since then fit the read allowance, and full with reason coverage if they do not.
- Files of a language the source reader reads as lines stay in scope. Carl reads them, the rules for every language run
  on them, and they never count as unread.
- **BREAKING** for README embeds that match the badge text: the badge never says partial. It shows the score alone, or
  "N issues" if nothing is graded, on the README badge served at `/badge/<topicId>.svg` and on the Inspection page.
  The report card and the Inspection log keep their coverage rows.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `source-reader`: every read isolates unreadable files, a time limit on the whole selection is read once more before
  the split, and a reader that cannot run gives a degraded read instead of an error. Read-as-lines languages stay in
  scope.
- `inspection-read-planning`: a degraded read stores no read evidence and keeps the last complete baseline, which the
  Topic's next read plans against.
- `inspection-badges`: the README badge and the Inspection page's badge show the score or the issue count with no
  partial marker.
- `inspection-report-cards`: the badge half of the partial coverage scenarios shows the score or the issue count.

## Impact

- `packages/pipeline/inspections/`: `readAvailableSource.ts` (the retry, the degraded read, the snapshot read and its
  gap), `sourceReaderGap.ts` (the reader gap, the degraded read's step and its report), `inspectionReadEvidence.ts`
  (one call), `inspectionSourceRead.ts` (the degraded map), the comparison, the rechecks and the guidance (the
  Inspection of their snapshot read), and the static checks that skip a degraded map.
- `apps/worker/`: the finding activity records the reader gap and stages no read evidence for a degraded read, and the
  recheck activity passes its Inspection to the rechecks and the guidance.
- `packages/nightshift/inspectionReadmeBadge.ts`, `apps/api/inspection/inspectionReadmeBadge.ts`,
  `packages/core/components/InspectionReadmeBadge.tsx` and `packages/core/components/InspectionTopicSection.tsx`: the
  badge text and its argument.
- Tests: `readAvailableSource.test.ts`, `readAvailableSourceFailures.test.ts`, `inspectionReadEvidence.test.ts`, the
  `inspectionReadBinding.test.ts`, the worker's finding activity tests, the comparison, recheck and guidance tests,
  `apps/api/inspection/inspectionReadmeBadge.test.ts`, the badge stories, and
  `scripts/inspectionPublicationMatrix.test.ts`.
- Docs: `packages/pipeline/inspections/AGENTS.md`, the `domain-model` skill's badge rule, and
  `apps/docs/telemetry-coverage.md` for the Sentry report.
- No migration, no api contract change, and no change to the source reader binary.
