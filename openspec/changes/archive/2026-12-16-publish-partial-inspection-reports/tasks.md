# Tasks for 68.108

## 1. Preserve current behavior for active workflows

- [x] 1.1 Before changing the finding pass, start `bun run eval:inspection-findings`. Retain the before score and include `evals/results/inspection-findings.json` with the implementation. Check the acceptance bar in `evals/README.md`.
- [x] 1.2 Record a sanitized local history of today's `runInspectionWorkflow` at `215ebd39` before editing it. Register it in `workflowReplays.test.ts`. Prove the original workflow replays with no telemetry sends.
- [x] 1.3 Gate every changed workflow command and activity contract behind the entry `patched("inspection-partial-reports")` decision in design decision 11. Keep legacy activities compatible. Run the recorded history and existing workflow tests after each workflow edit.
- [x] 1.4 Add the seven rules in decision 14 to `packages/pipeline/inspections/AGENTS.md` and the domain-model skill. Link the new guide from the pipeline guide, update routing and verify both sources agree on paid reports and once-only charging.
- [x] 1.5 Create a fault matrix using the workflow fixtures. Check declared stages and actual scheduled steps, including nested and kind-specific work, against covered cases. Add a negative fixture proving an uncovered stage fails the check.

## 2. Exercise and retry external calls

- [x] 2.1 Add the optional scoped fault rates from decision 12 to server settings. Validate before polling any worker queue. Test absent, empty, zero, invalid, test, development and production configurations, including startup rejection in production. Document safe local usage in the worker guide.
- [x] 2.2 Apply `runWithRetries` with jittered exponential delays, deadlines, cancellation and boundary counters. Use deterministic clocks and random draws. Test two failures then success and one permanent failure for each boundary in decision 9.
- [x] 2.3 Cover every remote path in `packages/db/store.ts`, including signed fetches, both delete paths, ranges, resources, listings and streamed transfers. Verify the six retry statuses, network failures, 500 twice then success, 403 once, the 60-second limit and no local signing retries.
- [x] 2.4 Reopen bodies and preserve version, range and pagination semantics. Extend store tests for broken streams, conditional writes, missing objects, cancellation and pending deletion. Verify one key-free log and breadcrumb per retry and document the helper in the database guide.
- [x] 2.5 Cover GitHub pin, tree, archive and file calls plus package registries. Test 5xx, network errors, rate-limit responses, Retry-After dates and seconds, permanent denial and cancellation. Verify retries keep the pinned identity.
- [x] 2.6 Wrap every Inspection activity query and step write using Drizzle, retrying whole transactions where appropriate. Test dropped and terminated connections, serialization failures, deadlocks and permanent errors with an isolated database. Test a failover beyond five attempts, the 60-second retry window and shorter activity deadlines. Verify all four per-step write categories use the wrapper.
- [x] 2.7 Keep `modelCallRetry.ts` and classify exhausted model calls. Cover remaining context, reservation, notification and media calls using the same runner. Test idempotent side effects, caller deadlines and permanent rejection without multiplied retries.

## 3. Persist every accepted issue and charge

- [x] 3.1 Add the private tables, scoped unique keys, encrypted evidence, coverage, progress revision, retry lineage, publication and delivery fields from decisions 1 and 4. Run `bun run db:generate`. Verify migration on fresh and existing fixtures and document schema ownership.
- [x] 3.2 Wire deletion, expiry and encryption rotation for recovery data. Verify ciphertext at rest, no orphan content after deletion, a 90-day cleanup path and protection against late workers recreating evidence.
- [x] 3.3 Bind actual model attempts to stable logical steps. Make settlement, tool measurements, pass fields, encrypted findings and charge atomic before report-tool acknowledgement. Test multiple reports per turn, duplicate fingerprints, rollback, concurrent retries and lost commit acknowledgements.
- [x] 3.4 Preserve payer-specific accounting and unresolved receipt holds. Reconcile spend reservations from committed totals. Simulate a crash before and after settlement for both payers and prove no paid step repeats or disappears. Lose the first and a later provider response in separate tests. Verify publication of available evidence and once-only settlement without a second dispatch or email.
- [x] 3.5 Build publication from private records. Test that API, MCP, cached pages, emails and media cannot read drafts. Kill a worker after reporting with the checkpoint removed. Assert every accepted issue appears exactly once at publication.
- [x] 3.6 Store result pages only in private Postgres tables. Disable R2 after the pass and verify all evidence remains available. Pass bounded result references and summaries to architecture, rechecks, comparison, guidance, field notes and episode inputs. Exercise results exceeding one payload with no checkpoint. Assert complete results, the 128 KiB envelope ceiling and no private content in history or heartbeat details.

## 4. Bound and quote the selection

- [x] 4.1 Share the versioned file selection from decision 2 across measurement and snapshot creation. Test manifests and rulebooks first, production ahead of tests, fixtures, examples, docs and generated files, path order within groups, shuffled order, exact fit, too-large intermediate files, manifest dependencies and all four file policies. Verify the same paths and byte totals.
- [x] 4.2 Replace size-only refusals in creation, edit, repeat previews, scheduled starts, pin and repository pause checks. Compare quoted, reserved and read bytes in a large repository fixture. Test changed-quote confirmation, invalid workspaces and rechecking historical size pauses.
- [x] 4.3 Retain archive guardrails and recover validated files from truncated inputs where safe. Test large unrelated assets, entry and unpacked-byte limits, an unreadable archive and unavailable or archived repositories. Verify only genuine pauses send notices.
- [x] 4.4 Persist the omitted file list and safe causes with bounded authorized reads. Verify every omitted path can be retrieved without exposing private names or treating omitted files as deleted. Update the pipeline guide with the selection order.

## 5. Save and resume progress

- [x] 5.1 Decouple step persistence from encrypted uploads in `inspectionCheckpoint.ts`. Test slow storage, advancing steps, one active write, newest pending replacement, stale generations and the single 30-second interval with a fake clock.
- [x] 5.2 Await the latest save with retries at pass exit. Log exhausted saves and continue from durable progress. Test a later successful save and permanent failure of every save through publication, including evidence for downstream activities.
- [x] 5.3 Share `SHUTDOWN_GRACE_MS` with the drain path. Stop new work, flush within the remaining grace and preserve shutdown rescheduling. Test success, deadline expiry, and a crash with later paid steps than the saved checkpoint.
- [x] 5.4 Authorize resume from both private findings and eligible checkpoint data. Test Inspect dialog Full with the pre-change failed Performance checkpoint at `215ebd3`, verifying ID, Topic, kind, commit and module paths. Test same-Topic failure, error partial, missing checkpoint, chained reruns and no duplicate charges. Reject foreign Topics, mismatched commits, kinds, selections, incompatible access, nameless caches and ineligible endings.
- [x] 5.5 Update worker and pipeline guides with the save interval, recovery ordering and Budget accounting. Verify the worked 2300-cent plus 400-cent example against the rerun test.

## 6. Continue independent work and pause on outages

- [x] 6.1 Isolate reader errors by splitting batches. Preserve context and continue without failing static candidates. Test a crashing file beside readable files, an unavailable context source, failed static checks and zero usable evidence for each kind.
- [x] 6.2 Preserve accepted reports when a model, tool, session or subject fails. Exercise continuation limits, combined sessions, timeouts, lost heartbeats and exhausted attempts. Verify later subjects run and partial reasons match actual omissions.
- [x] 6.3 Isolate Tech Stack workspace, registry and package reads. Test a failed lookup beside a verified change, recovered lookup, metadata omission and unchanged eligibility rules.
- [x] 6.4 Skip failed architecture and guidance work and preserve valid judgments after a failed recheck. Test partial and total recheck failures without false fixes, lost verified issues or new unverified claims.
- [x] 6.5 Persist the consecutive failure count and timed outage state. Test three exhausted logical steps, reset on success, proxy outage, provider outage and an owner-key rate limit. Verify permanent rejection, payer restrictions and Budget precedence.
- [x] 6.6 Return a suspension result and use durable Temporal timers with the shared one-hour limit. Test ten minutes of downtime with zero additional spend and successful recovery, an outage past one hour with partial publication, cancellation and restart during a wait. Verify the sweep and timers never resume twice.
- [x] 6.7 Document timeout, outage, stop and provider recovery behavior in the worker guide. Verify the reaper allows the outage interval and routes without free checks resume a real step after every wait. Assert a failed probe costs nothing and successful work commits once.

## 7. Publish once and recover interrupted work

- [x] 7.1 Combine the findings write and success transition under the Topic lock. Retry comparison, then publish directly if it still fails. Test lost acknowledgements, stale writers, concurrent dismissals, absent counts and a second finalizer. Assert one set of issues and lifecycle events.
- [x] 7.2 Apply the decision 1 outcome table to both payers. Test paid work without an issue, a clean zero-issue read, zero-spend findings and each permitted empty failure. Test unresolved usage at the reaper deadline publishes partial with recorded spend. Verify paid work never ends failed and unconfirmed usage cannot trigger a new charge.
- [x] 7.3 Reconcile stop, reaping and Topic deletion through the same publication guard. Test early and late cancellation, live and orphaned workflows, second loss, deletion races and unavailable Postgres. Verify no leaked content, stale hold or duplicate delivery.
- [x] 7.4 Store typed omissions and missing grades, preserve historical reads, and advance evidence only after complete checks. Compare every partial mode decision against a Budget stop. Hold the last complete overall score, README badge and trend across partial reports. Test both score directions, missing baseline and replacement on completion. Test same-commit starts, stale baselines, unavailable comparisons and incomplete subjects.
- [x] 7.5 Keep field notes, titles and ranking independent. Test individual failures and skipped enrichment. Verify surviving evidence remains readable and update the worker guide’s stage and status descriptions.

## 8. Separate recording and email

- [x] 8.1 Remove media-only start refusals across API, sweep and MCP. Exercise both pauses and unavailable speech before and after admission. Keep entitlement, permission and spend checks and existing Scan behavior.
- [x] 8.2 Run the recording child from published evidence and handle recording, film, pause and independent reaping outcomes. Test child rejection, a 24-hour pause, early unpause, missed architecture, late completion and film failure. Verify report success and media hold cleanup.
- [x] 8.3 Queue delivery with publication. Wait for the episode link or release immediately on skip, pause, failure or deadline. Test concurrent release and no wait for film. Update `sendInspectionEmail.ts` and templates for absent media, missing comparisons and size notices. Test every trigger, lost acknowledgements, partial batches, late media and paused or failed recording. Confirm one copy per eligible recipient and private visibility at delivery.
- [x] 8.4 Refresh email previews and document delivery and recording behavior in email and worker guides. Verify both text and HTML, including the report link and unsubscribe controls.

## 9. Explain scope across clients

- [x] 9.1 Add tolerant contracts and authorized coverage and log reads. Test old payloads, incomplete legacy records, paging, visitor copies, restricted access and cache invalidation. Run the contract freeze check.
- [x] 9.2 Start with the web references and Nightshift catalog. Reuse shared core picker, edit, pause, estimate and report components in both apps. Add stories for oversized selections, partial and ungraded reads and absent episodes. Verify permission, accessibility, loading, error and empty states.
- [x] 9.3 End report polling at publication and refresh later media separately. Test both clients with delayed, failed and skipped recordings. Confirm each shows the report without a reload or an extra banner, warning or dialog.
- [x] 9.4 Update `create_inspection` descriptions, preview results and signed confirmation on both MCP routes. Compare selected bytes and estimates with both apps. Test over-limit input without module paths, changed confirmations and denied reads.
- [x] 9.5 Replace misleading assurance language throughout customer copy, accessibility labels, emails, MCP and docs. Keep “Carl” in customer copy and use role-based identifiers in code. Reserve “Audit log” for the list in web, mobile, accessible labels, email, docs and MCP. Keep Inspection log names in code, tests and specs and “inspection note” in the Binder. Update the Binder and `apps/docs/src/content/docs/topics/health-code-inspections.md`. Verify terminology, optional workspaces, outage and retry explanations with focused copy tests and the docs build.
- [x] 9.6 Compare rendered web and mobile references for each changed state. Record shared components, necessary adapters and any gaps. Verify the Inspection log, note counts, labels, paths, overflow, controls and media links match.
- [x] 9.7 Use **Add Widget** and derive the dialog heading from the Topic type. Cover both titles and the existing sharing permissions in tests and stories.
- [x] 9.8 Keep one Follow link at the top right beside CarlNotes in every embed and both previews. Check its position and keyboard access at narrow, medium and wide widths and after resizing. Align the title with the top of the image and verify that the description wraps beneath it without clipping.

## 10. Measure recovery and delivery

- [x] 10.1 Capture each failed activity attempt in the worker interceptor and deduplicate observed timeouts. Test two failed attempts before success, repeated identical errors, trace linkage and replay suppression. Keep unrelated error throttles.
- [x] 10.2 Preserve safe application messages and first-party filenames and functions in Sentry. Test final transport payloads containing a secret, repository name, customer path, prompt and source text. Verify allowed context survives and private content does not.
- [x] 10.3 Enable sanitized worker Logs, storage breadcrumbs and checkpoint warnings under production gates. Test console suppression, per-retry counts, missing monitoring configuration and sender failures.
- [x] 10.4 Send one terminal Sentry event on failure or error partial. Test deduplication, primary reason, kind, actual dollars, zero spend and exclusion of expected limits alone.
- [x] 10.5 Extend Inspection measurements, traces and admin reads for save bytes, elapsed milliseconds, latest and peak step lag, failed saves, each partial reason, boundary retries and outage wait. Test missing versus zero values and replay-safe totals.
- [x] 10.6 Update `apps/docs/telemetry-coverage.md` and affected guides. Verify supported web and mobile actions and their server outcomes in PostHog fixtures, including stop followed by partial success and distinct recording outcomes.

## 11. Verify the integrated change

- [x] 11.1 Run every stage fault case across Performance, Code Quality, Tech Stack and Security. Include pin, snapshot, context, reader, static checks, pass, package checks, architecture, guidance, rechecks, comparison, write, enrichment, stop, reaping, delivery and media. Verify expected reasons, retained findings, status and receipts. Prove the matrix detects an uncovered step.
- [x] 11.2 Run four seeded whole Inspections with storage, Postgres and model failures each set to 5% simultaneously. Confirm each boundary fires for every kind, every run produces a report, all accepted fingerprints survive and no step is charged twice.
- [x] 11.3 Replay the captured history through the final code, run new histories and test rollback with compatible workers. Compare the final findings evaluation to the baseline and confirm the required result file is included.
- [x] 11.4 Run `bash scripts/check-comment-groups.sh --all`, `bun run check` and `openspec validate publish-partial-inspection-reports --strict`. Verify clean results and review all staged artifacts against the change.
