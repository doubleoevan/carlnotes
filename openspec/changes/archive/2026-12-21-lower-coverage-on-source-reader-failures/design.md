# Design

## Context

Every source read goes through one of two functions in `packages/pipeline/inspections/`. `readAvailableSource` splits a
failed batch until each unreadable file is alone. `readInspectionSource` reads one batch and throws on any failure.
`planInspectionRead` picks `readAvailableSource` only if the worker passes `onUnread`, and the worker passes it only
if the Inspection has a `progressRevision`, which a durable workflow sets at its pinning stage. An older workflow never
splits, and its comparison ignores the gaps stored on the Inspection.

Both functions rethrow `SourceReaderSetupError`. The child reports a binary that cannot spawn as an invalid request,
and the binary exits with the same code if it rejects a request, so both become that error. `readSnapshotSource`, the
read of the comparison, the rechecks and the fix guidance, calls `readAvailableSource` and rethrows too.

The worker's startup check, `checkSourceReader` in `apps/worker/inspectionWorkers.ts`, stops a worker that has no
working binary. A degraded read therefore happens if a binary disappears or fails after startup, or rejects a
request.

The codebase already has a graceful path for a failed collector. A static check collector that throws sets
`isStaticAnalysisIncomplete` in `prepareInspectionFindingCandidates`. The pass then runs with no candidates and the
widest subject scopes, ends partial, and the report shows the `static` gap ("Static checks did not finish").

A partial report keeps the stored baseline. The comparison adds `incomplete` to the read reasons of any report with a
gap and clears its read evidence, and publication leaves the Topic's `inspectedCommitSha` and `readBaseline` alone for
an `incomplete` read. The next plan then reads incrementally from the last complete read.

## Goals / Non-Goals

**Goals:**

- No source reader failure ends a read, a finding pass or a publication.
- Every failure lowers coverage and has a reason in the report.
- A read without a map never becomes a baseline, and the last complete baseline stays.
- The badge shows a score or an issue count and never the word partial.

**Non-Goals:**

- Language support. Python support is being added in parallel, so this change touches no grammar, no language list and
  no `planInspectionRead` logic beyond its read call.
- The worker's startup check. A worker without a binary still does not start, so a deploy that breaks the binary fails
  before it takes work.
- The source reader binary. Its contract and its rules version stay as they are.

## Decisions

### Every read goes through `readAvailableSource`

`planInspectionRead` calls `readAvailableSource` if its caller passes `onUnread`. The worker passes the callback on
every attempt of a durable Inspection and records the reader gap, and `planInspectionRead` keeps its one line, which
Python's change also edits. An estimate in the api or the sweep passes no callback and keeps its one read: a read that
fails there falls back to the default quote, so an estimate is never split and never waits on retries. An Inspection on
the older workflow passes no callback either. Its comparison reads no stored gap, so a degraded read there would
publish a report that looks complete, and its read stops on a failure instead.

No new Inspection starts on the older workflow. `runInspectionWorkflow` calls `runLegacyInspection` only if
`patched("inspection-partial-reports")` returns false, and Temporal's `patched` returns true for every run that is not
replaying a history recorded before that patch. The older workflow therefore only replays Inspections that were under
way before the patch shipped on 2026-12-16, so it keeps its one read.

### A time limit on the whole selection is read once more before the split

A worker under load can end one read on a time limit or a killed child that the next read passes. Before this change a
first attempt threw, and the activity's retry read the selection again before the resumed attempt split it. Now the
first read of the whole selection is read once more at once if it ends on a time limit or a killed child, and a second
failure splits it. A memory limit, the output budget and a crash exit end every read of the same files the same way, so
they split at once. A crash exit gets its own `crash` reason, apart from a child killed by a signal. A split batch is
not read twice: its halves are the second chance.

### A reader that fails on a one-line file is not split

A reader that crashes on every run would split a selection of n files into about 2n runs before every file is unread.
After the whole selection fails, `readAvailableSource` reads a one-line TypeScript file alone, three times at most with
the setup error's wait between tries. A reader that fails on it, or returns it unread, ends as a
`SourceReaderSetupError` and gives a degraded read after four runs. A reader that reads it splits the
selection as before. A reader that fails on every file of one language still splits that language's files one by one.

### A reader that cannot run gives a degraded read

`readAvailableSource` tries a `SourceReaderSetupError` three times with waits of 250 and 500 ms, through
`runWithRetries` in `@carlnotes/server/retry`. A spawn that fails for a moment recovers in that time, and a missing
binary costs under a second. A setup error that is still there after the third try, or that happens during the split,
gives a degraded read. A selection of which no file could be read, which threw "Inspection source unavailable", gives
the same read.

The degraded read is an `InspectionSourceRead` built in TypeScript, with no reader child:

- The map has one entry for each selected file. The entry holds the path, the SHA-256 hash of the text, the UTF-8 byte
  count, the line count and the language `text`, with every list empty. The hash and the size are real because the read
  decision, the map digest and the Codebase Takeaways compare them. An empty hash would mark every file as changed.
- The candidates, the package call sites and the package manifests are empty.
- `unreadPaths` lists every selected file, so the package checks mark the workspaces incomplete. Unlike a split read,
  the files stay in the snapshot, because Carl reads them through the finding tools.
- `readerFailure` holds the error. Its presence is what marks the read degraded.

`onFailed` receives every selected path, so the worker records one reader gap for the whole selection.

Building the map with the real hash keeps the changed files identical to a healthy read's. The neighbors are not: a map
with no imports adds only the neighbors that the baseline's map names, so a degraded plan can select fewer files, and a
plan that was full only for the `coverage` reason can turn incremental. A degraded attempt therefore keeps its
Inspection's pinned read mode. `pinInspectionRead` accepts its plan's other mode, and `loadFindingReadInputs` reads
every file of a read pinned as full, and the selection that an earlier attempt pinned for an incremental one. A first
attempt with nothing pinned reads its own plan.

### The degraded read reuses the failed collector path

Three places read `readerFailure`:

- `prepareInspectionFindingCandidates` sets `isStaticAnalysisIncomplete` and returns no candidates, as it does for a
  collector that throws. The finder then scopes each subject to its whole eligible selection, the pass ends partial, and
  the report shows the `static` gap. No check that needs the map can flag a file, such as Quality's `noStaticCallers`,
  which would flag every script as unreachable on a map with no references.
- `toInspectionApplicableSubjects` treats every Performance control subject as having candidates, and finds the empty
  subjects with no map. Without this, a map with no queries, jobs or candidates would grade those areas "no evidence".
  A subject is then graded only if Carl finished reading it.
- The worker stages no read evidence for a degraded read, even if its pass finishes.

Alternatives considered:

- A map with no entries. Subject scopes keep a file with no entry, so the finder would still read everything. The read
  decision sums the map's bytes, though, and throws on an empty selection, and the Codebase Takeaways match by hash.
- A guard in each static check. That is one check per kind to keep in step, where the failed collector path already
  skips them all and labels the gap.

### The degraded read keeps the last complete baseline

A degraded read records a reader gap, so its report is partial, its read reasons include `incomplete`, and it stores no
read evidence. The worker also skips staging its evidence. Publication treats it as any partial read and leaves the
Topic's `inspectedCommitSha` and `readBaseline` alone. The next read plans against the last complete baseline and its
commit: incrementally if the changes since that commit and their neighbors fit the read allowance, and in full with
reason coverage if they do not. Those changes include every change that the degraded read could not check, so nothing
it skipped is lost. A degraded first read leaves no inspected commit, so the next read is full with reason first.

Alternatives considered:

- Moving `inspectedCommitSha` and clearing `readBaseline`. Every read after a degraded one would be full with reason
  baseline, so a reader that stays broken would make every push read in full.
- A new read reason. It needs copy in the repository line and a contract change for the reason list.

### One Sentry report for each Inspection

The plan read and every read of the snapshot record a degraded read through `recordSourceReaderGap` in
`sourceReaderGap.ts`. It records the reader gap and inserts the `inspection_steps` row with the step key
`source-reader-degraded`, and does nothing on a conflict. Only the read whose insert writes the row calls
`reportErrorName`, with the error's name and no message, because the child's error text can quote a path.

`readSnapshotSource` takes the Inspection as an option. The worker passes its pinned Inspection to the rechecks and the
guidance, and the comparison passes the Inspection it compares, so a degraded read of the snapshot records the same
gap and shares the plan read's row. The read of a snapshot is shared through `snapshotReads`, so it records once for
each snapshot. The comparison records its gap before it locks the Inspection's row, so the lock reads the gap and the
report is partial. A read with no Inspection, as in the evals, records nothing. `recordInspectionGap` writes only
while the Inspection runs and the comparison has not written its findings, so a comparison retry whose snapshot read
degrades cannot change the coverage of a report already written.

### The badge drops the marker

`toInspectionReadmeBadgeSvg` shows `formatScore(score)` for a score, `N issues` for a partial report with no grade, and
`pending` otherwise. Its callers in `apps/api` and `packages/core` already pass the open count for a partial report
only, so their arguments stay. The report card and the Inspection log keep their coverage rows.

## Risks / Trade-offs

- [A broken reader keeps the Topic on an old baseline] → Each degraded read plans against the last complete baseline,
  and once the changes since it outgrow the read allowance each read is full with reason coverage. The first healthy
  complete read saves a new baseline. The Sentry report says the reader needs fixing.
- [A degraded commit is read again] → As after any partial read, a later Inspection may read the same commit again and
  spend the budget again.
- [A gap from a degraded attempt stays after a healthy retry] → Gaps merge and are never removed, so an attempt that
  degrades and then retries healthy still lists every file in the reader gap. The healthy attempt also clears the static
  flag on restore and runs the checks. This needs a binary that fails and then works within one Inspection, which the
  startup check makes rare.
- [The secret scan is skipped in a degraded read] → The secret scan reads text and needs no map, but it runs in the
  same collector. The `static` gap names the skip, and the finder still reads the files.
- [The model sees a map with no edges] → The directory lists each file with no declarations, callers or uses, as it
  does for a repository whose files the reader reads as lines. The static checks that turn missing callers into
  candidates do not run, and each finding is still verified against the file.
