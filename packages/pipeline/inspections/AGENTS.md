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

## Recovery and publication

`inspectableFiles.ts` selects whole files in order of manifests and rules, production, tests, fixtures, examples, documentation and generated files. Sort by path inside a group. The quote and the pinned snapshot use the same selection.

`inspectionProgress.ts` commits the active conversation in the latest encrypted Postgres cursor with its charge. The next subject replaces that context. Keep it out of activity results. `inspectionCommitPages.ts` stores and reads the encrypted Postgres evidence pages. `inspectionCheckpointWriter.ts` keeps the latest conversation for each 30-second interval and drains at exit. A matching Full retry can import a failed predecessor or an error-partial report. Against a $30 Budget a predecessor that spent $23 leaves $7. If the new read spends $4, record $4 on the new row, $27 total and $3 remaining.

`inspectionPublication.ts` reconciles interruptions and report delivery. Post-pass activities read Postgres. A partial read keeps the last complete grade, badge and trend. The report is available while the episode records.

`inspectionRecoveryFixtures.ts` creates a disposable owner, pinned Topic and deliberately repeated fingerprint for the database and worker tests. `inspectionRecoveryTestFixtures.ts` sets up the isolated suites in `inspectionRecovery.integration.test.ts`, `inspectionSettlement.integration.test.ts`, `inspectionMedia.integration.test.ts` and `inspectionPublication.integration.test.ts`. The validated results of structured calls live encrypted with their charges in private steps. A replay uses the same result without paying for another call. A finding turn retains a single pending transaction on database interruption so the final drain can retry persistence under the original receipt.
