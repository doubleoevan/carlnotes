# Inspection reports

- Never fail fast. Report every verified finding.
- Use “Carl” in customer copy when naming who reads the repository or reports a finding. In code, name the role or operation, such as `reader`, `finder` or `inspection`. Keep the brand out of identifiers, variables, types, components, routes, copy keys and test names.
- The only customer use of “audit” is “Audit log”, the name of an inspection Topic’s list of Inspections. Use it on web and mobile, in accessible labels, emails, docs and MCP descriptions. Code, tests and specs call the list the Inspection log. Keep “inspection note” in the Binder.
- Never call an Inspection, a finding or a report an audit, a certification or a guarantee.
- Once an Inspection spends model money, it ends with a report.
- Reuse finished steps across retries, resumes and reruns. Charge each step exactly once.
- Retry transient errors on every external call with backoff. Then skip what cannot finish, record why and continue independent work.
- Persist each reported issue immediately with its step charge. Losing a checkpoint can cost conversation context, never a finding.
- Pause spending through an outage. Resume safely or publish partial results.
- Fail only when nothing was spent and there is nothing to show.

## Scope, cost and Stop

- Lower the cost by reading less. Keep every finding type covered. If a scope loses a finding, restore that subject’s whole eligible selection. Run the affected suites and keep the version 19 gate at 39/39 planted issues and 97/97 labels.
- Share the groups in `inspectableFiles.ts`. Performance and Security omit support files except for the Security secret scan. Quality keeps them. Keep the per-kind snapshot identity independent of the coverage a previous complete read proves. Read only additions to a compatible baseline. Changing the model requires a new full baseline.
- `inspectionScopes.ts` owns the versioned subject paths. `inspectionAgentReadiness.ts` counts distinct manifest targets and repository roots for both scope selection and the layout. Use those paths for the prompt, tools, evidence verification, continuation and recovery. Empty scopes receive no grade or Budget share. Keep scanner inputs as inert text in the isolated reader. Never load repository configs, plugins or tools.
- Bump the corresponding scanner version when changing credential recognition, reachability and dependencies, cycle and boundary rules, or clone matching. `qualityInspectionFindingCandidates.ts` uses the map, manifests, rulebook and literal Knip JSON or JSONC. `inspectionClonePairs.ts` verifies both spans. `incrementalCloneReaderChild.ts` indexes changed files and streams the remaining selection in a time-limited child. These leads come first in a whole Quality read. Only Agent readiness narrows. Restore the full eligible selection for an unguided module with at least two entry points and 25 source files or 5,000 lines. A missing or incomplete scanner never suppresses a subject.
- `inspectionSubjectUsage.ts` keeps numeric counters by subject. Only the encrypted cursor holds paths, distinct reads and source intervals. Persist these with the findings and the step debit.
- Reserve the smaller of the kind limit and the quoted cents times 1.5 rounded down for the finder, plus the separate finishing hold. A $102.46 estimate caps the finder at $153.69 and the reservation at $183.69. Enforce tighter funding and incremental limits through every attempt. Subtract inherited work and pending charges once.
- Stop closes finder dispatch. Settle the current turn, finish the report and continue into recording and single email delivery. Keep the previous complete grade, trend, badge and baseline on partial results.

`inspectionCandidates.ts` supplies the scanner evidence for preview and execution. `inspectionFileRules.ts` classifies paths. `inspectionReadDependencies.ts` expands incremental dependencies and `inspectionReadHistory.ts` saves the model binding and baseline. `inspectionRollout.ts` recognizes rollout commands as text.

`inspectionSubjectSessions.ts` freezes paths and eligibility. `inspectionFinder.ts` runs the loop. `inspectionFindingAnswers.ts` verifies answers and `inspectionPassEnding.ts` closes or suspends a pass. `inspectionGuidanceEvidence.ts` and `inspectionRecheckEvidence.ts` prepare cited context. `inspectionRecheckTestFixtures.ts` shares test data and stubs.

## Recovery and publication

`inspectionCursor.ts` stores ordered file references in encrypted steps. `inspectionResumeSource.ts` checks retry compatibility, `restoreInspectionCheckpoint.ts` restores the pass and `restartInspection.ts` renews the funded ceiling. `writeInspectionComparison.ts` writes changes and report status inside the publication transaction.

`inspectableFiles.ts` selects whole files in order of manifests and rules, production, tests, fixtures, examples, documentation and generated files. Sort by path inside a group. The quote and the pinned snapshot use the same selection.

`inspectionProgress.ts` commits the active conversation in the latest encrypted Postgres cursor with its charge. The next subject replaces that context. Keep it out of activity results. `inspectionCommitPages.ts` stores and reads the encrypted Postgres evidence pages. `inspectionCheckpointWriter.ts` keeps the latest conversation for each 30-second interval and drains at exit. A matching Full retry can import a failed predecessor or an error-partial report. Against a $30 Budget a predecessor that spent $23 leaves $7. If the new read spends $4, record $4 on the new row, $27 total and $3 remaining.

`inspectionPublication.ts` reconciles interruptions and report delivery. Post-pass activities read Postgres. A partial read keeps the last complete grade, badge and trend. The report is available while the episode records.

`inspectionRecoveryFixtures.ts` creates a disposable owner, pinned Topic and deliberately repeated fingerprint for the database and worker tests. `inspectionRecoveryTestFixtures.ts` sets up the isolated suites in `inspectionRecovery.integration.test.ts`, `inspectionSettlement.integration.test.ts`, `inspectionMedia.integration.test.ts` and `inspectionPublication.integration.test.ts`. The validated results of structured calls live encrypted with their charges in private steps. A replay uses the same result without paying for another call. A finding turn retains a single pending transaction on database interruption so the final drain can retry persistence under the original receipt.
