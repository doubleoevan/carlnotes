# Design for 68.108

## Context

See [the proposal](proposal.md) for the incident. The reported R2 failures included one 500 and two 503s. The reported 30-day sample had 18 server errors in about 200,000 requests. A rare failure matters when one Inspection waits for hundreds of uploads.

In `runInspectionWorkflow`, the finding activity returns an ending that the workflow discards. Rechecks, comparison, field notes and episode visuals read the object again. The store accepts only the current Inspection ID. It charges before uploading and marks every unfinished ending as a Budget stop. The workflow marks success after recording. The email query requires a published episode.

Main specs disagree on reuse between Inspections. They also require failure on cancellation and a day-long pause, and quote 40 MB. The deltas replace these rules, keeping the live 50,000,000-byte setting in `inspectionEstimates.ts`.

## Goals / Non-Goals

Preserve verified results through process loss, missing cache data and retries. Let readers distinguish incomplete work from a clean check. Retain the current three statuses, access checks, evidence standards, Budget, payer protections and archive safety bounds. Leave Scan behavior, public discovery rules, model selection and the Security availability flag alone.

## Decisions

### 1. Commit the report once

Use a shared finalizer for normal completion, exhausted attempts, owner stop and the reaper. Keep `running` while collecting evidence. Store typed omissions per stage, cause and affected subject, file, package or recheck. Deduplicate on stable work identity, clear recovered gaps and derive `readReasons: incomplete` from unresolved coverage. Set `isPassStoppedAtBudget` only for an actual Budget stop. Keep detailed names encrypted and separate from numeric measurements.

| Evidence at finalization | Published outcome |
| --- | --- |
| Verified Inspection Findings | Succeeded with every verified issue, partial for missed work |
| Meaningful inspection work with no issues | Succeeded, with any gaps stated and unfinished subjects ungraded |
| Any model spend without a completed evaluation | Succeeded, partial with spend, reason and unfinished work. Never claim a clean result |
| Zero spend, no usable read and no issues | Failed only after recovery, including an unpinnable commit, unavailable initial snapshot or wholly unreadable input |
| Deleted Topic | Fence dispatch and finalize paid work as partial before erasure in the deletion transaction. Keep only permitted operational totals. Never recreate the Topic, expose deleted content or send mail |
| Refused start | No work. Keep the existing failed row and release its hold if reservation or workflow dispatch failed after insertion |

Any settled model spend, whether platform or customer, requires a report. Check both ledgers before failure. When a provider outcome is unknown, stop paid work and retain the corresponding hold. Publish the verified work as partial with the affected step marked unfinished. If there is no other evidence, wait for settlement only until the reaper’s deadline. At that deadline publish partial with recorded spend, even zero, and the unresolved usage reason. Never fail on the assumption that a lost response cost nothing. Reconcile late usage against the original dispatch exactly once without publishing or emailing twice. A completed evaluation of a file, subject or package counts as work. Downloading bytes alone cannot support a clean report. No new terminal status is needed. A cache outage with complete evidence leaves coverage complete.

Under the existing Topic lock, check attachment, active writer generation, status and `findings_written_at`. Combine the normal comparison write with report status, coverage, available grades and durable email intent in one transaction. On comparison failure retry, then use a smaller transaction. Upsert verified fingerprints, preserve member actions, keep unjudged issues unchanged and omit unsupported comparison counts. Never infer a fix from omitted files. On ambiguous commit check the marker before retrying. A database outage leaves a retryable publication, without a false success or terminal failure. Reconcile pending writes through the sweep.

Promote baseline, commit and repository evidence only after complete required checks. Keep the last complete baseline and use the Budget-stop planning path for all partial reads, including same-commit eligibility. Ignore unavailable evidence for grading. Retain report access when a grade cannot be calculated. Run field notes, titles and ranking independently after publication. Record skipped enrichment in the log without changing read completeness or retracting issues.

### 2. Make one deterministic selection

Apply `toInspectableFiles` to the pinned tree after existing kind, file, exclusion and normalized workspace rules. Include applicable Tech Stack manifest dependencies in the byte accounting once. Prefer eligible governing manifests and rulebook files, then production source, tests, fixtures, examples, docs and generated files, in that order. Classify supporting paths before treating code as production. Within each group sort by repository-relative path in UTF-8 byte order. Take each whole file that fits. Skip a near-boundary file and continue looking for smaller ones. Archive order would make the preview unreliable.

Reuse the resulting paths, byte sum and versioned selection hash for preview, edit, MCP confirmation, quote, reservation, pin, snapshot, read plan and resume. Keep the requested workspaces separately. Reconfirm a changed paid quote. Keep minima, model and payer rules. Price the selected bytes, including incremental scope where applicable. Return omitted counts and a permission-checked, paged list of paths with reasons. Clear legacy size-only pauses after a fresh check, including on the sweep so paused Topics are reachable.

The tree sum alone cannot prove the archive unreadable. Retain request, entry, time, memory, link and decompression guards. Replace the early tree-byte refusal with a bounded read. Keep validated complete files before a truncation. Use bounded pinned file reads for remaining selected paths where available. Mark missing files and never cache an incomplete snapshot as complete. Only an archive yielding no usable selected data after recovery warrants a size-related pause. Preserve archived and unavailable repository rules.

### 3. Isolate failed work

Keep existing activity deadlines, heartbeat and shutdown handling. Retry transient failures at the smallest useful boundary with bounded attempts inside the remaining time and spend. Split failed reader batches down to one file. Retain successful siblings and skip the failing input. Keep valid context, continue without failed static candidates and record affected coverage. Unavailable checks cannot prove absence of evidence.

Reuse subject continuation, time and no-progress limits. Preserve reports accepted before a tool, model turn or session fails. After retries, mark the affected work and move to the next subject. Split a combined session into remaining subjects where necessary. Isolate Tech Stack registry and package requests similarly. Skip failed architecture, then recheck independently. Use verified reports and completed judgments only. Keep access revocation, cancellation, provider holds and unsettled charges as stop signals for further dispatch.

### 4. Store paid progress before queuing uploads

Choose new private Postgres tables `inspection_steps` and `inspection_reported_findings` in `packages/db/schema/inspections.ts`. Reusing public lifecycle rows would expose unfinished work through existing readers. Give the step a unique identity within the resume chain. Key each private report by chain and fingerprint, with the originating step and an encrypted, versioned payload. Keep earlier published reports stable. Merge a repeated fingerprint deterministically. Only the finalizer writes public Inspection Findings, events and report fields.

At the reporting tool boundary, verify then commit the step's reports in the same Postgres transaction as its one charge. A tool response is accepted only after that commit. For a multi-report turn, commit the verified batch together before acknowledging any entry. Keep the durable records invisible to reads, shared copies, MCP, Fix Prompts, email and media until publication. Build the report from these private records, including records recovered from earlier eligible Inspections. A checkpoint can supply conversation context. It cannot remove or supersede durable evidence.

Refactor `chargeInspection`, `saveInspectionAttempt` and `saveInspectionTools` to share the Drizzle transaction where settlement occurs. Keep the pre-dispatch reservation distinct from final settlement. Provide a stable dispatch identity and a recoverable outcome before retrying ambiguous provider work. A lost response without a confirmed provider outcome stays held for reconciliation. Never infer free execution or redispatch blindly.

Give each logical step a stable identity across retries and eligible resumes using source Inspection, stage, subject or package, and step ordinal. Associate actual provider attempts with that identity. Commit the verified delta, cursor, coverage, usage and once-only cost change together. Persist accepted reports before acknowledging the reporting tool. Reconcile Redis holds from committed totals, including a retry after a lost acknowledgement. Preserve existing customer receipts and reconcile unknown dispatch outcomes before any repeat. Never count a replay as a new call.

Return a versioned, bounded activity result with Inspection ID, generation, progress revision, ending, coverage counts, remaining limits and references to immutable encrypted result pages held only in private Postgres tables. Persist required snapshot evidence there before leaving the pass. No subsequent stage reads evidence from R2. Enforce a 128 KiB serialized envelope budget, including metadata, with overflow in the pages. Pass it explicitly to architecture, rechecks, comparison and field notes. Resolve pages through authorized reads. Keep raw prompts, paths, source and issue text out of Temporal history and heartbeats. A full conversation would exceed the payload budget and disclose private content.

Use live results to complete the current transaction when available. After a crash or heartbeat loss, rebuild from committed private findings and steps. Use a valid checkpoint for compatible session data only. Persist the active conversation in the encrypted cursor in the step transaction. Replace it at the subject boundary. Only an older cursor without messages needs a compatible conversation from the checkpoint. If neither survives for an old read, start a fresh session on remaining scope with completed work excluded. Preserve progress even when the workflow never received an activity result.

### 5. Coalesce checkpoints and fence old writers

In `inspectionCheckpoint.ts`, give each active writer one in-flight upload and one replaceable immutable pending snapshot. Enqueue after the receipt commits. Use one `INSPECTION_CHECKPOINT_INTERVAL_MS` of 30 seconds between ordinary save starts. The first is immediately eligible. At the next eligible time send only the newest pending revision. Measure from the prior start. Retries belong to one save. Only final drains, including suspension or shutdown, bypass the interval. Avoid rewriting an already confirmed revision. Serialize and encrypt only the selected revision off the pass path. Keep heartbeats independent of uploads. Drain through the newest revision at pass exit, including its bounded retries. Reserve time for this drain. On worker shutdown stop dispatch, flush the latest revision within the remaining `SHUTDOWN_GRACE_MS` in `temporalWorkers.ts` and return the existing shutdown result for rescheduling. Share that constant across worker modules. Budget both the active upload and the final attempt inside the remaining grace period and cancel on expiry. Forced termination uses durable recovery. A failed save produces a sanitized warning and leaves the writer available for the next step.

Keep the Topic, commit and selection namespace. Give each activity generation its own physical object suffix. Serialize writes per key, including retries, and advance the active pointer only if the generation still owns it and the revision is newer. A timed-out writer cannot overwrite its successor. Retain previous readable data until replacement succeeds. Keep encryption, rotation, Topic deletion and 90-day cleanup for cache objects and temporary recovery data. Store only result deltas needed for replay, never a second conversation in Postgres.

For an owner's ordinary retry, lock and validate the latest eligible predecessor in the same Topic. Require the same repository, kind, commit, normalized selection and policy version, current access and compatible payer and model. Resume a failed or error-partial read even when the owner selects Full in the Inspect dialog. Only completed reads (including completed bounded selections), Budget stops and user stops start fresh for an otherwise matching scope. Accept a pre-change checkpoint by matching its failed Inspection ID and the authenticated Topic, kind, pinned commit and normalized module paths, without requiring a new selection hash. Import its verified reports and paid cursor once. Cover the December 16 Performance retry at `215ebd3` with a fixture. Reject foreign, nameless or incompatible caches. Retain same-row worker recovery and scheduled retry protections. Use saved progress plus newer receipts once across chained retries. Deduct inherited spend from the original Budget, bounded by the newly authorized amount. Charge the new row for new work alone. A missed save can lose conversation context but never the verified results.

### 6. Retry the remote operation

Wrap every remote operation in `packages/db/store.ts` with the shared server retry helper, including direct signed requests, both delete paths and each list page. Keep local signing outside retry classification. Retry HTTP 429, 500, 502, 503, 504 and transient network errors only. Use exponential delays starting at 250 ms, capped at eight seconds, with jitter and a 60-second total deadline including attempts. Honor cancellation, shorter caller deadlines and permanent response semantics. Throw the terminal error to the caller. Keep public missing-object, conditional replacement and pending deletion behavior.

Recreate signed requests and upload sources per attempt. Truncate partial local downloads before restarting. For delivered streams continue at the first unsent byte with a matching strong version and range, or stop safely. Never splice versions, duplicate bytes, drop an original precondition or start overlapping retries. Log each retry and add a breadcrumb with operation, status or network class, attempt and delay only.

### 7. Decouple delivery and recording

Queue one durable email per published Inspection. Keep the current idempotent batches, accepted-recipient tracking, subscription, unsubscribe and visibility checks. Keep delivery pending while recording is active. Release it with the episode link on publication, or immediately on a skip, pause, failure or recording deadline using report order and a Topic link. Serialize the first release and persist the chosen link before dispatch. Never wait for the film. A sweep retries pending delivery after a crash. A later episode never triggers a second email.

Keep the recording child and existing queues. Start it with pinned report inputs and its own bounded reservation lifecycle after success. Transfer only the remaining media allowance without double holding funds. Skip new media during the applicable switch, or poll an active recording pause at the existing interval for up to a day. Settle skipped, failed and completed media holds independently. Prevent media callbacks from changing report status, baseline or email eligibility. The reaper checks stalled episode work separately. Refresh the report at success and track later media readiness independently.

Give cancellation a non-cancellable finalizer. Fence new dispatch and recover accepted results without waiting on a dead activity. Use the same path for orphaned work after checking Temporal liveness. Keep the existing stop response deadline. If recovery outlasts the request, let durable finalization finish. Skip new paid media on a user stop.

### 8. Explain scope and preserve safe diagnostics

Share additive coverage fields, plain text and permission checks through contracts, API, core and both platform adapters. Use the existing coverage area and Inspection log, including accessible labels and pagination. For example, “Carl read 82 of 85 files. Three files didn’t fit.” Keep “Audit log” as the heading on both platforms and “Audit log pages” as the pagination label. Emails, docs and MCP descriptions use the same list title. Components, types, copy keys, routes, tests and spec headings keep the Inspection log name. The heading names the history and makes no promise about the scope of the read. Use “Static checks did not finish” when the static stage is incomplete. Keep the Binder and its note counts. No additional alert or dialog.

At the inbound interceptor in `temporalWorkers.ts`, capture each failed attempt once before rethrowing. Cover worker loss through observed Temporal timeout failures. Deduplicate by execution, activity and attempt outside exported fields. Keep general throttles for other errors. Extend `monitoring.ts` and `telemetryPrivacy.ts` with approved application message templates and build-known CarlNotes source filenames and functions. Retain safe text around redacted values. Replace untrusted messages with safe operation details. Never trust a path prefix in external error text. Exclude local directories, repository data, secrets, prompt text, arbitrary SDK fields and source context at final serialization. Enable structured worker Logs with existing production gates and trace linkage.

Record transmitted encrypted bytes and elapsed milliseconds per save, latest and maximum step lag, failures, and counts by bounded partial reason. Track attempts separately from publication. Reuse existing success, stop, report, log and podcast events. Document fields, ownership and tests in `apps/docs/telemetry-coverage.md`.

### 9. Retry every external boundary

Use `runWithRetries` in `packages/server/retry.ts` for all external calls. Keep retries in activities, outside replayable workflow code. Reuse `toJitteredBackoffMs`, pass the caller's signal and limit waits to the remaining deadline. Count retries at the boundary that actually retries. Prevent nested SDK, helper and activity retries from multiplying per-item attempts.

| Boundary | Policy and recovery |
| --- | --- |
| Postgres | Wrap every Inspection activity query, including progress, tool measurements, ownership, holds and publication. Retry connection failures and terminations, serialization failures and deadlocks. Retry the whole failed transaction with a new handle. Use the storage retry window of about 60 seconds bounded by activity time, starting at 250 ms with exponential backoff and jitter. Reject constraints and invalid input immediately. |
| GitHub and package registries | Cover pin, tree, archive, file reads and each lookup. Allow five attempts for network failures, 5xx and genuine rate limits. Respect Retry-After seconds or dates as a minimum. A denied credential gets no retry. Reopen streams at the same commit. |
| Object storage | Use decision 6 for every remote operation, including its total deadline. |
| Model services | Keep `modelCallRetry.ts`, which already uses the shared runner. Preserve its per-call deadlines and rejection rules. Propagate classified exhaustion to the workflow. |
| Other dependencies | Apply the shared runner to transient context, proxy, reservation, notification and media calls. Keep delivery and dispatch identities stable. Do not recursively retry the observer from its own retry callback. |

On exhaustion, record the gap and advance unrelated work. A required charge or publication transaction cannot be skipped safely. Stop new spending, keep the pending result and retry persistence through durable work. Reconcile unknown commits by identity before another write or external dispatch. Never convert a database outage into an empty successful read.

### 10. Pause the whole Inspection during a sustained model outage

Choose three consecutive **logical steps** whose transient call retries exhausted. Separate physical attempts would trigger too early. Track the streak across subject transitions and activity attempts. Include provider or LiteLLM outages, network interruption and owner-key rate limits. Reset on a successful call. Treat revocation, invalid input, an unresolved invoice and exhaustion of the Budget separately. Never fall back to another payer.

Fence all new billable dispatches for that Inspection, including concurrent, auxiliary and downstream work. Settle in-flight receipts. Save progress, flush the latest checkpoint and return a bounded suspension result with the pending step and first wait time. The workflow releases the activity slot. Persist one deadline using `INSPECTION_OUTAGE_LIMIT_MS` of one hour. Schedule durable Temporal timers with deterministic backoff from 30 seconds to five minutes. Honor a longer rate-limit reset, cap at the deadline and preserve elapsed time through restarts. Keep holds renewed. Exclude timer time from active pass time and allow for it in the reaper deadline.

Check for recovery through short, non-billable availability checks, rate-limit reset information or verified provider status. When the route offers no free check, resume exactly one pending real step after each wait. A confirmed failed call costs nothing and schedules the next wait. A success commits that step once and clears the pause. Never buy a synthetic probe. On recovery revalidate access, payer, Budget and receipts. Resume unfinished work from private Postgres records and any valid checkpoint. Revisit skipped outage work, clearing recovered gaps. On expiry skip remaining paid work, publish a partial report with the outage reason and avoid paid enrichment. A Budget stop takes precedence and keeps its own ending. A stop during the wait finalizes immediately.

Keep the timed pause separate from `inspectionProviderRecovery.ts` so a sweep cannot race the timer. Preserve the owner's key requirements and any unresolved liability. Permanent provider loss ends further dispatch and publishes the available report. Do not wait indefinitely for a key to change.

### 11. Protect each deploy and prove the old path

Capture a history of the current `runInspectionWorkflow` at `215ebd39` using local fixtures before editing it. Add the sanitized recording under `apps/worker/workflows/replayHistories/` and register it in `workflowReplays.test.ts`. At workflow entry, use `patched("inspection-partial-reports")` following `FIELD_NOTES_PATCH`. Route every changed command, activity contract, timer, child, cancellation and failure path through the new branch. Preserve the prior command sequence, activity names, existing patch checks and legacy result interpretation for active histories. Keep activity implementations compatible with old inputs. Replay without external effects and exercise fresh histories separately.

### 12. Inject faults only under explicit test or development settings

Use one optional `INSPECTION_FAULT_RATES` setting in `packages/server/inspectionSettings.ts` with independent storage, Postgres and model probabilities in [0, 1]. Reject malformed or unknown entries. In production, any presence, including empty or zero, aborts worker startup before polling. Check all queue groups in `apps/worker/temporal.ts`. Require an explicit test or development environment elsewhere. Never enable injection through a request, Topic or workflow input.

Inject transient failures per physical attempt inside the shared retry boundary and only in scoped Inspection work. Keep the random source out of workflow replay. Use seeded draws, deterministic time and fake providers in tests. Assert that each boundary actually failed at least once per kind with all rates set to 5%. Separately force failures before a commit, after commit before acknowledgement and after a finding is accepted with no checkpoint. Exercise the whole workflow and real transaction constraints in an isolated test database without paid model calls.

### 13. Emit one alertable terminal event

Record one notification intent with the terminal transaction, keyed internally by Inspection and outcome. Send one Sentry event for a failed Inspection or a succeeded report partial because of an error. Include a bounded primary reason, inspection kind and actual dollars spent by this Inspection across payers, excluding inherited Budget and released holds. Count each additional reason in metrics. Reuse a stable event identity on retry and keep attempts separate. Exclude ordinary Budget, size and deliberate stop endings alone. Track actual retries by boundary and accumulated outage wait milliseconds on the Inspection and trace. Replay cannot increment a previous observation.

### 14. Make the rules discoverable

During implementation add `packages/pipeline/inspections/AGENTS.md` beside the shared finder. Link it from `packages/pipeline/AGENTS.md` and update the project domain-model skill alongside the existing Inspection entry. Put the same rules in both places.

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

### 15. Keep comparable scores stable

Read the overall score, README badge and trend from the latest complete graded Inspection. A partial read contributes no trend point and changes none of those values, even if it finds more issues. With no complete read show no score or trend and use the ungraded badge. Keep the current issues, inspected scope and gaps visible independently. The next complete read replaces the score and compares against the previous complete one.

### 16. Name the shared widget dialog for its Topic

Use **Add Widget** in both share menus. The shared dialog uses the Topic’s `inspectionKind` to choose **Inspection Widget** or **Topic Widget**. The same rule handles an unfamiliar Inspection kind and an older response without that field. Keep the embed URL, clipboard formats, telemetry, and sharing permissions unchanged.

### 17. Keep Follow at the top right at every width

Render one **Follow** link at the right of the CarlNotes row in the embedded card and both previews. Align the linked name with the top of the image. Start the description just below the name. Float the image inside a self-contained header so the remaining lines wrap back to the left once they clear the image. Keep the full description and start the findings below both the text and the image. This replaces the initial narrow-only placement and keeps the same focused link when the frame changes width. The widget supplies the visitor action to the shell. Use the page header’s text flow and existing image link in the widget. The MCP topic header keeps its signed-in subscription control. Keep the same destination, referral tag and click event. A missing or unavailable Topic has no Follow action.

## Risks / Trade-offs

- Extra database writes → Persist small deltas with receipts, compact after publication, measure overhead and expire recovery data.
- Concurrent retry, stop and sweep → Lock in Topic-first order, reject stale generations and reconcile a single publication marker.
- Partial results overstating coverage → Keep unresolved subjects ungraded. Show gaps independently of counts and keep the prior baseline.
- A newly added step escaping tests → Compare the actual workflow stages and executable steps against the fault matrix. Fail on missing rows, including kind-specific branches.

## Migration Plan

1. Capture the required findings evaluation before changing the pass. Add nullable storage, encrypted fields, cleanup and tolerant reads first. Preserve legacy rows and historical reasons.
   On an existing database, run the migration job once from a disposable build with its journal limited to 0238, build the pending report index concurrently outside the migration transaction, and verify the index before 0239 and worker rollout. Follow [deployment](../../../apps/docs/deployment.md). The idempotent migration also builds the index for new databases.
2. Deploy compatible activities and workers before starting the new workflow path. Use a Temporal patch for changed commands and activity results. Replay earlier histories and keep legacy data readable.
3. Enable new starts, verify selection and billing with fixtures and watch recovery, lag, duplicate delivery and partial reasons. Recheck existing size pauses safely.
4. For rollback, stop new-path admission and drain or route existing histories to compatible workers. Keep additive schema, receipts, old key readers and published reports. Never reverse charges or resend accepted mail.

## Verification record

The two December 16 runs before the attribution fix used the same seven locked repositories. Both found 38 of 39 planted issues with zero clean symbols flagged and two unlabelled findings. Both scored 96 of 97 labels overall and fell below the independent Worker reliability threshold. In both runs Carl described the lost rendering work at `src/render.js` in `startRender`. The expected fingerprint points to the deployment in `src/release.yaml`. The second unlabelled finding was in the Security fixture. The labels and grading criteria are unchanged.

| Measurement | Baseline | Before review |
| --- | ---: | ---: |
| Performance, Quality and Security | 10/10 each | 10/10 each |
| Model calls | 6/6 | 6/6 |
| Worker deploys | 2/3 | 2/3 |
| Fix effort matches | 25/38 | 27/38 |
| Model cost | $15.23 | $14.99 |

The local Temporal check stopped the first worker after the finding pass and let a compatible worker finish the existing history. It observed one pass, comparison, publication, recording and email. The replacement replayed both the new history and the pre-change history. This exercises the drain procedure in the migration plan.

The isolated Postgres checks used the generated migration and real Drizzle transactions with simulated model and storage failures. Coverage included a commit followed by a lost reply, two paid steps with all uploads unavailable, the named legacy Performance checkpoint, all four kinds under simultaneous faults and both payers at the settlement deadline. The historical recovery fixture uses the `215ebd3` prefix and $32.07. The production Inspection was left untouched.

## Adversarial review

The review started from the staged change against `215ebd39`. Each confirmed defect below has a regression that failed before the correction. The finding evaluation keeps the locked repositories, labels, scoring, pass thresholds and clean controls.

| Suspected defect | Finding and decision |
| --- | --- |
| Worker deployment attributed to a rendering function | Confirmed. The verifier could accept the interrupted worker as the primary site. Ask for the instruction that replaces it. Promote a unique rollout in validated, cited evidence before computing the fingerprint. Keep the worker as supporting evidence and reject ambiguous sites. The regression includes the worker, shutdown settings and release instruction. |
| A function with two independent database problems loses one label | Confirmed by the first post-fix evaluation. All five worker controls passed but the unbounded collection read was omitted when the same function also performed a per-row lookup. Prompt version 19 asks Carl to check result cardinality and repeated work separately, confirm the caller’s bounds and use a different focus line for each mechanism. Keep the labelled unique-key and eager-loading counterexamples unchanged. |
| One invoice counted under two attempt IDs | Confirmed for platform spend. Deduplicating the provider measurement still left a second cursor debit. Return the settlement decision to the step transaction and charge only a first, confirmed invoice. Keep both distinct verified findings. |
| A late receipt only credits a closed run | Confirmed. An invoice reconciled while its row was running could leave the cost at zero. Credit separate settlements under the row lock. Finder turns settled with their cursor retain the atomic charge and finding write. |
| Worker loss after a paid recheck and before a cursor write | Confirmed. Persist validated structured results and their receipts in one transaction. Hash the model, role and request shape, store only the encrypted parsed result, stop reason and cost, and exclude this debit from the enclosing step. Reuse it on an identical request in the authorized resume chain. Keep raw requests, provider responses and parser messages out of the ledger. |
| A previously settled turn is repeated after a lost response | Confirmed. Check pending and successful dispatches in the eligible ancestry, including a paid finder ordinal that has no surviving cursor. Keep unknown outcomes fenced. The reaper publishes recorded spend at the deadline. A later receipt cannot publish or deliver again. |
| Lost acknowledgement or concurrent writers | The token and revision fence held in the duplicate-commit and competing writer tests. Reuse exactly that token on a final drain. A different writer cannot claim it. The Topic lock and publication marker keep one public copy per fingerprint. |
| A database interruption lasts beyond the ordinary retry budget | Confirmed at 90 seconds. Stop dispatch after the bounded attempt. The final drain can finish the single outstanding transaction with its original token, reports and provider receipt. Do not repeat the provider call or multiply the request retry budget. |
| Lost checkpoint or ten-minute object outage | No missing accepted fingerprint in the interruption and virtual-clock tests. Recover the cursor and reports from Postgres. The cache supplies compatible conversation messages only. A verified turn is acknowledged after the transaction commits. |
| A late failure discards a free but useful read | Confirmed for completed and partly covered reads with zero findings. Lock the Inspection and inspect coverage, package rows, private reports, both ledgers and pending calls before allowing failure. Retain the legacy path for pre-patch rows. |
| A delayed stage spends during recording | Confirmed for architecture, rechecks and guidance. Restrict new dispatches after publication to Field Notes, titles, ranks and the recording roles. |
| A stale stop changes a newer report | Confirmed. A gap could be written before the comparison checked its revision. Merge final omissions under the same lock as the report, decide which judgments are supported there and count the merged reasons in the same update. A losing writer cannot add a stop reason. |
| Stop or reaper wins twice, or takes over active recording | Confirmed for an existing success, including a paused workflow with released mail. Only the transaction that publishes an interruption records the private interruption marker. Require that marker before closing recording or releasing its reservation. The ordinary workflow owns the other cases. |
| Replayed mail release calls the sender again | Confirmed at dispatch. Serialize release through a renewable database lease, check the persisted decision and skip acknowledged mail. Retain the provider key, recipient ledger, access checks and sweep retry for a lost delivery response. |
| Private evidence exposed before publication | No public query of the private report or step tables was found. The API, MCP, Fix Prompts and shared copies read published rows. The report and its findings become visible together. Mail and media use the successful report. The database test checks ciphertext and zero public findings before the write. |
| Post-pass reads require object storage | No such dependency found on the patched path. Rechecks, comparison and media use private pages and the cursor. Field Notes and script readers have no finding-pass heartbeat and skip the conversation cache. The old workflow retains its snapshot reader. |
| Sensitive content in telemetry or Temporal history | The SDK could log raw activity failures before the encrypted failure converter ran. Rebuild Inspection failures at the worker boundary with bounded labels and only required shutdown details. Retain cancellation, archive limits and retry semantics. Check the actual interceptor with a private path and nested cause. The encrypted converter, numeric heartbeats, telemetry allowlists and aggregate retry measurements remain in place. |
| Replay changes an in-flight command | The legacy sequence stays behind `patched("inspection-partial-reports")`. Proxy construction schedules no command. The recorded pre-change history and the workflow tests replay successfully. |
| Nested or unsafe retries | Reviewed storage, Drizzle, GitHub, registries, model adapters and mail. A transaction owns its connected statements. Only standalone statements use the pool wrapper. Model retries own physical requests with SDK retries off. Unknown dispatches cannot be repeated. Mail uses a stable provider key. |
| Outage timer and reaper race | The provider sweep excludes durable runs. The workflow owns the timed pause. Tests cover ten minutes without spend, one-hour expiry, stop and the Budget ending. The final reaper can resolve pending work without an active worker. |
| Partial results change the score | Complete reads remain the source for comparable scores, badge and trend. Preserve unjudged issues and show coverage for this report even if there is no prior score. |
| Migration breaks older data | Reviewed the Drizzle schema delta and applied migrations on disposable Postgres. The new tables have parent keys, and added fields are nullable or have defaults. The disposable database catalog confirmed eight nullable or defaulted columns, one primary key and two foreign keys on each private table. Null revision identifies pre-patch rows. Checked a legacy failed read and its old encrypted object, including rejected foreign IDs, selections, payers and stops. No production data was changed. |

### Review before manual approval

| Suspected defect | Finding and decision |
| --- | --- |
| Recording loses its remaining customer allowance when the report succeeds. | Confirmed. Hold the allowance while recording still needs it. Release it on completion, skip or timeout. |
| A report email retry reuses recipients after permissions change. | Confirmed. Reload access and the subscribed addresses before each attempt, retain the delivery identity and remember the accepted recipients. |
| Generated delimiters make an identical recheck look like new work. | Confirmed. Normalize the generated delimiters in the identity hash only. Preserve the provider request and distinguish a change to the evidence. |
| A lost commit acknowledgement repeats a debit. | Confirmed for unkeyed legacy charges and episode costs. Assign the debit identity before the transaction. Claim each episode charge under lock before adding its cost. |
| Retrying an episode script spends twice or one pending chapter blocks another. | Confirmed. Store each parsed or rejected draft with its charge by episode, chapter and attempt. Keep independent chapters separate and block a duplicate pending call. |
| An older checkpoint revision remains in storage. | Confirmed. Queue deletion only after a newer revision has replaced it. Keep the current revision for recovery. |
| A stalled response escapes the retry deadline or a cold price lookup bypasses the outage path. | Confirmed. Propagate the remaining deadline to remote reads and include the pricing request in model recovery. |
| An unreachable recipient blocks later reports. | Confirmed with 101 reports. Page through pending deliveries by immutable Inspection id, including active media. Keep email retries from moving the recording deadline. |
| A log page decrypts full omitted file lists. | Confirmed. Read published reason flags in the Inspection log. Return omitted paths only on the authorized report page. Use one page size and skip groups outside the page. |
| Encrypted evidence pages require a round trip per page. | Confirmed. Write small batches and keep the same keys so a completed batch can be retried safely. |
| Changing the widget title changes what can be shared. | Ruled out. Only the dialog title reads the Topic type. Public, private, invite and post actions keep their existing permissions. |

### Findings from the second review and external reviewers

| Question | Evidence and decision |
| --- | --- |
| Could a rerun import progress for an incremental read? | Yes. Restrict automatic recovery to a Full read at the same pin. Retain the older checkpoint reader and the authorized predecessor chain. |
| Can a second completion overwrite elapsed recording time? | Yes. Preserve the original duration on a repeated transition to done. |
| Can an acknowledged debit lose a context gap or an oversized selection lose its warning? | Yes. Store the gap with the charge and return the omitted file count on the saved selection. Use the shared explanation on both clients. |
| Could a refused connection on a customer key hold an unpaid step? | Yes. Retry connection refusal and name resolution errors before dispatch. Keep a hold when the request might have reached the provider. |
| Does the outage timer measure queue lag or count a wait twice? | The old total could include both. Accumulate the durable waits once, carry the total through comparison and retain the greatest reported total on replay. |
| Can a large MCP response exceed its limit despite paging? | Yes. Bound the entire response at 40,000 characters and shorten oversized action details. Keep the former `upgrade_action_id` argument as a compatibility alias. |
| Could a workflow branch call a removed email helper? | Yes. Use the same report delivery helper on the recording path. Cover both release outcomes in the workflow tests. |
| Did the Share dialog explain restricted access on both platforms? | No. Share the private repository and locked visibility explanations. Test the disabled Add Widget action and each widget title. |
| Do repeated labels produce duplicate React keys? | Ruled out for the stored data. Coverage merges by reason and deduplicates paths. The log renders one flag per distinct reason. |
| Does disabling SDK retries remove retries for episode drafts? | No. The script client uses the Inspection fetch adapter. A test returns two 503s, then a draft. It measures three HTTP requests and two retries. |
| Can the planner call an unread file deleted? | Yes. Check the pinned tree before counting deletions or matching renames. An unread file is a coverage gap. |
| Can a size limit throw out successful parser batches? | Yes. Reuse the smaller maps, resolve imports against all readable paths and compute the canonical digest and caller lists once. |
| Could the ordinary migration job apply both migrations before the concurrent build? | Yes. Limit the journal in a disposable build only. Verify the index and use the intact release build for the second job. |
| Is a validated result lost while usage is pending? | Yes. Save the encrypted output while keeping the original reservation. A later receipt settles once. The existing deadline still bounds the wait. |
| Can a stalled body or native storage call outlive the wait budget? | Yes. Bind every pull to its new signal, cancel the active reader and bound the wait even when the native request cannot be cancelled. Propagate the attempt signal to streamed file transfers. |
| Can a receipt write failure trigger another paid dispatch? | Yes. A connection reset produced five calls in the regression test. Keep exhausted database errors out of the provider retry classifier. Leave the original dispatch available for settlement. |
| Could failed mail during recording starve report 101 or let the sweep close a renewed episode? | Yes. Visit each eligible id once per sweep and check the media stage and stale timestamp again in the closing update before releasing the hold. |
| Could concurrent commits mix the cursor and a newer finding? | Yes. Use one read-only repeatable-read transaction for both tables. |
| Could retrying a clip upload repeat speech while recording only one debit? | Yes. Reserve a dispatch per clip. Persist the encrypted audio with its episode debit and retry the upload from that record. Clear the temporary bytes after acknowledgement. Only a confirmed rejection frees the claim for another dispatch. |

### Further recovery checks

| Suspected fault | Decision and evidence |
| --- | --- |
| The finder sees an expired deadline or counts a pause twice | The finder reads the same cached pass. Consume the pause on its first read, extend any existing deadline once and clear the timestamp. A second load after a committed step leaves the deadline alone. |
| A stale pin prevents the next commit | Confirmed. Start from the revision restored from Postgres. The regression loses the object, loads revision two with a revision-one pin and saves the next step. |
| A broken storage stream skips the retry | Ruled out. A local server dropped an 8,192-byte response halfway through. The second GET used the original validator and resumed at byte 4,096. Both halves arrived once. |
| A receipt wins a race with its validated result | Confirmed. Lock and check the logical call identity, reuse the settled amount and insert the missing private result without another debit. The test delivers the receipt first. |
| Late script usage misses the episode | Confirmed. Resolve the owning episode from the draft key and apply usage under the receipt lock. Concurrent late receipts charge the episode once and leave the Inspection cost unchanged. |
| GitHub service failures abort the read | Confirmed. Keep the HTTP status after retries so an exhausted 503 becomes a coverage gap. Cancellation keeps its own behavior. |
| An old error ending masquerades as a Budget stop | Confirmed. Set the legacy flag only for an actual Budget stop. The Full retry test now selects the error-partial predecessor. |
| A retry pays again for field notes | Ruled out for the durable path. A saved step skips generation. Before that step commits, the schema client reuses the validated result. Tests discard the first local response for both field notes and rechecks and observe one request for identical inputs. |
| A lost email response blocks later recipients or sends a duplicate | Confirmed with 101 readers and again when two readers become one. Retain the original endpoint and key, plus the first eligible offsets and a message digest. Recheck permissions on every attempt. Reconcile a changed request only for the specific key-reuse response described in [Resend’s idempotency guidance](https://resend.com/docs/dashboard/emails/idempotency-keys). A busy key still retries, and a generic conflict never proves acceptance. |
| A long database outage strands a paid speech response | Confirmed. If settlement exhausts the Postgres window, buffer the encrypted clip and amount under the original dispatch in Redis for up to one hour. Verify the identity and commit to Postgres before deleting the buffer. If the buffer cannot be verified, retry persistence directly. The regression then loses an upload and still observes one synthesis and one episode debit. This is temporary recovery for recording only. Finding evidence and result pages remain in Postgres. |

### Review after the outage campaign

| Suspected fault | Decision and evidence |
| --- | --- |
| A parser failure loses a paid receipt | Confirmed with a successful response followed by a thrown parser error. The result and script helpers settle the completed receipt before propagating the error. They cache no invalid response. |
| A failed legacy upload charges again | Confirmed. Use the pass step, subject, partition, architecture, recheck count and guidance cursor for a stable claim in the same transaction as the charge. The test reconstructs the store between uploads. |
| A subscriber loses access while waiting for the email slot | Confirmed. Take the shared slot before checking subscribers and visibility, then post once. Other email kinds still acquire their own slot at send time. |
| A final batch failure makes unsent mail ineligible | Ruled out. The delivery transaction marks sent only after every batch succeeds. A rejection leaves report or episode pending for the next sweep. The accepted-recipient ledger skips earlier batches. |
| A claim commits before a worker receives permission to send speech | Confirmed. Separate reservation from dispatch permission. A fresh attempt can claim an unissued reservation. Check the episode again under lock and let only one attempt dispatch. An uncertain outcome after authorization remains fenced, even if that sacrifices the optional episode. |
| Retrying an ambiguous speech error can spend twice | Confirmed with an HTTP 503. Keep any unconfirmed dispatch fenced, including network errors and timeouts. Release only confirmed rejections such as HTTP 429. A report remains available when the clip cannot be recovered. |
| A blocked database call outlives the activity | Confirmed. Enforce the remaining window while the query is in flight and check cancellation before committing a late transaction. Apply a transaction-local lock timeout during speech settlement so paid audio can reach the recovery buffer. |
| The activity can return a revision before the final drain | Ruled out for a successful step. The store awaits the Postgres commit before advancing the revision. The queued write uploads a cache copy. Failed database commits throw, and an interrupted write drains before the activity retries. |
| A resumed pass can silently inherit an incomplete snapshot | Ruled out. Missing paths are recorded under the reader reason before saving the private pages. They keep the publication partial. The same attempt lineage uses that fixed input. A new Full read can load its own pinned input. |
| Promoting a rollout splits a worker finding’s history | Confirmed. Retain the prior identity only when the verified report cites a line in one matching worker range, with no competing report. Preserve the new primary location. Multiple workers, overlapping releases and unmatched lines stay separate. |
| The coverage retry hint can loop after a newer publication | Confirmed. Both clients direct the reader to refresh the report. Cross-report pages remain rejected. |
| Report access and generated-file exclusions are unclear | Confirmed. Explain how to open an ungraded report. List the excluded generated folders and filename patterns and distinguish the eligible files ranked last. |
| The fallback order and MCP action assertions are too weak | Added both required workflow markers before comparing the order, a mismatched current action ID alongside the legacy alias, and imperative test comments. The comment-count check had passed before the extra comments. |

### Review of resume, finding identity and recording cleanup

| Suspected fault | Decision and evidence |
| --- | --- |
| Reusing the attempt id during a reservation retry allows a second model call | Ruled out. Each invocation of `sendAttempt` creates a fresh physical id with `toAttempt`. Only the database acknowledgement can repeat under that id before dispatch. Another dispatch has a new id and must pass the pending and completed step checks. |
| A missing predecessor checkpoint creates a second debit | Ruled out. Keep `resumedFrom` and the inherited Budget even without a conversation. They preserve the prior step claims and limit remaining spend. The missing-cursor regression checks that a settled step cannot dispatch again. No inherited amount enters the new cost. |
| A stale pin rewrites restored findings and leaves the last upload uncollected | Confirmed. Seed the comparison from this Inspection’s committed rows, and remember its compatible uploaded revision. Resume from an older pin and check that the next write leaves the finding revisions alone and queues the previous upload for cleanup. Import a predecessor’s rows once under the new id. |
| A predecessor id survives in the new checkpoint | Ruled out. The progress commit and the queued cache entry both overwrite the id with that of the current Inspection. |
| A missing payload becomes a false result | Ruled out. A marker-only step uses true to record completion. Callers that need a structured result store the result object. Replaying the context charge with a different payload retains the first one. The added assertion also rejects a late debit after closing. |
| Durable checkpoint, flush, Budget and result tests are missing | The isolated suites cover durable writes, cache pruning, a lost transaction, deadline resumption, legacy partial status and Budget inheritance. Added direct reads of the original payload and the rejected late step. |
| A renamed worker and its rollout both claim one historical row | Confirmed in both input orders. Reserve exact matches first, then uniquely cited rollout history, then unclaimed symbol matches. A losing report keeps its own fingerprint. Two ambiguous citations remain separate. |
| A stale media close loses its cleanup after committing done | Confirmed. Commit a private cleanup marker with the conditional stage update. A sweep retries release and episode closure only for an abandoned recording or its outstanding marker. Clear the marker after both effects finish. A fresh recording wins the stale check. |
| Closing an episode loses a buffered speech charge | Confirmed before and after cancellation. The sweep reconciles recent unpaid clip dispatches against their encrypted recovery copies, even on a closed episode. Lock the original episode and dispatch before accounting. Keep playable bytes only while recording. A second sweep leaves the debit unchanged. |
| Rate limiting permanently blocks a speech clip | Confirmed. An explicit HTTP 429 permits a fresh attempt. A timeout, connection loss, 5xx or unreadable success still fences the issued request. The regression retries 429, recovers a paid clip after database and upload failures and blocks a second dispatch on 503. |
| Same-commit guidance and dialog titles differ between specifications | Confirmed. Explain Full reads, error recovery and fresh starts in the guide scenario. Name both widget dialogs by Topic type in the share menu requirement and scenario. |

### Follow-up review of publication and retry boundaries

| Suspected fault | Decision and evidence |
| --- | --- |
| Publication reads stale package coverage or allows a late write | Confirmed with a metadata write between the pin lookup and the publication transaction. Read the package result under the report lock and merge a package gap before grading. Reject later saves after publication or closure. The isolated test checks both sides of the race. |
| A failed combined read can send all subjects to its individual fallback | Confirmed by the first two requests. Use one session scope for the task, continuation, budget and dispatch. The first individual prompt receives only its own subject. |
| Missing repository metadata or README does not record a context gap | Confirmed for each branch. Forward the gap handler into both independent reads. Keep the homepage or repository links that the sibling returned. |
| An extensionless README displaces production code | Confirmed. Use the same README predicate for eligibility and ranking. Both tree orders select source before documentation. |
| A cited release file inherits another release’s identity | Confirmed. Verify worker lines alongside rollout attribution, carry their locations privately for matching and strip those hints before writing public fields. Only a verified worker location can transfer history. A stored range has two required bounds. The in-memory matcher also accepts a single start line as a one-line range. |
| An issued speech clip stays retryable after an unknown authorization outcome | Confirmed that an ordinary exception left the chapter retryable until its deadline. An acknowledgement retry of the same transaction retains the id. After that, recover an existing response or end the clip as a non-retryable speech failure. A fresh dispatch could spend twice. A commit followed by a lost acknowledgement and a 503 both preserve the fence. The report remains available. |
| An incomplete optional recheck becomes a paid reusable result | Ruled out. The result context starts without a completed attempt and the dispatcher sets it only on a successful response. A 5xx or rejected request cannot save that marker. A paid refusal keeps its receipt. |
| Status invalidation blocks the visitor cache on a Redis disconnect | Ruled out for the reported network failure. The command wrapper returns null after a connection failure, timeout or command rejection. It lets the visitor invalidation continue. |
| Storage cancellation tests can finish without observing an abort | Strengthened the range and header deadline tests to inspect the actual fetch signal. Both were already cancelled. |
| Retry jitter ignores the test generator | Confirmed across eight boundaries. Use the supplied generator first, then the scoped generator, then the ordinary source of randomness. The tests check two jitter draws before success. |
| A private repository with a live grant pauses | The guide scenario was too broad. Pause only if access was lost. Private repositories with a valid grant remain available. |
| A missing router state crashes a widget | Ruled out. The widget supplies children, so the outlet branch never runs. The host route uses the router’s initialized state. Direct navigation and the MCP browser suite exercise both paths. |
| Coverage pagination callback naming | Renamed the local handler to `handleOpenCoveragePage` and kept the existing `onOpen` prop. |
| Two responsive links, a centered title and clipped description | Replaced both positions with a single link in the upper-right corner and a wrapping header. Checked top alignment, keyboard focus while resizing, long text flowing under the image, omitted descriptions, absent Topics, both themes and the native WebView. |

### Review of the final test run and naming

| Suspected fault | Decision and evidence |
| --- | --- |
| Three comparison tests lose the commit and throw | Confirmed in the fixture. Return the four pin columns in order and return package coverage alongside the counts in the locked read. All four comparison tests pass in isolation. |
| Security seed 27 stalls after five injected failures in the third turn | Reproduced with the shared test clock. The two existing charges survived. Keep eight concurrent workflows and let only one result waiter advance the virtual clock at a time. Check that the seed triggers a second activity attempt, publishes all fingerprints once and spends exactly six dollars. Production retries are unchanged. |
| A missing predecessor cursor should discard the earlier spend | Ruled out again. The predecessor identifies paid steps and caps remaining spend even if no conversation survives. Linking the two rows adds no new charge. |
| A missing router state breaks the widget | Ruled out again. The widget supplies its own children. The host router initializes history state before rendering the outlet. |
| Stop and success events appear together | Intentional. A stop after spend records the owner’s action and the report’s successful publication independently. The isolated publication test expects both events in order. |
| Summary comments divide the imports | Confirmed. Moved the module summaries before the imports and aligned the report summaries with the grade and coverage reads. |
| HTTP 408 and a late retry bypass the model bounds | Confirmed on the proxy and the owner’s provider. Retry an explicit 408, keep an ambiguous transport outcome pending, and enforce the deadline on wake and again after reservation. Release the hold for a request that never left. |
| Global kubectl options hide a release | Confirmed with a namespace and with a context and quoted namespace. Use one command check for the candidate and the verified citation. Keep a read of a path containing apply out of the report. |
| Invalid telemetry turns missing observations into zero or throws | Confirmed for storage breadcrumbs and measurements. Retain finite numbers including zero, plus the explicit network status, without converting untrusted values. |
| Duplicate results across a rerun chain have no stable winner | Confirmed with a three-Inspection fixture. Prefer this Inspection, then the nearest linked predecessor. Use the same cycle-safe ancestry for the dispatch check. The fixture covers both stored payloads independently of the timing of late receipts. |
| Partial reads leave stale coverage markers | Confirmed when a file leaves and then rejoins the selection. Update file coverage independently, keeping the recheck requirement for status and counts. A missing comparison still changes no unchecked finding. |
| An estimate would require creation permission | Confirmed in the specification. Match the tested dialog policy for a signed-in reader with repository access. Keep the permission for Security previews, MCP creation previews and every start through the creation dialog. |
| Recording could use the original review reservation | Ruled out. The durable workflow calls the pause check before scheduling the episode. The activity renews the recording reservation, and a failed check skips recording. |
| A legacy platform dispatch can retry after the response is lost | Confirmed with a connection reset after dispatch. Keep the attempt pending under either activity version, block another paid send and let settlement resolve the hold. A connection refused before dispatch is still safe to retry. |
| A second fallback can reopen a relocated rollout under a second fingerprint | Confirmed. Match the exact release file, type and symbol before considering a unique worker citation. Reserve exact claims first. A repeated publication keeps the original fingerprint. |
| A log entry can become the rollout or its worker evidence | Confirmed for a printed command and for a quoted worker registration. Check executable command positions and strip string literals and comments from worker hints. Keep the registration as supporting evidence only. |
| A quoted option or a forced Compose replacement hides a real rollout | Confirmed for a semicolon within a quoted path and for Compose with forced recreation. Static checks and verification now share the same command matcher. |
| Two steps in one workflow with identical module, type and path should have separate identities | Ruled out by the finding identity contract. One symbol and type in a file have one fingerprint within a kind. Moving a line must preserve its history. Distinct symbols, types and files stay separate. |
| The guide omits lost access after a visibility change | Confirmed. The guide names the private repository and deletion cases and distinguishes a change that preserves access. |
| A watchdog exit can drop complete archive files | Confirmed by interrupting the child before its terminal reply. Forward each validated selected file once over process-local IPC. Keep the first complete copy in memory and try pinned recovery for missing paths. Never cache an incomplete snapshot. |
| A rate limit can exceed the single model wait limit | Confirmed with a 45-second response. Parse the supported proxy and provider headers consistently. Stop the in-call retry when the requested wait exceeds 30 seconds instead of shortening the wait or sending too early. |
| An absent checkpoint should sever rerun ancestry | Ruled out. A lost cursor leaves the previous charges, results and findings valid. Following the eligible predecessor protects paid work. |
| The widget constructor cannot read router state | Ruled out. The router initializes location state and supplies the child before rendering the sharing controls. The widget stories exercise this path. |
| The retry deadline signal disables a later storage attempt | Ruled out. The controller aborts at the overall cutoff. No dispatch may start past that cutoff. The stalled request and timeout tests cover both retry and expiry. |
| The coverage list could keep another report’s pagination | Ruled out. A different immutable coverage ID remounts the list. Repeated reads of the same report preserve the current page. |
| Failure after the provider charges but the parser rejects the result | Ruled out for durable reads. The generation error handler saves the completed receipt. Settlement locks the Inspection and credits its cost before releasing the attempt. Publication and failure both check those ledgers. |
| A delayed rendering transition could restart paid media | Ruled out. The durable workflow starts an episode only after renewing the reservation. The rendering transition follows the child and only waits for an already started film. It cannot initiate a render. A done row rejects the earlier stages. |
| A repeated id could dispatch after settlement | Ruled out. Every physical send creates a new attempt id. Only the reservation transaction can repeat the same id before dispatch. The logical turn guard covers another invocation. |
| Saved workspaces omit the excluded file count | Confirmed for a successful oversized selection. Save and read now return the same optional omitted count. Exact fits and old clients keep their response shape. |
| A deadline test also passed if no retry was scheduled | Strengthened. Require one scheduled sleep, the clock reaching the deadline and only one provider request. |
| Retrying a conditional replacement can return a precondition conflict after a lost acknowledgement | Expected conservative result. The storage call promises a confirmed replacement of the supplied version. A conflict cannot identify which writer won. The rotation runbook counts changed versions as skipped and requires a fresh pass with zero skips and zero rewrites before retiring a key. Do not claim an unconfirmed replacement. |
| A gateway error can hide spend and trigger another dispatch | Confirmed for a lost gateway reply and a metered error. Hold unknown HTTP 500, 502 and 504 outcomes on either payer. Save reported usage even on an error and block another dispatch for the same logical turn, including through a rerun. Definite rejections keep the normal retry path. |
| A rejected stop can release a live hold | Confirmed for a completed or covered free read. Return the result of the locked terminal change. Skip cleanup of the reservation and recording whenever another writer won or progress protects the row. |
| Reusing a line in a worker file can transfer history to a different symbol | Confirmed. Require the verified worker symbol, path and range together. Legacy evidence without a worker symbol cannot establish a cross-file match. Direct release matches still preserve a previously relocated fingerprint. |
| A missing upload can repeat the active subject’s earlier tool calls | Confirmed. Save the current conversation in the encrypted cursor with its step debit. Replace it as the subject changes. Keep per-step rows small and messages out of activity results and heartbeats. Fall back to the exact compatible cache for older cursors. |
| A worker predicate requires an extra group comment | Ruled out. The documented predicate contains a single return statement. The required group checks pass. |
| Compose options hide replacements and dry runs look like rollouts | Confirmed. Skip global Compose switches, reject simulations and refuse printed or simulated primary citations. The regression tests exercise direct and supporting evidence. |
| An ungraded check should display a new label | Declined under the approved report-card specification. It explicitly requires the same muted “Not inspected” row for both reasons. The partial report identifies unfinished work and MCP distinguishes the two reasons. No new customer label was introduced. |
| The failure guard could read ciphertext instead of an active cursor | Ruled out after the focused follow-up. The typed Drizzle selection uses `encryptedJsonCodec.fromDriver` in `packages/db/schema/columns.ts`, which decrypts and parses the payload. Isolated Postgres tests retained both a free completed pass and a covered pass after the losing stop. A second decryption would be incorrect. |

### Fault campaign

Run `apps/worker/workflows/inspectionChaos.integration.test.ts` against the disposable database and a local Temporal test server. Exercise the production workflow, model dispatcher, holds, token receipts, private pages, Drizzle transactions, comparison, publication and delivery decision. Use fake provider responses, archive data, checkpoint transfers, recording, caches and email delivery. No fixture contacts a paid provider. The separate findings evaluation uses the actual development route.

For each of Performance, Quality, Upgrades and Security, run seeds 1–200 with simultaneous 5% storage, database and model faults, then seeds 1–50 at 20%. Mix the kind into each deterministic stream. Run up to eight concurrent workflows on one worker and compare the provider fingerprints, private records, public findings, invoice identities and totals. All 1,000 produced reports and passed 19,025 assertions. The final matrix observed 4,725 Postgres retries, 430 storage retries and 577 model retries. Security seed 27 exercises recovery after exhausting the immediate model retries. Keep every seed in the test matrix and the separate failing interleavings as named regressions.

Kill a dedicated worker process with SIGKILL during the finding pass and rechecks at seeded turns, before the comparison transaction commits, and after publication before acknowledgement. Resume on a fresh worker. Also terminate the abandoned workflow and recover its committed work through the reaper alone. A three-minute harness deadline was too short for the two five-minute comparison timeouts. Allow seven minutes for those tests without changing production policy. All five recoveries passed. Use a virtual clock for the ten-minute storage outage and the 90-second Postgres interruption. The worker kills use real process exits and Temporal activity timeouts.

A separate real-time check used the Drizzle test transport and local storage doubles. It injected 100% storage errors for ten minutes and 100% Postgres errors for the first 90 seconds after the initial write. The ordinary persistence window closed after 54.8 seconds. The final drain recovered the transaction. The test completed in 610.5 seconds with 26 findings, 26 distinct step charges, eight failed checkpoint attempts and zero final checkpoint lag. This complements the isolated Postgres tests with accelerated clocks.

The first additional wall-clock probe matched Bun’s test discovery in the local logs directory. Its temporary encryption key affected eight unrelated tests later in the same process. The probe now restores its environment and runs separately. The clean preflight passed with no encryption changes. The earlier preflight failures from simulated row locks were addressed by providing the new lock read in the reservation, pin and reaper fixtures. The workflow bundle check now recognizes the worker harness by the repository’s test fixture suffix.

### Verification before the final naming and external reviews

| Check | Result |
| --- | --- |
| Repository preflight | `bun run check` passed. The main suite recorded 8,178 passes, 87 skips and zero failures. All 140 MCP view tests and the browser telemetry test passed. |
| Isolated Postgres | 38 tests passed with 789 assertions on the migrated database. |
| Workflow and replay | 34 tests passed with 319 assertions, including `inspection-before-partial-reports.json`. |
| Concurrent and interrupted runs | 1,000 seeded workflows and all five hard-kill recoveries passed. |
| OpenSpec | `openspec validate publish-partial-inspection-reports --strict` passed. |

### Final findings evaluation

The full December 16 run with the bundled version 19 prompt found **39 of 39 planted issues** and passed **97 of 97 graded labels**, with zero flagged clean controls. All six suites passed. The worker deployment finding is on `src/release.yaml` at module scope. The inventory report includes both `nPlusOneQuery` and `unboundedQuery` for the same function. The fixtures, fingerprints and grading rules were unchanged.

| Measurement | Version 18 | Version 19 |
| --- | ---: | ---: |
| Planted issues found | 38/39 | 39/39 |
| Graded labels | 96/97 | 97/97 |
| Worker deployment controls | 5/5 | 5/5 |
| Inventory controls | 6/7 | 7/7 |
| Clean symbols flagged | 0 | 0 |
| Unlabelled findings | 1 | 1 |
| Fix effort matches | 26/38 | 28/39 |
| Model cost | $14.87 | $15.26 |

The additional unlabelled Quality finding concerns the lint script. Effort agreement is tracked separately from detection. Both runs used the development model route and local prompt files. The combined reported spend was $30.13. No prompt was promoted to a hosted environment.
