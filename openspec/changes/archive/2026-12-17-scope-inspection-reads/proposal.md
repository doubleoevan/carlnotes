# Proposal

## Why

The December 16 Performance inspection of CarlNotes cost $208.25 against a $102.46 quote before the owner pressed Stop. Seven subjects each had to read the same 19.4 MB, the quote still reflected five subjects, and Stop cut off the work that turns verified findings into a useful report.

## What Changes

- Give each graded subject its own files and supporting evidence. Skip subjects with no applicable files. Keep broad reads where problems can occur anywhere.
- Run four offline checks. Quality reads Cleanup, Structure and Duplication leads first and still covers the entire eligible selection. Limit Agent readiness to instructions and layout unless an unguided module needs a whole read. Require evidence for every finding type before narrowing any subject.
- Record files read, findings, turns, tokens and actual cost by subject. Compare costs by evaluation suite and warn on increases above 20%.
- Keep all 39 planted issues and all 97 graded labels at finding prompt version 19. Restore a subject’s whole eligible selection if narrowing it loses a finding.
- Evaluate Claude Opus and Claude Fable on full and incremental reads for Performance, Quality and Tech Stack. Switch all three defaults to Opus only if each mode retains 39/39 issues and 97/97 labels. Otherwise keep Fable and record every miss. Preserve Fable in the picker and keep finding titles on their current routes. Match pricing and documentation to the decision.
- Keep existing complete baselines across scope changes. Add only newly uncovered files to incremental evidence. A model change still requires a fresh full read.
- If Opus qualifies, move existing platform-paid Fable Topics of all three kinds to Opus once. Leave connected keys alone and keep Fable selectable afterwards.
- Keep total eval and calibration spend below $200. Run one baseline, only affected suites during narrowing, one final four-arm matrix and one final default run. Calibrate from completed fixtures and existing complete history. Measure large-repository error against 15% on the owner’s first full CarlNotes Performance read after deployment.
- Price the current subjects and scopes using comparable completed reads and measured defaults. Limit the finding pass to 1.5 times the quote, the kind’s limit or the money available after protecting report work, whichever is least. For a $102.46 quote, reserve up to $183.69 including $30 to finish.
- **BREAKING** for Stop behavior. Stop ends the search for more issues. The remaining report work can still use its reserved funds. Finish titles, fix guidance, comparisons, inspected lines, architecture, eligible recording and delivery. A partial read keeps the last complete score, badge and trend.
- Keep every accepted finding through retries and interruptions. Preserve the old workflow for running Inspections. Explain the changes in the existing guide without adding a notice or dialog.

## Outcome

The final default run retained all 39 issues and 97 labels. The single comparison showed Opus misses in both modes. Keep Fable for Performance, Code Quality and Tech Stack. Security stays on Opus. Existing Topics and connected model keys keep their settings. Focused checks recovered the misses on the default routes. Total evaluation and calibration spend was $130.12. The owner’s first full CarlNotes Performance read after deployment will measure estimate accuracy on the large repository.

## Capabilities

### New Capabilities

None. The existing Inspection capabilities cover the change.

### Modified Capabilities

- `inspection-read-planning` defines the subject scopes and versions of the rules that produced them.
- `inspection-findings` bounds each session, shares its Budget, preserves evidence and completes stopped reports.
- `security-inspections` scans every eligible file for secrets, including tests.
- `quality-inspections` checks reachability, module boundaries and duplicate code before model review.
- `inspection-source-metrics` records finding usage by subject.
- `inspection-report-cards` distinguishes inapplicable subjects from unfinished work and counts the lines inspected.
- `monthly-budget-cutoffs` prices comparable history against current work and recalibrates defaults.
- `inspection-model-access` selects the evaluated default, prices scoped input and keeps payer limits through Stop.
- `inspection-podcast-episodes` matches script routing and estimates to the kind’s default.
- `spend-reservations` caps the finding pass and its hold across starts and retries.
- `repository-inspections` changes selection and Stop while preserving publication and recovery.
- `eval-harness` enforces detection and reports changes in suite cost.
- `docs-site` explains what each subject reads, the ceiling and what happens after Stop.

## Impact

The work spans the repository reader, finding tools, pricing contracts, Postgres, the API, the Temporal worker, versioned prompts, evaluations and the Health Code Inspections guide. Keep the existing Stop endpoint and report surfaces. Use additive records, tolerate old reads and test replay before rollout. Candidate prompts ship through the existing deployment path. No repository tooling or external scanning service is needed.
