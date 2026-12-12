# Design

## Context

`runInspectionFindingPass` in `packages/pipeline/inspections/inspectionFinder.ts` runs every Performance, Quality, and
Security read: one session per subject, one combined session for a small incremental read, or one legacy single session.
`toAnsweredPass` ends the session on the first reply with no tool calls, and ends it on a refusal or a second truncated
turn. A request that fails after the SDK's retries returns no message and ends the subject `partial`.
`advanceInspectionSubject` in `inspectionSubjectProgress.ts` then starts the next subject. The checkpoint tracks
`coveredPaths` (the files `readFile` touched) through `trackEvidence`, but only on subject reads, and resets it when a
subject starts. The only budget check is `pass.spentDollars >= pass.budgetDollars`, so one subject can spend the whole
pass. The pass's ending sets `is_pass_stopped_at_budget` whenever its status is not `finished`.
`findPackageChangeFindings` (Upgrades) checks every direct dependency in a loop and needs no change.
`createStoredCheckpointStore` reuses a checkpoint with no `inspectionId`, so a new Inspection of a commit last read
before 2026-12-07 reuses that ended pass.

## Goals / Non-Goals

**Goals:**
- Hold every model-driven read open until its scope is read or its share is spent, with the checkpoint able to resume
  it.

**Non-Goals:**
- No change to the reservation, the estimate, the Budget, the architecture read, the rechecks, or Upgrades.

## Decisions

- **Scope is the finder's `snapshotFiles`.** That map is already the full snapshot for a full read and the selected
  files for an incremental read, with Quality's rulebook files, so incremental reads keep their own stopping rule. A
  fixed subset, such as only static-check candidates, would leave code unread and keep the early exit.
- **A file counts as read after any `readFile` of it.** `coveredPaths` already records that and survives partitions.
  `trackEvidence` moves out of `nextPartition` so every session kind tracks it, the single session included.
- **The reminder is a user turn from a new prompt, `continue-inspection-subject.md`.** It carries the unread count and
  the subject's name (trusted) and the next 40 unread paths (untrusted, because they are repository names). The order is
  the subject's static-check candidates, then the files with the most callers in the map, then by path. The final
  message stays in the history, so turns still alternate and the cache prefix is unchanged.
- **A refused, failed, or twice-truncated turn starts a fresh partition of the same subject.** The fresh partition is
  the existing restart that a full context uses: empty messages with `coveredPaths`, `indexLookups`, and the reports
  kept, which the subject prompt's coverage record gives back to the model. It handles a prompt that grew too long as
  well as a transient failure, at the cost of one cache miss. It applies even after the whole scope is read, because
  the turn that failed may have been about to report.
- **One counter covers stalls.** `lastContinuationUnreadFileCount` holds how many files in scope were unread at the last
  continuation, and `stalledContinuationCount` holds the continuations in a row in which that number did not drop, so a
  read of a missing file, a file outside the scope, or a file already read is no progress. The third ends the subject as
  `partial`, which `advanceInspectionSubject` records as unfinished. One rule for reminders and restarts is simpler than
  two limits, and both waste money the same way.
- **The share is stored as `subjectStartSpentDollars`.** A subject's share limit is `subjectStartSpentDollars +
  (budgetDollars - subjectStartSpentDollars) / subjectsLeft`, with `subjectsLeft` counted from the subject's index, and
  1 for a combined or single session. The start is stored when a subject starts, so a resumed pass computes the same
  share. A checkpoint without it uses the spend at resume, which can only make the share smaller. Reaching the share
  makes the step the last step, so the existing path (no tool calls, `stoppedAtBudget`) ends the subject and records it
  unfinished.
- **The share is checked after each turn too.** A final message whose turn brings the session to its share ends it as
  `stoppedAtBudget` instead of answering it with a reminder, because the next turn could call no tool.
- **The pass has a time limit, stored as `passDeadlineAt`.** It is `INSPECTION_FINDING_PASS_TIME_LIMIT_MS`, two of the
  finding stage's three 8-hour attempts, from the pass's first run, and the checkpoint keeps it across retries. At about
  $0.13 and 10 to 16 seconds a turn, a $500 Budget is 10 to 17 hours of turns. Past the limit the session's step is its
  last, and `advanceInspectionSubject` ends the pass as it does at the Budget. A limit derived from the stage's own
  timeout stays right if the timeout changes, where a separate setting could drift.
- **A session's first message names a bounded record.** It counts the files in scope and the files read, and names the
  last 50 reads and the next 100 unread files, instead of every file read. A session that read 2,200 files would
  otherwise send about 30,000 tokens of paths in each new partition.
- **A read is recorded as the snapshot keys its path, and only once its call ran without an error.** The record takes
  the ids of the tool results without an error in the message that answered the turn. A truncated turn's calls are
  dropped and have no results, so they read nothing.
- **A file counts as read once any of its lines is read.** The scope is about the session reaching every file, and a
  read of the symbol a subject needs is a real read. Requiring every page of every file would multiply the cost of a
  large repository without a finding to show for it.
- **Risk places from a final message that does not end the subject go into `completedRisks`.** `finishSubjects` already
  joins those with the ending's, and the architecture read drops the repeated ones from its prompt.
- **A checkpoint is reused only if its `inspectionId` matches.** No Inspection is running in production, and every
  checkpoint written since 2026-12-07 carries an id, so the fallback for checkpoints without one serves no run.
- **The subject prompts stop offering an early end.** `read-inspection-subject.md`, `read-quality-subject.md`, and
  `read-security-subject.md` say the session ends once every file is read or the budget is spent. Performance keeps
  its rules for judging a mechanism.

## Risks / Trade-offs

- [Every large-repository inspection spends its whole reservation] → That is the intent. The reservation already
  limits spend, and the owner saw the estimate before starting.
- [A large repository leaves later subjects with a small share] → Equal shares of what remains keep any subject from
  starving the rest. Unfinished subjects show as a Partial read, and a manual run of the same commit is allowed.
- [A long pass runs past an attempt's 8 hours] → The retry resumes from the checkpoint, and the pass ends at its time
  limit before the third attempt's time is spent.
- [A request that fails after its retries throws away a warm conversation] → The SDK has already retried it, and the
  fresh partition is the one path that also recovers from a prompt that grew too long.
- [Restarting after a refusal repeats the refusal] → Three continuations without a new read end the subject.

## Migration Plan

No data migration. Checkpoints written before this change resume with a share computed from the spend at resume. After
deploy, run `bun run prompts:sync:prd`. To roll back, revert the commit. Old checkpoints ignore the new fields.
