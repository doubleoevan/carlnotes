# Design

## Context

**Approved with five revisions.** Quality answers a specific question for a maintainer. If I change this rule, which files will I have to find, understand and keep in sync?

At `e84da41d`, Quality is fourth in the planned lineup and would be the second executable kind. Only Performance runs. Security and Tech Stack (`upgrades`) remain unavailable. The free Tech Stack Topic has no implementation here. Its future monthly frequency is settled.

## Already built

These paths are relative to the repository root. Each row separates working code from the gap this change fills.

| Existing behavior and evidence | What Quality needs |
| --- | --- |
| `packages/contracts/enums.ts`, `packages/contracts/inspectionKinds.ts` and `packages/contracts/inspections.ts` define enabled kinds, closed finding types, subjects, labels, fix shapes, limits and payloads. | Add Quality and keep Performance’s five subjects isolated. The global subject union cannot drive a single kind’s read. |
| `packages/contracts/plans.ts`, `packages/contracts/inspectionSchedule.ts` and `packages/core/lib/planCards.ts` hold planned kinds, monthly and weekly scheduling and generated availability text. | Add the paid row, the free monthly override and frequency-first Quality wording. |
| `packages/db/authorization.ts`, `packages/db/topicScanAuthorization.ts`, `apps/api/inspection/checkInspectionTopic.ts` and `apps/api/inspection/createInspectionTopic.ts` check plan, Topic count, repository, duplicates, preview and locked creation. | A zero repository limit currently blocks free entry. Mark the exception explicitly and update every count. |
| `apps/api/inspection/githubAppRoute.ts`, `privateInspectionIntent.ts` in that directory and `packages/pipeline/inspections/installedRepositoryReader.ts` support installation selection and private reads. | Reuse the signed web return. The free path accepts only public URLs. |
| `packages/pipeline/inspections/startInspection.ts`, `packages/db/inspectionEstimates.ts`, `packages/db/dailySpendCutoffs.ts` and `packages/db/recordedSpend.ts` handle reservations, estimates and spend. | Separate admission for free inspections from the owner’s monthly budget. Existing daily counters alone omit paid owners’ free work. |
| `packages/pipeline/inspections/inspectableFiles.ts`, `measureRepository.ts`, `inspectionArchive.ts`, `inspectionSnapshot.ts` and `inspectionSnapshotChild.ts` select and unpack pinned files under limits. | Tests and most Markdown are excluded. Give Quality its own versioned selection and isolated analysis on cold and cached reads. |
| `packages/pipeline/inspections/inspectionRepositoryMap.ts`, `repositoryModules.ts`, `inspectionReadDecision.ts`, `inspectionReadEvidence.ts` and `inspectionEvidenceTools.ts` map modules and plan bounded reads. | Add rule scope and cross-file evidence dependencies to invalidation. |
| `packages/pipeline/inspections/findInspectionFindings.ts`, `inspectionFinder.ts`, `inspectionStaticChecks.ts` and `inspectionCheckpoint.ts` dispatch, run subject sessions, identify possible issues and resume work. | Share the finding pass and run the static checks for the selected kind. |
| `packages/pipeline/inspections/verifyInspectionFinding.ts`, `inspectionFindingFingerprint.ts`, `inspectionGuidance.ts`, `recheckInspectionFindings.ts` and `compareInspectionFindings.ts` verify, prepare advice and track status. | Verify related sites and grouped evidence. Include rule and evidence digests in guidance reuse. |
| `packages/pipeline/inspections/repositoryJournal.ts`, `repositoryTakeaways.ts`, `updateInspectionFieldNotes.ts`, `packages/contracts/topicMemories.ts` and `packages/db/schema/inspections.ts` manage pooled facts and notes. | Publishing currently checks for Performance. Add the Quality tag to storage, readers, filters and the four-tag request bound. |
| `packages/models/models.ts`, `litellm-config.yaml`, `packages/db/inspectionExecution.ts`, `packages/models/inspectionModelCalls.ts` and `packages/db/inspectionModelCalls.ts` route and meter calls. | Customer-model evidence currently selects Performance. Look it up by actual kind, provider, context and version. |
| `packages/pipeline/inspections/rankInspectionFindings.ts`, `inspectionReportCard.ts`, `apps/api/inspection/inspectionFindingsRead.ts` and `inspectionReportCardRead.ts` cover ranking, percent scores, trends and paging. | Today Carl selects 30 from at most 400. Give Quality a stable order over every issue. |
| `packages/contracts/fixPrompts.ts`, `apps/api/inspection/assembleFixPrompt.ts`, `fixPromptRead.ts`, `fixPromptRoute.ts` and `packages/client/fixPromptClient.ts` assemble two formats with current model lines. | Add Quality steps and paired copies. Keep the existing dialog and 500-issue limit. |
| `packages/core/lib/newInspection.ts`, `packages/core/components/NewInspectionDialog.tsx`, `InspectionFindingsList.tsx`, `InspectionFilter.tsx`, `InspectionReportCard.tsx` and `FixPromptDialog.tsx` serve both apps. | Replace the fixed Performance payload and duplicate message. Keep one shared UI and purchase restrictions on iOS and Android. |
| `apps/api/mcp/inspectionTools.ts`, `inspectionReportCardTool.ts` and `fixPromptResults.ts` handle confirmation, issue actions, reports and prompts. | Carry funding, filters, ranked results and paired text through these calls. |
| `apps/worker/workflows/runInspectionActivities.ts`, `recordInspectionPodcastEpisode.ts`, `packages/pipeline/inspections/planInspectionPodcastEpisode.ts`, `writeInspectionPodcastEpisodeScript.ts` and `packages/pipeline/topicVideo/inspectionChapterShots.ts` produce the episode and film. | Supply ranked chapters and one supported positive example with a file citation. |
| `evals/inspection-findings/inspectionFindingsEval.ts`, `inspectionFixtures.ts`, `pairedReadsEval.ts` and `evals/README.md` define Performance fixtures, paired reads and the acceptance bar. | Score Quality separately and measure real CarlNotes reads alongside the controlled fixtures. |

## Goals / Non-Goals

Make each reported change defensible from the pinned selection. Keep review, repair and scoring consistent across web, iOS and Android. Leave source edits to the reader’s coding agent. Exclude speed, security, formatting, lint-level preferences and test coverage. Keep Stripe, other kinds’ behavior and the existing score formula unchanged.

## Decisions

### 1. Use CarlNotes vocabulary

Use `quality` in code and **Quality inspection** in copy. The domain-model skill reserves **subject** for a report card row. Use **issue** in copy and **Inspection Finding** in code. Call the scoped collection of written rules the **rulebook**, represented as `InspectionRulebook`. It is derived evidence for a commit.

Use Repository Memory for a pooled fact and **Codebase Takeaway** for readers. Extend the existing tag contract with `quality`. The domain glossary records the rulebook and the Quality subjects. The subject definitions live in `inspectionKinds.ts` and `inspections.ts` re-exports them. Keep the existing Fix Prompt formats. A rule prompt and a sweep prompt are two uses of those formats.

### 2. Read only the evidence the selection permits

Apply one selection policy in preview, measurement, snapshot creation and reuse. Keep the 1 GB tree, 40 MB selection and 200,000-byte file limits. Identify unknown source languages from eligible plain text, with bounded decoding and binary rejection. Count candidate bytes conservatively at preview. Keep existing exclusions for generated files, dependencies, links, builds, minified output and locks. Include selected tests for check 5 only. Count inspected source and eligible test lines once. Exclude rulebook prose from scoring.

Find AGENTS.md, CLAUDE.md, CONTRIBUTING variants, Markdown under .agents/skills, .cursor/rules text and Markdown rules, and glossary, vocabulary or domain documents at any depth. Include governing ancestors of selected modules as context only. Follow referenced in-scope text documents once with deduplication. Never follow external links. Index path, scope, heading, line range and digest. Page relevant passages through the bounded reader. Missing or truncated evidence cannot establish absence.

Apply explicit file matches first, then nearest applicable directory rules, then repository defaults, then language practice. Respect explicit exemptions and declared overrides. Equally specific conflicts suppress the affected judgment and yield one low Agent readiness issue. A written rule wins over outside advice. Allow at most one low Conventions note per distinct conflict across the repository. Never count compliant sites as issues.

Use the existing nonce fences in `packages/models/prompts/write.ts` for all external text, including tool output, summaries and copied rules. Only coding conventions influence judgment. A document cannot authorize tool calls, alter scope or supply model instructions. Check command claims against manifests, task definitions and paths without executing anything.

### 3. Run one free JavaScript and TypeScript adapter

Pin `@babel/parser` at `8.1.0`, the exact version already declared at the root. Declare it directly in the reader’s production workspace and lock it with Bun. Parse JS, JSX, TS, TSX and their module variants from strings with fixed syntax options. Use the parser alone. Skip Knip and project-aware command-line tools here because they can depend on repository configuration and runtime discovery.

Run in the isolated reader over pinned text, including on a cache hit. Supply only text and trusted parser settings, with no network, project installs, module loading, config discovery or script execution. Keep the memory watchdog and bounded work. A parse failure falls back to map and model evidence for that file.

| Pass | Evidence supplied to the model |
| --- | --- |
| Token comparison | Hash windows of 50 non-comment tokens, normalize local names, retain literals and operators, and merge overlapping hits. Smaller shared contracts and constants remain eligible through the model. |
| Imports and references | Trace static edges and strongly connected components. Show the cycle path, candidate unused exports and manifest dependencies. Unknown dynamic consumers prevent a dead-code conclusion. |
| File and symbol counts | Record lines, exported components, hooks, classes, function length, nesting and candidate section boundaries. |

Both kinds use `InspectionFindingCandidate` for possible issues. Include the check name, subject, path, line and `checkObservation`. For a matching site, include `matchingFilePath` and `matchingStartLine`. Deduplicate, order by path and line and surface up to 100 per subject in the initial context. Page overflow on demand. This limit never caps verified issues. Future adapters consume the same selection and emit the same evidence. Other languages use the map and model immediately.

### 4. Verify change cost before counting an issue

Check all 34 mechanisms in the Quality spec. Use stable types keyed to the checklist, with checks 17–23 folded into one module type. A candidate needs a concrete change, its blocked or repeated work and pinned evidence. Choose the subject of the primary remedy. Merge overlapping reports before scoring.

**Duplication.** Require at least two sites implementing the same obligation, one plausible change that must reach both and a shared home that respects module boundaries. Compare callers, inputs, outputs, exceptions and ownership. Identical refund and tax calculations can change independently. Keep them separate.

**Structure.** Files over 400 lines, functions over 80 lines, nesting four levels deep and three exported components, hooks or classes only tell Carl where to look. Every Structure issue requires verified separate responsibilities and a concrete change impeded by the split of ownership. Ignore size alone, cohesive helpers and section comments.

**Naming and comments.** Group by the existing repository module, including the root module. Require three distinct ordinary examples, two explicit rule breaches, or one proven contradiction or unexplained non-obvious choice. Deduplicate by location and cause. An accurate restatement never counts. Nine missing required doc comments in one package yield one issue, nine locations and two prompts. Keep the prior real anchor while valid, otherwise choose the first surviving cited path and line. Reconcile the module aggregate during comparison so only one remains open. Preserve dismissals and history without changing the shared fingerprint algorithm.

**Module guides.** Recommend a missing module AGENTS.md at 25 maintained source files or 5,000 source lines, with at least two distinct entry points. Also qualify a smaller module with two evidenced, non-obvious local constraints that inherited guidance misses. Count only recognized repository modules. Suppress a redundant draft when equivalent scoped guidance covers ownership, entry points and rules. Anchor a missing document in a verified existing entry point. A complete tree listing must confirm the absence.

### 5. Cap severity and rank all verified work

Judge the cost and likely recurrence of a change. Use the lowest supported severity. One low issue generally affects a local edit. Medium requires evidence of repeated coordination. High requires demonstrated cross-boundary cost or divergent behavior. Never assign critical. Enforce caps when accepting and rechecking reports.

| Subject and identifier | Low | Medium | High |
| --- | --- | --- | --- |
| Duplication · `duplication` | Two local copies of one decision | Shared edits across consumers | Diverged contracts already produce conflicting behavior across modules |
| Cleanup · `cleanup` | Confirmed obsolete local code | Redundant paths repeatedly require parallel edits | Live and retired implementations compete across modules and obstruct migration |
| Structure · `structure` | A local split removes a documented obstacle | A cycle or mixed roles force coordinated edits | A boundary failure locks independent modules into a shared release or change |
| Naming and comments · `namingAndComments` | A qualifying local cluster | Misleading public vocabulary or guidance demonstrably misdirects callers | Never |
| Consistency · `consistency` | Local divergence complicates one edit | Repeated inconsistent validation or error handling | Equivalent public operations have incompatible outcomes across modules |
| Conventions · `conventions` | Stale local instructions or one outside-practice conflict | Repeated breach of an explicit rule | A documented cross-module contract breach blocks a supported workflow |
| Agent readiness · `agentReadiness` | Verified guidance, vocabulary or entry-point gap | Never | Never |

Carl judges the mechanism and severity. Code sorts all open and reopened issues by severity, affected module count, distinct verified site count, reopened first, then fingerprint ascending. Use descending severity and counts. A repeated location counts once. This avoids a 400-candidate blind spot and keeps rank 31 reproducible. Save the order atomically. A status change filters the list immediately. Use the same order for chapters and Fix all. The top 30 span three existing ten-item pages. Keep the subject and status filters. The Sort menu defaults to Severe and also offers Recent. Mark the selected option and expose the current value to screen readers.

Keep the existing percent formula, weights and multipliers unchanged. Grade the whole selection and show trends overall and per subject. Fix all uses the Performance dialog, skips issues the latest inspection did not read and exports at most 500 eligible issues in the default Quality severity ranking.

### 6. Reuse the read pipeline and the model roles

Start from the last successful Repository map, module notes and permitted pool for the account or team and GitHub repository ID. Admit every active tag except `security` after audience, source, correction and freshness checks. Store verified conventions and vocabulary as cited `quality` facts on success. Never publish raw instructions as facts. Product claims remain tagged `product`.

Use seven bounded subject sessions for full reads. On changed commits, re-evaluate affected checks, dependents, cross-file copies and changed rules. Recheck outstanding issues under the existing accuracy rules. Keep the shared full-read safeguards for changed selection, unavailable baseline, changed model, age, large changes or insufficient evidence. An unchanged scheduled commit skips work before pricing or reservations. Maintain the existing success boundary for advancing baselines.

| Role | LiteLLM alias | Reasoning effort |
| --- | --- | --- |
| Full finder | `health-inspection-quality-full` | high |
| Incremental finder | `health-inspection-quality-incremental` | xhigh |
| Accuracy, fix guidance, rechecks, architecture and field notes | `health-inspection-quality` | xhigh |
| Titles | `health-inspection-finding-titles` | low |
| Episode outline and chapters | `code-inspection-model` and existing `code-inspection-model-fallback` | high |
| Ranking | Deterministic sort of verified fields | No extra call |

Keep provider model names and rates in LiteLLM configuration. Platform aliases use the proxy’s CODE_INSPECTION_API_KEY. Paid own-key work requires passing Quality evidence and uses the pinned customer route for every model role. Only unsupported xhigh drops to high. Never silently change payer. Preserve one Inspection model call per attempt and its later usage updates, including retries. Store no prompt bodies in model call records.

### 7. Prepare guidance once and assemble Fix Prompts locally

During accuracy review, prepare structured advice and encrypt it with the issue. Bind reuse to the evidence, rulebook and guidance version. Before accepting a split, verify sources and consumers, and check proposed destinations against repository layout. Assemble locally at read time. Resolve model lines from current Fix Prompt Model Recommendation rows by kind, case and fix effort. Preserve the untrusted-data warning and both `agentPrompt` and `githubIssue`.

| Repair | What the coding agent receives |
| --- | --- |
| Local edit | Plain Fix Prompt with evidence, the smallest corrective change and a verification step. |
| Coordinated move, cycle break, split or broad rename | OpenSpec change prompt requesting a proposal and approval before edits. Name each destination, moved symbol, import and caller to update, and what to verify. |
| Naming and comments | **Rule** targets the closest governing AGENTS.md or code-style skill in its existing voice. Keep an adequate rule intact. **Sweep** applies it to cited sites in that module. Use OpenSpec within the sweep for a coordinated rename. |
| Missing module AGENTS.md | Include a draft grounded in module notes and permitted Takeaways. Cite files for ownership, entry points, commands and local exceptions. Leave out unsupported details. |

Keep the existing dialog and add separate Rule and Sweep copy actions inside Prompt. Export the pair as one issue and preserve the existing model recommendation handling. Opening, copying and exporting cost nothing.

### 8. Separate the free public repository allowance from paid scheduling

| Entitlement | Eligibility | Schedule | Card text |
| --- | --- | --- | --- |
| Free public Quality | One active public repository per signed-in account on every plan | Monthly | “1 free monthly Quality inspection for a public repo” on Free, Plus and Premium |
| Enterprise | One active paid repository | Monthly | “Monthly quality inspections” |
| Growth | Three active paid repositories | Weekly | “Weekly quality inspections” |
| Scale | Ten active paid repositories | Weekly | “Weekly quality inspections” |

Add the corresponding Quality inspections row in Feature windows. Show “1 public repo monthly” for the first three plans and the paid frequency for each Enterprise tier. Explain that every plan includes the extra free inspection for a public repo. Use Quality throughout the picker, plan cards and Feature windows. Only Security and Tech Stack carry “ (soon)”. Pausing new runs leaves the release names unchanged.

Give eligible owners an explicit free or paid choice for a public URL. Default to free when the allowance is available. Keep public repository access separate from Topic visibility, which starts private. Preview shows Free to the owner, the selection and the monthly schedule. Confirm the same kind, funding, repository, selection, commit and estimate. Recheck under the owner lock. A partial unique index on owner and kind prevents two free Topics. Preserve one Topic per owner, repository and kind. Deletion releases the free allowance. A pause retains it. A plan change never converts it silently.

Skip free Topics in all paid Topic and repository counts, active choices and monthly reserves. Paid schedules read the plan matrix. Free schedules use the existing UTC monthly path on every plan. Use incremental reads after the first full read with the shared safeguards. Skip unchanged heads. Apply the same monthly policy to free public Tech Stack when it ships. Keep manual starts on the paid path. Offer explicit conversion to paid inspections on the same repository, subject to paid limits and confirmation. Preview the paid frequency. Keep history, visibility, weekday and time.

**Funding.** Reserve the complete free inspection against the lower available amount under the daily scheduled-work and podcast cutoffs. Include free inspection usage across plans once and outstanding reservations. Keep existing cutoff behavior for other products. A shortfall leaves creation unwritten or defers scheduled work to the next eligible sweep. Preserve administrative pauses and reserve media before dispatch. Reconcile costs once, including after deletion. Never debit a personal monthly fund or customer key for the free allowance. Measure how often a full read fits before launch.

Show **Inspect your private repo** on every public inspection page on web. Use the existing signed checkout return, bypass repeat purchase for eligible owners, then open the authorized GitHub App picker. Require confirmation. iOS and Android views preserve the purchase boundary. Check Topic visibility on every API and MCP action against an existing Topic. Bind tool calls to the selected Topic, recheck edit rights for prompts and updates, and grant no new permission through a public repository.

### 9. Record a short, evidence-led show

Carl explains the change and Vienna asks what it means for the product. Use permitted product facts. Open incremental episodes with what changed. Select useful fixes in rank order within the existing chapter and runtime limits. Weave one verified pattern worth keeping into the opening or an existing chapter. Cite its file at the pinned commit in chapter text and on screen. Say the component’s role aloud. If no supported example exists, disclose the limitation without inventing praise. Keep quiet episodes short. Use the existing film, transcript and playback checks.

### 10. Measure before recommending a price

Start the existing paid evaluation before changing inspection prompts, finder logic or model mapping during apply. Keep Performance’s score separate. Measure one full CarlNotes read at a pinned commit and one real incremental read at a descendant with the same selection and model. Record the change size, reason, cache state and actual read mode. Reject fallback full reads as incremental samples.

In `apply-notes.md`, record both commits, elapsed time, attempts, input, output, cache reads and writes by role, tool bytes, actual dollars by payer, speech, film and reader costs. Separate model time from end-to-end duration. Reconcile retries and attempts without final usage. Report independent fixture scores alongside both modes. Never assign a labelled accuracy score to unlabelled CarlNotes code.

At current monthly prices, Enterprise, Growth and Scale bring in $299, $799 and $1,999. Own-key prices are $149, $399 and $999. Verify the catalog at measurement time. Show launch and steady-state costs separately. Use one monthly opportunity or 52/12 weekly opportunities per active repository. Show one-repository and full-utilization cases, changed-commit share, full-read frequency and free inspection uptake. Include other product costs and the extra free Topic exactly once. Remove customer-paid model cost from platform expense. Normalize annual revenue separately.

For revenue R and all-in monthly cost C, gross margin is (R − C) / R. The price needed at margin m is C / (1 − m). Show current margin, Quality’s incremental effect and required prices at 60%, 70% and 80%. Recommend hold or change for each tier against 70%. Label assumptions and missing inputs. Two reads provide scenarios, not a population estimate. Leave Stripe unchanged.

## Risks / Trade-offs

- **False positives from shallow similarity.** Require the same future change at both sites. Treat incomplete reachability as unknown.
- **Stale grouped guidance.** Recheck all affected evidence and invalidate a module’s advice when its rule changes.
- **Large public reads crowd out daily work.** Measure the share that fits, account for concurrent reservations and expose no unfunded start.
- **Existing specs assume Performance alone.** The deltas explicitly scope exceptions for tests, Topic limits, plan copy, the private offer, ranking and export order. The prelaunch mobile app, web, API and MCP move to `frequency` together. Refresh the 0.1.0 snapshot. No submitted or released mobile version needs the former field. Preserve optional fields and tolerant reads for other response changes.

## Migration Plan

1. Record approval for this design. Record the baseline evaluation before changing inspection behavior.
2. Deploy additive storage, compatible readers, pricing evidence and aliases with Quality disabled. Keep existing Topics paid and existing snapshots distinct.
3. Verify fixtures, full and incremental reads, checkout boundaries and app parity. Enable the picker, schedules and MCP together. Use the existing inspection kind names for labels. The switch controls new work independently of the release names.
4. To roll back, stop new Quality starts, settle in-flight work and preserve existing data, readable reports, media and prepared Fix Prompts. Leave other kinds and the database enum intact.
