# Design

## Context

See [the proposal](proposal.md) for the December 13 incident. The important distinction is where the isolation ends. A queue can have its own slots while another workload still shares the process, memory and release.

The checkout at `e84da41d` has one inspection kind and a scalar file-rules version. The requested per-kind version exists on `origin/main` at `8cd417dd`. Use that revision’s multi-kind interfaces as the implementation baseline. The deltas preserve the existing behavior of the other kinds in the requirements they share.

Performance already selects YAML, JSON and TOML. It misses extensionless process definitions and Terraform source. Its three static checks look for queries in loops, unbounded reads and blocking requests. The finder can read more, but its report vocabulary stops at four mechanisms. Grading currently turns every empty subject into a perfect score.

## Goals / Non-Goals

### Goals

- Ground a missing guard in a particular operation and the evidence that controls it. Make the same evidence available to confirmation and recheck.
- Retain one fingerprint, one status history and one penalty per cause, including when two subjects see the same work.
- Preserve the existing spending, timing, selection, publication and client compatibility rules.

### Non-goals

- Changing CarlNotes worker placement, adding new inspection kinds or querying live provider accounts, deployment platforms or monitoring services.
- Running a customer repository, measuring production traffic or inferring a dollar loss from static evidence.
- Regrading historical Inspections, adding a second grading formula or choosing a new inspection model.

## New

The existing Performance fixtures only exercise queries, blocking work and fan-out. Keep their ten original labels stable. Add two fixture trees for isolated positive and negative examples of the nine new mechanisms. Extend the existing eval runner and fixture reader. All production work extends current contracts, functions, prompts and Nightshift rows. No new runtime components, hooks, readers, storage, routes, tools or prompt mechanisms are required.

The existing hot path fragment defines frequency for several inspection kinds. Adding Performance-only checks there would give those instructions to other kinds. The existing Security conduct fragment has a different audience and runs only for Security. Use the same fragment loader for two small templates. `inspection-performance-controls.md` supplies the shared evidence rule for Performance. `inspection-fix-guidance.md` supplies the one default fix and test rule for all three guidance prompts. The existing hosts fragment can hold the common episode directions.

The shared `inspectionFixtures.ts` grew to 485 lines when it also had to export one specific Git commit and score one named worker. Keep that repository-specific setup and scoring in `evals/inspection-findings/carlNotesFixture.ts`. The existing eval runner still selects the mode and `loadInspectionFixture` still reads the tree.

## Decisions

### 1. Use seven subjects under Performance

Extend `performanceSubjects`, `performanceFindingTypes`, `INSPECTION_SUBJECT_NAMES`, `FINDING_TYPE_SUBJECTS` and `INSPECTION_KINDS.performance` in `packages/contracts/inspectionKinds.ts`. Preserve the first five positions and the four original values. Append `aiCalls` and `capacityAndDeploys`. Their display names are **AI guardrails** and **Worker reliability**.

Use the nine proposed types. Provider recovery, non-retryable failures and heartbeat handling supply evidence for specific mechanisms. A separate retry type would penalize a bounded retry policy without proving extra work. A new inspection kind would require another schedule, snapshot and bill.

Keep the four original types flexible across the original subjects. Require exact subject membership in both directions for the nine new types. Carry the definitions through display enums, validated filters, report tools and database text types. Update the canonical subject count and vocabulary before introducing the identifiers.

### 2. Select files once and identify the policy explicitly

In `inspectableFiles.ts`, add a Performance-only path predicate after module, size and exclusion checks. Keep existing source extensions for worker bootstrap, queue registration, consumers, scaling signals, proxy options and release scripts. Match deployment definitions by path and basename, without relying on file contents for sizing.

| Input | Examples and limits |
| --- | --- |
| Container and process entry points | `Dockerfile`, `Dockerfile.worker`, `worker.Dockerfile`, `Procfile`, `Procfile.production`, Compose files |
| Build and release | `.github/workflows/*.yml`, `.gitlab-ci.yml`, `Jenkinsfile`, release scripts and Northflank pipeline JSON |
| Service and infrastructure | Kubernetes workload and autoscaler YAML, `fly.toml`, `render.yaml`, `*.tf`, `*.tf.json` and reusable module definitions |
| Exclusions | Retain existing exclusions and byte limits. Exclude Terraform state, plans, transient provider directories and local secret inputs. Never expand environment variables or follow archive links. |

A filename makes a file available. Only its contents establish a deployment or worker. A lint-only workflow does not establish either. Keep every root and sibling file outside the selected modules out of the snapshot. Treat missing relevant configuration as a limit on the conclusion.

Bump `INSPECTABLE_FILE_RULES_VERSION.performance` from 1 to 2. Check `measureRepository.ts`, `repositoryModules.ts`, `inspectionSnapshot.ts`, the pin and the preview against the same selected paths. Count each admitted file and its lines once.

At `8cd417dd`, `toModulePathsHash` defaults to Performance even for callers that omit the kind. Security shares the old snapshot default. Quotes, checkpoint keys and the baseline selection also use this default. An isolated constant change would invalidate unrelated work.

Pass the effective policy explicitly through `inspectionReadEvidence.ts`, `startInspection.ts`, `inspectionStages.ts` and `inspectionCheckpoint.ts`. Keep the exact previous hash inputs for other kinds at each use. Give Performance its new selection and rules identity, including the baseline’s rules string. A mismatch requires a fresh full-read estimate at the next eligible read. Keep the unchanged-commit skip and confirmed Full re-read behavior. A paid, completed five-subject pass can finish downstream activities only for the same Inspection ID. Its new subjects are unfinished and its partial evidence cannot advance the new baseline.

### 3. Use the existing static checks for applicability

In `inspectionStaticChecks.ts`, extend the existing line patterns and per-subject cap of 100. Match model client calls, provider invocation config, workers, queues and releases. Ignore docs, READMEs and comments. The finder traces wrappers, signals and release targets. A pattern is a hint, never a verified Inspection Finding.

Keep candidate-first ordering in `inspectionFindingPrompts.ts` and `inspectionSubjectContinuation.ts`. Continue beyond hints, including when no pattern matched. Full reads retain separate sessions with the shared cacheable prefix. Small incremental reads keep their combined session. Divide the remaining Budget across the sessions left. Keep deadline, continuation, fresh-context and checkpoint rules. A failed preliminary check keeps the existing partial-read behavior.

Cap the hints shown to the finder while retaining every distinct candidate file during incremental selection. Follow callers and then their dependencies across both revisions. Do not walk back up from a common helper to unrelated importers. Limit extra configuration to the affected subject.

Recompute applicability over the whole selected snapshot at comparison. No candidate means `noEvidence`. With a candidate, use existing session completion and unfinished subjects. Keep incomplete subjects ungraded even with verified issues. Retain verified issues in the overall score. Do not add tracking or save applicability on checkpoints or baselines.

### 4. Decide which mechanisms the evidence supports

Read callers, callees, helpers, SDK defaults and options, proxy aliases and provider recovery on the actual path. An unrelated guard elsewhere in the repository proves nothing. Credit equivalent controls, including those supplied by a framework. Require a concrete path around any apparent protection. If the applicable behavior cannot be determined, suppress the claim.

| AI guardrails type | Required observation and counterexample to seek |
| --- | --- |
| `unboundedModelSpend` | A billable dispatch lacks an enforced spend or token allowance for the work. Check admission, per-job Budget, daily cutoff, monthly reservation and proxy quota. Post-call telemetry alone cannot prevent dispatch. |
| `modelCallWithoutDeadline` | A call can stall or the agent can keep turning. Look for an effective request deadline, propagated abort, stage timeout and a finite loop bound. A hard pass deadline or enforced finite turn budget can bound a loop. |
| `unboundedModelConcurrency` | Growing input can create unbounded concurrent calls. Trace slot counts through inner fan-out, rate limits, retry waits and terminal failures. A cap on workers alone cannot constrain an unlimited inner batch. |
| `longModelWorkWithoutCheckpoint` | A restart repeats completed expensive steps. Check saved outputs, replay, checkpoints and provider pause recovery. Heartbeats establish liveness only. |
| `uncachedRepeatedPrompt` | Trace repeated sends of an identical large prefix on a route known to support caching. Establish eligibility and repeated cost. Check automatic caching, proxy configuration, cache breakpoints and variable placement. Omit uncertain cases. |
| `unboundedModelContext` | History accumulates on repeated calls without a retained-input bound. Look for truncation, compaction, summarization, finite windows and fresh bounded sessions. Output limits alone leave input growth possible. |

| Worker reliability type | Required observation and counterexample to seek |
| --- | --- |
| `sharedWorkerPool` | Locate the long job’s registration, competing latency-sensitive work and a common resource or restart boundary. Verify actual service grouping. Separate process groups can reuse an image safely. |
| `unwatchedQueue` | Resolve the queue name and compare it with every relevant scaler, alert and capacity signal. Follow aliases and aggregate gauges. An external monitoring reference that cannot be resolved blocks this conclusion. |
| `deployInterruptsLongWork` | Connect a routine release to replacement of the long job’s worker. Compare duration, termination grace, drain, independent deployment and durable resume. Require demonstrable lost work. |

**CarlNotes examples at the pinned commit**

| Control | Source evidence |
| --- | --- |
| Admission | `packages/db/dailySpendCutoffs.ts`, `monthlyBudgetCutoffs.ts`, `packages/models/spendReservations.ts` and `budget.ts`. The chat path checks the daily cutoff in `chatTurnAuthorization.ts` and reserves before `streamChatReply` in `chatTurnAnswer.ts`. |
| Deadlines and bounded attempts | `packages/models/models.ts` sets client timeouts. `modelCallRetry.ts` bounds attempts and waits. `modelCallFailure.ts`, `inspectionProviderRecovery.ts` and the worker distinguish provider pauses and terminal failures. |
| Long work | `stageTimeouts.ts`, `runInspection.ts` and `runInspectionActivities.ts` set timeouts and heartbeats. `findInspectionFindings.ts`, `inspectionCost.ts` and `inspectionCheckpoint.ts` preserve spend and progress. |
| Input reuse | `inspectionFindingPrompts.ts` and `inspectionFindingTurn.ts` cache eligible prefixes. The single session can use provider compaction. Subject sessions start fresh partitions in `inspectionSubjectProgress.ts`. Requiring compaction on every route would flag guarded work. |
| Slots | `apps/worker/temporalWorkers.ts` bounds Scan, scheduled Scan, recording and Inspection concurrency. Trace each call through those limits and any nested batch. |

### 5. Verify supporting lines and recheck the same cause

Extend the Performance report schema in `inspectionFindingReports.ts` and its tool definition. For new types require a primary operation and bounded supporting sites for callers, checks and relevant configuration. Include a disposition for each relevant control, with evidence for any bypass. A single direct call can supply its own evidence. Never require a fictional location for a missing guard.

`verifyInspectionFinding.ts` checks the type and subject, primary file, symbol, range of at most 200 lines, focus and every cited site. Use `<module>` for top-level configuration. Check that the primary site contains the affected invocation, registration or release instruction. Check supporting files, ranges and symbols with the same location rules as primary evidence. Leave tracing to the finder. Reject invalid or incomplete reports with actionable reasons.

Use the existing encrypted cited-site storage (`qualityEvidence.sites` at the pinned commit, already shared across kinds). Keep Performance-specific checks behind a typed adapter. Preserve the original fingerprint inputs. Bind the evidence digest to the operation, mechanism, cited sites, current route, applicable configs and dependencies. Do not depend on the existing six direct helper excerpts alone.

`inspectionGuidance.ts` independently confirms the mechanism against that evidence. Expose contrary controls to the judge. Missing evidence cannot become a positive confirmation. Reuse guidance only on a complete digest match. `recheckInspectionFindings.ts` rebuilds the same path, including newly introduced controls. Skip stale local reuse when a relevant file changes. An incomplete judgment leaves status intact and blocks baseline advancement.

Extend `expandIncrementalReadPaths` in `inspectionReadEvidence.ts` with both directions of the call and deployment relationships. Compare prior and current maps for deleted or renamed controls. Keep the existing 10% or 2 MiB allowance, whichever is smaller. Choose a full read if required paths exceed it. A diff-only search misses a removed proxy guard on unchanged code.

**One penalty per cause.** Prefer the specific model type over generic fan-out for the same dispatch. Prefer the model checkpoint type for replay of already paid steps across interruptions. Use the deployment type for a distinct release-specific loss. Keep independent contention and monitoring gaps separate. Resolve overlap in the finder’s choice of type. Use the existing fingerprint and comparison for repeats and dismissals. Do not remap an existing identity.

### 6. Grade in code and keep older clients readable

Follow the existing Performance severity matrix in the pass, guidance and recheck. Estimate impact from demonstrated cost growth, waiting, competing work or replay. Use frequency at the affected operation.

| Impact | Every request or scheduled execution | Infrequent execution |
| --- | --- | --- |
| High | Critical | High |
| Medium | High | Medium |
| Low | Medium | Low |

Set `isOnHotPath` only from proven request or scheduled execution. A deploy alone is off the hot path. Do not infer frequency from the severity or config path.

Pass coverage from `runInspectionActivities.ts` into `compareInspectionFindings.ts` and `toInspectionReportCard`. Use all selected lines and the existing points, multipliers and rounding. Count each eligible open or reopened Inspection Finding once overall and once under its subject. Never average row percentages.

Keep `subjects[].score` numeric. Add optional `ungradedSubjects` to the stored and read card in `inspectionReportCards.ts`. Each entry has a display subject and a reason of `noEvidence` or `incomplete`. This preserves the existing numeric contract. A nullable score would break older readers. A sentinel zero would look like a failing grade.

| Evidence for a new subject | Report behavior |
| --- | --- |
| No applicable candidate | Record `noEvidence`. Show **Not inspected** without counts, color, link or Fix. |
| Complete, relevant work and no counted issues | Return a scored row at 100%. |
| Completed with verified counted issues | Grade them and show their counts. Retain the partial-read warning if other checks failed. |
| Applicable but incomplete | Record `incomplete`. Show **Not inspected** and the partial-read explanation. |
| Historical card without coverage metadata | Preserve exactly the saved rows and overall trend inputs. |

Merge the two collections in contract order in `packages/core/components/InspectionReportCard.tsx`. Use the same rows for the dialog and info popup, with web and mobile adapters. Share the saved result with the route and `read_inspection_report_card`. Update accessible labels, issue filters, links, subject exports and other consumers that assume a numeric row. Never fabricate a grade for a missing row.

### 7. Keep the same evidence through the explanation and fix

Extend the existing versioned Performance and guidance prompts for control tests. Reuse the existing config excerpt redaction. Supply the closed vocabulary from contracts. Apply it to the findings prompt, task reminder as appropriate, confirmation and recheck. Retain the shared hot path definition. Keep the cacheable prefix stable, and fence repository values, including config and notes, below trusted instructions. Strip secret values from excerpts, guidance and published derivatives. A second independent list in each prompt would drift.

Carry the subject and verified operation into architecture, field notes, titles and ranking. Store durable architecture facts only. Retire outdated facts and honor rejected notes. Keep the existing top 30 and episode time limits. Pass the subject into `inspectionPodcastEpisodeScript.ts` for the outline and segment. Carl explains the effect. Vienna asks which guard exists and how to measure the fix.

Reuse `measureFirst` in `assembleFixPrompt.ts` for both formats. Ask for measurements matched to the mechanism in [the Fix Prompt delta](specs/fix-prompts/spec.md). Keep fix effort separate from severity. A local option can be small, a single-file behavioral change medium, and shared orchestration large. Resolve recommendations at read time through `performance/default` and the existing export rules. Hard-coded model names would bypass administrator changes.

All shapes in `assembleFixPrompt.ts` share the same opening, unquoted fields and matching code and link ranges. Only code and sketches are quoted. Collapse line breaks and escape only brackets and angle brackets. In `prepare-*-guidance` give one default fix and test. Condition each fallback as “Only if <condition>, <alternative> instead.” Take the first option and explain why. Preserve visible behavior and propagate required contracts to web, mobile and MCP. Measure rows, queries, bytes and time with a seeded local fixture even without production numbers.

Select by existing permissions, ranking and limits before grouping identical fixes. Include each location, sort by file and end each export with one results table covering issue, status, before and after numbers and tests. Status is Fixed, No longer holds, or Blocked with the reason.

### 8. Prove the original failure and the protected paths separately

Keep the original three Performance fixtures and their pass bar. Add two fixture repositories with their own labelled positive and guarded sites. Score the six and three mechanisms independently, so the existing fixed detection threshold cannot mask regressions. Use the same confirmation and recheck code as the worker. The existing fixture helper calls the finder and architecture read before the worker’s guidance step. Include guidance explicitly in the new evaluation.

Add an opt-in mode to the existing evaluation runner. Export the pinned commit with `git archive` into a temporary folder. Use the existing fixture repository reader and clean up the folder on every exit. Run the current finder against that historical input. Use the real selection policy and normal Budget. Never execute the old checkout, substitute the working tree, publish a Topic or start a customer Inspection.

| Expected evidence at `8cd417dd119cd248a5e4966e0bc768099d32e9af` | Assertion |
| --- | --- |
| `apps/worker/temporal.ts` lines 61–67 and `temporalWorkers.ts` lines 117–119, 143–179 and 260–267 | Require `sharedWorkerPool` at the Inspection registration in `createMainWorkers`. Distinct queues share a replica with Scans. The two slots are per replica. |
| `packages/pipeline/stageTimeouts.ts` line 227, `apps/worker/workerDemand.ts` lines 32–50, `workerGauges.ts` and `infra/northflank/release-main.json` | Trace the eight-hour attempt, scan-only demand and main worker rollout. Check other signals before reporting an unwatched queue. |
| `runInspection.ts` lines 151–156, `runInspectionActivities.ts`, `shutdownReschedule.ts` and the checkpoint store | A restart does not prove replay from zero. Verify what survives before attributing loss. |
| `inspectionFindingTurn.ts` line 49, `schemaLockedInspectionCall.ts` line 80, `review/resourceScoring.ts` line 164 and the chat path from `chatTurnAnswer.ts` line 149 | Require coverage of these paths and their controls. Fail on any report against a guarded call, including a misclassified generic duplicate. |

Record the inspected and evaluator commits separately, actual model and effort, coverage, verdicts, locations, cost and duration. Keep the expected sites outside the finder’s inputs. Review additional model reports against their actual controlling paths. A missing required read cannot earn a pass.

## Risks / Trade-offs

- **Two more sessions share the same Budget.** Measure spend, unfinished subjects, time and original recall against the baseline. Preserve existing time limits and payer selection.
- **Monitoring or provider defaults can live elsewhere.** Withhold unsupported claims. This favors fewer false positives at the cost of missed issues.
- **Two callers can use the same helper differently.** Cite the unguarded invocation and bind supporting evidence to that path. A declaration or blanket exemption would hide bypasses.
- **Configuration can contain sensitive values.** Limit evidence to relevant keys, paths and redacted excerpts. Test the API, MCP, Fix Prompt, notes, email, episode and film outputs with synthetic markers.

## Migration Plan

1. Start the required baseline evaluation before changing prompts or the pass. Save the result separately for comparison. Keep all existing eligibility and pricing controls.
2. Introduce additive contracts and compatible readers first. Verify the stored text enums and encrypted evidence shape against the target revision. The design needs no historical rewrite.
3. Deploy the updated finder and matching prompt versions together after the fixture and dogfood checks. Let active Inspections finish under their pinned policy. Never interpret old session indices or paid work as new coverage.
4. On rollback, stop starting the widened pass, restore its previous prompts and policy for new reads, and retain compatible readers. Preserve published scores, events and paid progress. Reprice any read with incompatible evidence.
