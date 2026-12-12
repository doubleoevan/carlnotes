# Proposal

## Why

A finding pass ends a subject the first time the model sends a final message, however little of the repository it has
read. The Security inspection of CarlNotes at `d38bc63e` read 13 files for Secrets and 24 for Injection out of 18 MB,
spent $12.92 of a $117.68 estimate, and scored 99.84. The score measured how little was read, not how secure the code
is. A subject also ends on a single refused or failed turn or a second truncated turn. A new Inspection of a commit
whose checkpoint was written before checkpoints named their Inspection reuses that checkpoint's ended pass and reads
nothing. No inspection may end a subject before the subject has read its scope or spent what it was given.

## What Changes

- A subject session ends only after every file in its scope has been read or the subject has spent its share of the
  pass's Budget. Its scope is the files the finder was given: the full snapshot for a full read and the selected files
  for an incremental read. This holds for Performance, Quality, and Security, for subject, combined, and single-session
  reads alike. Upgrades already checks every direct dependency with no model deciding when to stop.
- If the model sends a final message while files are still unread and the subject's share is not spent, the finder
  keeps the session going. It tells the model how many files are unread and names the next ones to read: the subject's
  static-check candidates first, then the files with the most callers.
- A refused turn, a request that fails after its retries, and a second truncated turn no longer end the subject. The
  subject starts again in a fresh conversation that keeps its record of the files read and the findings reported.
- If a subject is reminded or restarted three times in a row without reading a new file, it is recorded as unfinished
  and the next subject starts. That keeps a session that cannot make progress from spending its whole share.
- The pass's Budget is split among the subjects still to run. Each subject's share is what remains divided by the
  number of subjects left, so one subject cannot spend another's share. A subject that finishes under its share leaves
  the rest to the subjects after it.
- A subject that reaches its share gets one last step with no tool calls and is recorded as unfinished. The pass is
  then not finished, so the Inspection records that it stopped at its Budget and shows as a Partial read.
- A finding pass ends at its time limit, two of its stage's three 8-hour attempts, as it does at its Budget. A large
  repository's pass can run longer than the stage allows, and the limit leaves the last attempt for the architecture
  read and for an attempt that failed.
- A session's first message counts the files read and names only the latest reads and the next unread files, so it
  stays small however many files the session has read.
- A finding pass reuses only a checkpoint its own Inspection wrote. A checkpoint with no Inspection id is not reused.
- The subject prompts no longer tell the model to stop once it has checked "the relevant paths".

## Capabilities

### New Capabilities

### Modified Capabilities
- `inspection-findings`: adds the rules that a subject reads its whole scope or spends its share of the Budget before
  it ends, that the Budget is split among the subjects, that a session making no progress ends unfinished, that a
  pass ends at its time limit, and that a pass reuses only its own Inspection's checkpoint. Changes the refusal rule
  so a refused, failed, or truncated turn restarts its subject instead of ending it.

## Impact

- `packages/pipeline/inspections/inspectionFinder.ts`, `inspectionSubjectProgress.ts`, and `inspectionCheckpoint.ts`
  (new checkpoint fields and the checkpoint reuse rule), a new `inspectionSubjectContinuation.ts` for the continuation,
  and a new `inspectionFindingPrompts.ts` that takes each kind's pass and its prompt builders out of the finder.
- `packages/pipeline/stageTimeouts.ts` gains the finding pass's time limit, two of its stage's attempts.
  `inspectionEvidenceTools.ts` and `inspectionSubjectProgress.ts` read a path the way the snapshot keys it, and
  `readInspectionArchitecture.ts` drops repeated risk places from its prompt.
- A new prompt, `packages/models/prompts/continue-inspection-subject.md`, registered in `fetch.ts` and rendered by the
  prompt smoke check, a new prompt fragment, `inspection-session-end.md`, that it and the three subject prompts splice,
  and wording changes to `read-inspection-subject.md`, `read-quality-subject.md`, `read-security-subject.md`, and the
  three `inspection-*-findings.md` system prompts.
- Performance, Quality, and Security inspections spend more of their reservation. A large repository's inspection will
  usually spend its whole Budget and show as a Partial read. The reservation and the estimate stay the same.
- `evals/results/inspection-findings.json` is updated from a new run of `bun run eval:inspection-findings`.
- After deploy, `bun run prompts:sync:prd` publishes the new and changed prompts.
