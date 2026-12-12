# Tasks

## 1. Baseline

- [x] 1.1 Start `bun run eval:inspection-findings` on the current code and keep its score for comparison with the run
  in 5.1. The committed `evals/results/inspection-findings.json` ran on the current finding pass (79 of 80, bar met),
  so it is the baseline

## 2. Subject share and continuation

- [x] 2.1 Add `subjectStartSpentDollars`, `lastContinuationUnreadFileCount`, and `stalledContinuationCount` to
  `InspectionFindingPassCheckpoint`, set the start when a subject starts and in a fresh pass, and fill it from the spend
  at resume for an older checkpoint. Track `coveredPaths` on every session kind. Verify with tests in
  `inspectionSubjectContinuation.test.ts`
- [x] 2.2 Make the step the last step once the subject reaches its share, so it ends `stoppedAtBudget` and is recorded
  unfinished. Verify with a finder test where the first of five Performance subjects reaches its share and the second
  starts, and a unit test of the share over six Security subjects
- [x] 2.3 Keep the session going on a final message while files in scope are unread and the share is left: keep its
  risk places in `completedRisks` and append the continuation turn. Verify with finder tests for the continuation and a
  whole-scope read that ends as finished
- [x] 2.4 Start a fresh partition of the same subject on a refused turn, a failed request, a second truncated turn, and
  a final message with no text. End the subject `partial` on the third continuation in a row without a new read in its
  scope. Verify with finder tests for each
- [x] 2.5 End the pass at its time limit, `INSPECTION_FINDING_PASS_TIME_LIMIT_MS`, stored as `passDeadlineAt`, and check
  the share after each turn too. Record no read from a truncated turn or a read that failed, and name only the latest
  reads and the next unread files in a session's first message. Verify with tests in
  `inspectionSubjectContinuation.test.ts`

## 3. Checkpoint reuse

- [x] 3.1 Reuse a stored checkpoint only if its `inspectionId` matches. Verify with a test in
  `inspectionCheckpoint.test.ts` that a checkpoint with no id reads as absent

## 4. Prompts

- [x] 4.1 Add `packages/models/prompts/continue-inspection-subject.md` with a thin builder, register it in
  `FALLBACK_PROMPT_TEMPLATES`, and add it to the prompt smoke check. Put the rule for when a session ends in one prompt
  fragment, `inspection-session-end.md`, that it and the three subject prompts splice. Verify with a builder test that
  asserts the count, the fenced paths, and no leftover placeholders
- [x] 4.2 Replace the early-stop sentences in `read-inspection-subject.md`, `read-quality-subject.md`,
  `read-security-subject.md`, and the three `inspection-*-findings.md` system prompts, and bump each prompt's version
  and updated date. Verify that `bun test packages/models/prompts` passes

## 5. Verification

- [x] 5.1 Run `bun run eval:inspection-findings` and commit `evals/results/inspection-findings.json`. Verify that it
  meets the bar in `evals/README.md`. It passed 80 of 80, up from the baseline's 79, for $8.64 instead of $6.64
- [x] 5.2 Run `bun run check`. Verify that it is green

## Workflow follow-up

- After deploy, run `bun run prompts:sync:prd`.
- Archive the change with `openspec archive inspection-subjects-read-whole-scope --yes` at ship.
