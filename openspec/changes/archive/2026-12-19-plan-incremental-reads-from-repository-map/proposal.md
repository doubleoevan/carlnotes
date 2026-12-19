# Proposal

## Why

An incremental Inspection reads the changed files and their neighbors in the repository map. The neighbors come
from file-level import edges only: a file's imports, its importers, and the importers of its importers for a file
that exports a symbol or has queries. The source reader also records each file's calls, but the planner never reads
them and the read baseline drops them. Two gaps follow, and both miss findings silently:

- A file that calls a changed helper through re-exports, such as a folder's `index.ts` or a package entry, is not
  read once the chain is longer than one re-export.
- A deleted or renamed symbol's former callers behind re-exports are lost, because the baseline keeps no calls to
  compare.

A stored baseline that cannot be decoded, or whose map lacks a file list, also throws during planning. That fails the
read instead of taking the missing-baseline path, which breaks the rule that an Inspection never fails fast.

The source reader now maps TypeScript, TSX, JavaScript and Go as syntax, with resolved imports and calls for every file
it reads, so the planner can use them.

## What Changes

- A changed or removed file brings in its imports, its importers and the files whose calls reach its symbols through
  re-exports. The planner reads these edges from the previous map and from the current map. A call that names the
  declaring file is already an importer edge. Go calls always name the declaring file.
- A file that exports a symbol or has queries also brings in the importers and re-export callers of its direct
  callers, read from the current map. This keeps today's two-edge rule for exported contracts and counts a re-export
  chain as one edge.
- The previous map's edges bring back a changed or removed file's former importers and former callers, so a deleted or
  renamed symbol brings back its former callers.
- The read baseline keeps each file's calls whose named file does not declare the called name. These are the only calls
  the next read compares. Each is a name and a path, without its line, once per file.
- The allowance stays at 10% of the snapshot's bytes or 2 MiB, whichever is smaller. If the required neighbors do not
  fit, the read stays full with reason `coverage`.
- A stored baseline that is missing, of an earlier map version, or unreadable takes the missing-baseline path: a full
  read with reason `baseline`. An unreadable baseline also logs a warning and sends one to Sentry.
- A read already pinned as incremental keeps going if its baseline becomes unreadable or outdated. Each incremental
  attempt pins its selection, so the read finishes its finding pass on those files, publishes its report with a gap
  that says the earlier read could not be compared, and stores no read evidence. The Topic's next Inspection is then a
  full read, and the rechecks treat the baseline as missing. Today's outdated-baseline path, which closes the read as
  partial, changes the same way. A read that lost its baseline before any attempt pinned a selection still closes as
  partial, with nothing charged for the finding pass.
- The widening is a function of the two maps, so a resumed read selects the same files in the same order. The
  selection hash and the partial selection's order do not change.
- The map version stays 2. A baseline stored before this change has no calls, so its first incremental read widens as
  today's planner does.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-read-planning`: the stopping rule for incremental evidence names the source reader's imports and calls
  in both maps, callers through re-exports, former callers, the selection policy and a deterministic selection. Two
  new requirements cover what the read baseline keeps for the next read and how an unusable baseline is handled.
- `inspection-findings`: an incremental read that a new map version interrupts finishes on its pinned selection
  instead of closing as partial.

## Impact

- `packages/pipeline/inspections/`: the read decision's neighborhood, a new module for callers through re-exports, the
  stored map in `inspectionRepositoryMap.ts`, the baseline load in `inspectionReadEvidence.ts`, and the baseline
  decoder, the pinned selection and `unchangedInspectionEvidence` in `inspectionReadHistory.ts`, with their tests.
- `apps/worker/inspectionFindingActivity.ts`: pins each incremental selection and runs a read that lost its baseline
  on it, with its integration tests.
- `packages/contracts/inspections.ts`: the report gap `baseline` and its label, which the report card, the email and
  the Inspection log show through `inspectionGapLabels`.
- `packages/server/monitoring.ts`: the warning for an unreadable baseline shares the checkpoint warning's helper.
- `evals/inspection-findings/pairedReadsEval.ts`: the paired-read evals charge their model attempts to the shared spend
  record, so `INSPECTION_EVAL_LIMIT_DOLLARS` stops them too.
- `scripts/inspectionReadSlots.ts`: loads the prior map as the stored map.
- Storage: read evidence and read baselines grow by the re-export calls alone, and each incremental read stores one
  step row with its selection. No migration, no crate change, no new map version, and no api, web or mobile code
  change.
- Cost: an incremental read in a repository with re-exports can select more callers, and more reads can exceed the
  allowance and run full. The paired-read evals measure it before release.
- Docs: `packages/pipeline/inspections/AGENTS.md` and `apps/docs/telemetry-coverage.md`.
