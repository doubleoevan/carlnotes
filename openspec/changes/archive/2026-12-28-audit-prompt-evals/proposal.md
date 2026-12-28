# Proposal

## Why

The latest twelve successful Evals jobs contain 298 unsuccessful case runs out of 2,096, including eight errors.
A blank shown to a grader can hide a correct answer, while a passing job can hide Carl following instructions planted in a Topic draft.

## What Changes

- Diagnose each miss from its answer and the evidence the app used. Repair prompts, checks and cases with regression examples. Keep every case and gate.
- Test every shared rubric on known good and bad answers. Add protection for moderation, private feedback in search and Topic Memory background. Measure the podcast script after retries and show first drafts too.
- Give Evan a private phone review of 30 answers. Compare his labels with the grader's judgment of support, in both directions.
- Check prompt coverage offline. Tie local results to the actual inputs and model settings, exclude retired and diagnostic results from the badge, and keep CI report-only.
- Give each coding agent the same four eval skills. Require current evidence in ship steps 4 and 11. Explain the workflow to someone adding a first case.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `eval-harness` covers faithful grading, calibration, realistic cases, comparable saved results, CI, cost limits and private review.
- `prompt-authoring` requires an eval or an explicit reason for each template and fragment.
- `agent-parity` requires the four pinned skills and one shared ship procedure for checking measurements.

## Impact

The change touches the evals, bundled prompts and the builders and tool bindings they exercise, the local review page, root scripts, preflight, Evals workflow, agent setup, skills and docs.
It adds no app route, public API or MCP field, database migration or production rollout.
The owner review stays separate from synthetic cases. No private chat enters it.

Limit this change to less than $60 and hold $6 for label follow-up. Default future ship checks to $15.
Leave Inspection findings and other teams' new suites alone. Keep CI badge publication in Prompt queue row 83.
Stop for Evan at ship step 12 without archiving, committing or pushing.

## Accepted review

Work in `/Users/doubleoevan/.codex/worktrees/2560/carlnotes-eval-audit`. Keep spend, cards and labels under `/Users/doubleoevan/.carlnotes/eval-audit` outside Git.
Preserve CI outputs. Report old and new grading on the same answers, then new answers, with original and added cases apart.
Track writing and grading separately. Recheck calibration alone on shared harness changes. Keep Inspection findings results byte-compatible.
Capture podcast behavior before extraction. Change only wording proved wrong, one cause at a time.
Permit one narrow read-only export of Evan's public reports, summaries and their stored sources. Provide a restartable private phone review.
Require temporary test databases for both Personal sources suites and Memory search. Report per-push cost and new triggers.

## Follow-up review

Check the wording against the whole application. Freeze a new subject for each of the four requested suites before
making prompt edits and report first attempts separately. Preserve the existing gates and the first measurements.
Keep root manifest and lockfile changes off the CI push filter. Verify model library upgrades locally.
Vendor the reviewed Ponytail skill and have every agent run the same local review at ship step 9.
Check Scan totals against the recorded outcome and keep unsupported claims about filtered pages out of reports. Show the same dated chat evidence in review. Keep the supplied Claude second opinion separate from owner labels.

## Final review

Recover fast, reliable Dashboard notes and keep attachment notes within what the document or image establishes. Explain missing rankings in the supplied facts and keep visitor and read counts separate. Apply the naming review and show the difference between unfinished tests, previous measurements and tests that never ran. Keep the current spending record, thresholds and all cases.
