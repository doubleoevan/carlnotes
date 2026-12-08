# Design

## Context

Monthly and annual launch prices are $299 and $2,990 for Enterprise ($149 and $1,490 with your own key), $799 and $7,990 for Growth ($399 and $3,990 with your own key), and $1,999 and $19,990 for Scale ($999 and $9,990 with your own key). Record measurements and recommended changes without pausing.

## Already built

I checked the released tree at `a020edc3`, including the following boundaries. A missing feature here means I found no end-to-end path for it.

| Area | Existing behavior and evidence | Remaining work |
|---|---|---|
| Pin and resume | `packages/pipeline/inspections/pinInspectionCommit.ts`, `startInspection.ts`, `inspectionCheckpoint.ts` and `packages/db/schema/inspections.ts` pin a SHA, skip unchanged work and resume an interrupted inspection. One running row per Topic. | A checkpoint resumes the same work. A new SHA needs cross-commit state, a diff and a read decision. |
| Repository | `packages/pipeline/inspections/repositoryReader.ts`, `githubRepositoryReader.ts`, `repositoryModules.ts`, `inspectableFiles.ts`, `inspectionSnapshot.ts` read a public tree, workspaces and bounded archive. `inspectionRepositoryPause.ts` handles lost access. | Add installation access and comparisons. Keep the public token and the no-execution rule. |
| Tools and costs | `packages/pipeline/inspections/performanceFinder.ts` caches context, compacts and totals usage. `snapshotReadTools.ts` already supports ranges up to 1,000 lines and bounded literal search. `inspectionCost.ts` limits spend. `apps/api/adminConsole.ts` sums costs. | Add call attempts and tool sizes, a map, subject sessions, symbol reads, repeat pointers, static checks and batch support. |
| Evidence | `readInspectionArchitecture.ts` checks components, edges, groups and risk places. `verifyInspectionFinding.ts`, `inspectionFindingFingerprint.ts`, `recheckInspectionFindings.ts`, `compareInspectionFindings.ts` and `inspectionReportCard.ts` in that directory validate, reconcile and score. | Save reusable architecture and module evidence. Five subjects already exist in `packages/contracts/inspectionKinds.ts`, alongside four accepted finding types. Subjects do not expand the type list. |
| Binder and Journal | `packages/pipeline/inspections/inspectionFieldNotes.ts`, `updateInspectionFieldNotes.ts`, `apps/api/inspection/inspectionFieldNotesPage.ts` and `packages/db/inspectionFieldNoteFeedback.ts` handle Topic-local notes and corrections. `packages/db/schema/topicMemories.ts` and `packages/core/components/TopicMemoriesDialog.tsx` serve Scan facts in the Journal. | Add repository evidence and a shared Journal source. Keep the Binder unchanged. No Binder migration. |
| Fix and playback | `apps/api/inspection/assembleFixPrompt.ts` and `fixPromptRead.ts` assemble stored fields. `packages/pipeline/inspections/planInspectionPodcastEpisode.ts` and `writeInspectionPodcastEpisodeScript.ts` plan and script chapters. | Prepare guidance once, add the changes opening and filter the script’s evidence. |
| Protection | `packages/db/encryptedColumns.ts`, `encryptedObjects.ts`, `inspectionObjectKeys.ts` and `packages/db/schema/podcast.ts` support key rotation, Topic-scoped private snapshots and encrypted script fields. Episode titles and descriptions remain searchable plaintext. | Encrypt private metadata and new artifacts. Prove every read and derivative respects the private boundary. |
| Scheduling and plans | `packages/contracts/inspectionSchedule.ts` uses kind frequency and UTC calendar slots. `apps/worker/scheduledInspections.ts` sweeps them. `packages/contracts/plans.ts` has one Enterprise tier, $299 monthly, $2,990 yearly, one repository and $250 monthly budget. `apps/api/billingRoute.ts` and `packages/pipeline/billingProjection.ts` handle subscriptions. | Add plan-by-kind cadence, two ranks, own-key billing variants, entitlement transitions and push delivery. |
| UI | `packages/core/components/NewInspectionDialog.tsx`, `PlanCard.tsx`, `apps/web/src/pages/PlansPage.tsx`, `apps/mobile/app/plans.tsx` and `apps/web/src/components/account/MonthlyBudgetCutoffTable.tsx` provide the dialog, cards and web Feature windows. | Add the private entry path, responsive comparison and tier copy. Retain the native purchase guard. |
| Models | `packages/models/models.ts` and `litellm-config.yaml` route roles through aliases. A Security alias alone enables no kind. `packages/db/schema/fixPrompts.ts` stores display recommendations. `apps/web/src/components/admin/FixPromptModelRecommendationsCard.tsx` accepts text for model and effort. | No per-account provider connection, four-provider inventory, tested execution identity or incremental alias found. |
| Evidence gate | `evals/inspection-findings/inspectionFindingsEval.ts` and `inspectionFixtures.test.ts` cover ten planted issues. The bar is nine found, zero clean or excluded flags and at most two unlabelled results. Fix size misses are reported separately. | Add a paired incremental case, role tests, savings and provider-specific evidence. |

## Goals / Non-Goals

Preserve accuracy, replay safety, reader access and pricing transparency while reducing repeated work. Keep public URL creation working. Do not build Security or upgrades, enable their schedules, publish prices or run paid experiments during proposal review.

## Decisions

### 1. Measure first and keep each saving attributable

Record an attempt before dispatch with inspection ID, role, subject, step, logical call, attempt, payer, model reference, alias version, effort and start time. Join each tool invocation by ordinal. Store only its type and serialized UTF-8 result bytes. Never store arguments or results in telemetry.

Finalize with duration, status, provider request ID, batch item, ordinary input, cache reads, cache writes by lifetime, output, requested and effective cache lifetime, rate version and cost. Normalize inclusive input counters once. Unknown usage stays pending reconciliation. Distinguish unsupported fields from zero. Deduplicate replay by attempt ID and provider receipt. Count separately billed retries. Reconcile the ledger against inspection totals and provider invoices. Show these rows under Admin → Inspections, including failures, retries and payer.

Measure the existing reader with only this instrumentation. Freeze repository, module paths, model, effort, rate sheet and fixtures. Apply cuts in order. After each, compare a cold start under matched conditions and run `bun run eval:inspection-findings`. Revert a failing cut and repeat the last passing measurement. Separate cache savings from rate changes and batch discounts. Record every result and reversal in `apply-notes.md` during apply.

| Cut | Decision and alternative considered |
|---|---|
| 1. Lifetime | The current ephemeral breakpoint already permits a short cache. Use five minutes for hot calls. Use an hour only for a reused block whose measured next gap exceeds five minutes but fits an hour. Order longer-lived blocks first. Check actual hits. Record zero savings if unchanged. [Cache behavior](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) |
| 2. Sessions | Give each subject its own history. Freeze identical tools, instructions, fenced context, approved notes and map under one inspection nonce. Warm that prefix once before starting the remaining subjects. Put subject tasks after the breakpoint. Share only inside the same inspection, model, provider account and visibility. Count misses on providers without shared caching. |
| 3. Map | Parse the pinned, inspectable snapshot as data in the isolated reader. Never clone, import, install or execute it. Index module paths, file hashes, sizes, lines, declarations, import/export edges, callers, routes, jobs, queries and shared types. Label unresolved edges. Use a compact sorted directory of symbols and edges in the prefix. Page details by stable ID. Rebuild changed entries and reverse indexes from old and new trees. |
| 4. Tools | Default to the named symbol or 80 lines. Start at 200 lines and 16 KiB. Tune every output limit against the findings evaluation and raise any limit that hurts accuracy. Explicit whole-file requests page through the same limit. Start with 20 search hits with at most 200 characters each and an 8 KiB total. Provide continuations, line numbers and truncation flags. An unchanged range returns a turn pointer only if that turn remains visible in this session. Rehydrate on resume or eviction. |
| 5. Static checks | Match database calls inside loops or map callbacks, blocking filesystem/process calls reachable from request handlers and unbounded collection reads without a limit, cursor or aggregate. Exclude proven in-memory operations and known bounded wrappers. Pass rule, location and graph path to the owning subject after the prefix. Require model confirmation, snapshot validation and accuracy review. Never promote a match directly. |
| 6. Batch | Batch independent accuracy judgments and rechecks when the provider, region, credentials, retention policy and remaining deadline permit. Interactive or unsupported work stays synchronous on the same route. Use durable submission IDs, item fingerprints and Temporal timers. Poll outside the activity timeout. Reconcile partial completion before retrying only terminally unprocessed items. Never resubmit an ambiguous billable request or substitute a key. [Batch lifecycle](https://platform.claude.com/docs/en/build-with-claude/batch-processing) |

### 2. Five subjects, one verified result

| Subject | Read first |
|---|---|
| Database queries | Query builders, loops, joins, pagination and request fan-out |
| Hot-path I/O | Request handlers, blocking calls, remote dependencies and retries |
| Memory and allocation | Collection growth, buffering, serialization and object lifetimes |
| Frontend rendering and bundle | Routes, repeated renders, imports and client data requests |
| Concurrency and jobs | Schedules, queues, parallel loops, contention and retry amplification |

Use one logical session per subject. Before each turn reserve output and tool space within the smaller of the provider window and 240,000 tokens. Split large maps by module before dispatch. If a partition fills, checkpoint evidence, pending IDs and coverage, then continue in a fresh bounded partition of that subject. Never request compaction. Preserve at least the current $500 Enterprise full finding pass ceiling, separate from verification and media allowances. No lower per-inspection ceiling without explicit owner approval. Respect available plan funds and favor quality when tuning. Flag incomplete coverage.

Merge in stable subject order using the existing symbol reconciliation and fingerprint. Resolve overlapping reports about the same operation against its source location and mechanism. Choose one primary subject from the verified cause, retain contributing evidence and score once. Distinct mechanisms stay separate under existing identity rules. Unknown types remain risk places. A second model judgment never bypasses the deterministic verifier.

Prepare fix guidance at xhigh with the accuracy judgment or immediately after it using the same evidence. Reuse cached context where compatible. Different aliases and asynchronous jobs can miss the cache. Include this cost even on a miss. Encrypt guidance and the evidence digest on the Inspection Finding. Refresh only when the implicated code changes. Continue to assemble both formats and grouped exports locally, including older rows with just a fix sketch.

### 3. Resume across commits

Store one versioned map and one set of notes per Topic, kind, selected module paths and successful SHA. Pin a manifest containing parser and rules versions, full-read date, alias revision, chosen provider model identity and evidence digests. Keep architecture nodes, edges, ordered groups, boundaries, entry points and risks. Each module note records responsibility, callers, outputs, queries, evidence ranges, uncertainties and linked repository memory IDs. A note can cite a validated issue without copying its status.

**Real CarlNotes example.** The development record for public commit `08dcada027d66c23d52582a043cf6b07f9d92494` held 14,941,148 inspectable bytes. It recorded 643 turns, 22 compactions, 3,862 ordinary input, 95,582,574 cache-read, 13,046,992 cache-write and 725,672 output tokens. Cost was $180.983195. The supplied timing was 3 h 24 min and cache writes accounted for 73% of cost. This historical observation does not replace the instrumented baseline.

The proposed record below encodes a real citation from that inspection. The new fields illustrate the format. The old reader never saved this structure.

```yaml
commitSha: 08dcada027d66c23d52582a043cf6b07f9d92494
architecture:
  components: [Team chat, Topic sources]
  edges: [{from: Team chat, to: Topic sources, relation: reads}]
moduleNote:
  modulePath: packages/pipeline
  responsibility: Retrieve team chat context from the team’s Topics.
  evidence:
    filePath: packages/pipeline/chat/retrieveTeam.ts
    symbolName: retrieveTeamChatContext
    observation: Team chat turns load every team topic source.
    findingType: unboundedQuery
  recheckWhen: The retrieval query or team membership filter changes.
```

In the Inspect dialog, show one estimated cost per available option. Explain who pays for a connected model key. Keep reservation checks on the server and explain a shortfall if the start fails. At preview pin the default branch and compare against the last succeeded, usable manifest. Repeat the decision under the start lock. Keep a separate last-full anchor. An unchanged SHA and selection skip ordinary completed work. An owner can always request Full re-read after confirming its cost, including on the same SHA. A changed selection is new work. A changed cost, SHA or mode invalidates a manual confirmation.

For each changed inspectable path count the larger of old and new file bytes once. Count deletions at old size and additions at new size. Match exact renames by blob ID once. Divide by the larger of old and new selected tree bytes. Use integer comparisons. This counts small edits to large files conservatively because they invalidate file evidence. Exclude generated, binary, test and unselected files under the same rules on each side. Use the complete trees to verify any partial GitHub comparison. Never trust webhook file lists.

Record all applicable reasons and the first in this order. First inspection, explicit owner request, changed selection or rules, unusable baseline or ancestry, changed read alias or resolved model since the last full read, 90 elapsed UTC days, then changed share above 30%. Exactly 30% stays incremental. Reject empty selections. An unavailable repository pauses. A missing diff never implies no changes.

Read changed symbols plus one direct caller and callee layer. Add direct users of a changed shared query or type and one further caller layer for exported contracts. Stop at two edges, unchanged contracts, excluded paths or visited nodes. Cap additional nonmandatory evidence at the smaller of 10% of selected bytes and 2 MiB. Prioritize request and job paths. Report uncovered edges. When incremental evidence exceeds its allowance, reprice the remaining work. A scheduled inspection automatically upgrades to full within plan funds, adjusts its existing hold and notifies the owner once. If short, defer under the existing budget policy and notify without waiting for confirmation. Only manual starts require approval of the revised estimate. Mandatory rechecks have their own allowance.

Recheck every open, reopened and fixed-unverified item, including untouched modules. Keep unchanged status and guidance on equivalent evidence. Missing evidence or budget never proves fixed. Preserve member edits and deferred work. Update whole-tree line counts from the manifest. Use the current verified open set for every score. Publish the new baseline atomically with success. A failed, incomplete or stale write cannot displace a good baseline. Full reads consult previous evidence then replace the notes. Incremental reads replace affected notes and retire deleted evidence.

Open incremental episodes with commit count, areas touched and fixed, new and still-open totals. Use one short update chapter on quiet weeks, without suggesting that unchanged open issues disappeared. Keep the current chapter, playback and duration checks for issues actually narrated.

### 4. Keep three kinds of knowledge separate

Use one repository memory pool per immutable GitHub repository ID and owning account. For team-owned work, include the billing account and team ID. A shared link or invitation grants no ownership. Never merge pools on a transfer. Recheck membership, source visibility and destination permissions on every read, rating, export and publication. Rebind moved Topics without carrying old private state across boundaries.

- **Journal.** Reuse the Topic Memory status vocabulary, thumbs, pagination and shared dialog. Use a separate repository-backed source because Scan IDs and Topic Finding foreign keys cannot identify code evidence. Store a single sentence, tag, evidence path, symbol or documented heading, learned SHA, source Topic and visibility, active status and supersession history. Tags are `performance`, `security`, `upgrades` or `product`. Support a filter. Require evidence for product claims from README, docs, routes or UI copy.
- **Reader notes.** Keep these per Topic and link them to source claims. Rebuild from confirmed code evidence. Pool extraction gets repository evidence only. It receives no Binder text, corrections, derived judgments or free-form summaries from other Topics. Do not retag a Security observation as a product fact.
- **Binder.** Open Inspection checklist first and show its count as “N notes” beside the Audit log. Codebase checklist reads the repository Journal separately. Its Filter menu starts with every subject checked. Show checkmarks inside the menu and no selection beside the button. Keep field notes and their corrections on the originating Topic. Preserve access checks and never copy those notes into the pool.

Default to all permitted active tags, including product context in scripts. Filter Security before ranking, caching or prompt construction. Only authorized Security reads and private Security scripts can use it. Exclude Security evidence from every public output, even a public Security page. Withhold a derivative if its inputs are more restricted than its intended audience. Rebuild or refuse a wider publication. Partition caches by pool, audience, permissions version, tag policy and feedback version.

A member can rate from any authorized Topic displaying the claim. Store the thumb, optional private description and actor. A down vote rejects the claim across the pool immediately, even with a description. Invalidate dependent context and pass the correction separately as fenced data to the next eligible read. Block equivalent rejected claims by stable evidence and normalized claim identity. Reconcile affected notes before reuse. An up vote prioritizes an active fact and cannot revive a rejection. Contradictory evidence marks a claim outdated with date and SHA. Serialize overlapping corrections by version.

### 5. Connect selected repositories and keep their data private

Use the CarlNotes GitHub App with read-only Contents and Metadata, selected repositories, default-branch pushes and installation lifecycle events. Configure `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET` per environment in Doppler. Keep the existing public URL path on `GITHUB_PUBLIC_TOKEN`.

Use `/api/github-app/setup` and `/api/github-app/callback` on localhost:5173 and carlnotes.com. Accept `/api/webhooks/github-app` on github-dev.carlnotes.com and carlnotes.com. Subscribe to push and repository in addition to automatic installation events. Start user authorization after setup.

Bind setup to a signed, one-use state, session, intended account or team and expiry. Verify the user’s installation access with GitHub before linking. Intersect installed repositories with the connecting user’s permitted selection. An installation ID supplied by a browser proves nothing. Store installation and repository IDs, grant scope and status. Use a server-only GitHub client to list eligible repositories. Never reuse a global private token.

For each inspection the trusted fetcher mints a [short-lived installation token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) scoped to one repository. Use it only for the pinned snapshot and diff, including required metadata. Reauthorize before renewal. Strip authorization on redirects, constrain targets and never put credentials in archive bytes, prompts, sandbox, browser, logs, object keys or workflow payloads.

[Verify webhook signatures](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) on raw bytes before parsing. Deduplicate delivery IDs, then verify current installation and repository association. Suspension, uninstall, removal or loss of access fences running work, clears pending starts, applies `unavailable`, invalidates copies and sends one reconnect notice per transition. Reconnection verifies the same repository and permissions before clearing the pause. A public URL that turns private stays unavailable until explicitly connected.

Private origins force a private Topic, including edits, imports, shares, MCP and team actions. Retain that restriction across later visibility changes. Require live Topic access and the installed grant before rendering content or serving ranged media. Deny anonymous URLs and shared caches. Keep private material out of listings, public pages, search even when signed in, Specials computations, feeds, sitemaps, link previews, notifications containing code, embeddings and training fixtures. Invalidate stale caches, indexes and public derivatives on access changes.

Encrypt private episode titles **and descriptions** in separate protected fields. Use neutral values in public projections. Protect repository names, module paths and private Topic display fields that could reveal them. Reuse the registry for guidance, maps, notes, claims, feedback, credentials and all private metadata. Cover private object prefixes in rotation and deletion. Preserve key IDs for replay. Scope private snapshots to a Topic. Never send private code to an external enrichment service for web context.

### 6. Plans govern starts

Keep `inspectionKinds` as the executable list. Define a separate plan matrix in `packages/contracts/plans.ts` keyed by all planned kinds. Resolve one policy for preview, sweep, budget projection, push admission, cards and Feature windows. Unbuilt kinds cannot start.

| Plan | Active repositories | Performance | Security | Tech Stack (`upgrades`) |
|---|---:|---|---|---|
| Enterprise | 1 | Monthly | Monthly | Weekly |
| Enterprise Growth | 3 | Weekly | Weekly | Weekly |
| Enterprise Scale | 10 | Weekly | On push | Weekly |

Keep monthly UTC week, weekday and time with the existing retry. Weekly uses the chosen weekday and time once per UTC week. Push applies only with an active installation. Public URL-only Topics use weekly instead. An inaccessible installation pauses, never downgrades its access mode.

For default-branch updates debounce five minutes from the latest delivery, with a 15-minute maximum wait from the first. Start at most once an hour per Topic. Keep one pending head during the cooldown or active inspection. Resolve the current default-branch SHA when taking the lock. Deduplicate out-of-order pushes and ignore tags, deletions and other branches. Use the running-row constraint across manual, sweep and push work. Recheck entitlement, access, cost and unchanged SHA after the wait. Preserve one pending change when budget pauses work. Rate limiting protects spend better than a queue per commit. Price the upper bound as well as ordinary use.

### 7. Customer credentials and provider discovery

A billing owner chooses a provider and sends the credential once over TLS. Accept Anthropic or OpenAI API keys, a Bedrock role with a tenant-specific external ID or scoped AWS access keys, and a Vertex service account with project and location. Prefer temporary cloud credentials. Reject custom endpoints and unexpected credential fields. Never echo secrets. Only the owner manages the connection, selected model per live kind, monthly model limit, rotation and removal.

Use a single inventory reader with separate platform and customer contexts. Follow all pages. Cache metadata for 24 hours by owner, provider, credential version, region, project and endpoint class. Refresh daily and on explicit Refresh. Invalidate on permission, key or model changes. Mark stale results on failure. A stale entry cannot grant new access.

| Provider | Inventory and access evidence |
|---|---|
| [Anthropic](https://platform.claude.com/docs/en/api/models/list) | List Models, read capabilities, effort and thinking where present. Match exact model IDs. |
| [OpenAI](https://developers.openai.com/api/reference/resources/models/methods/list) | List project-visible models. The list alone cannot prove reasoning settings. Use tested capabilities and role probes. |
| [AWS Bedrock](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_ListFoundationModels.html) | List regional foundation models and inference profiles. Check availability and invocation rights for the precise model or profile under the selected identity. |
| [Google Vertex](https://cloud.google.com/vertex-ai/docs/reference/rest/v1beta1/publishers.models/list) | Enumerate publisher models for the selected publisher, then verify the project, region, entitlement and supported prediction route. Catalog presence alone grants no access. |

Extend the existing admin recommendation rows with stable provider model identity, supported efforts, kind, role eligibility, evaluation version, result and recommended default. Allow execution-only rows. A display-only label cannot authorize execution. Reference one tested identity from multiple fix sizes. Distinguish coding-agent effort advice from inspection execution effort. Cross-check provider metadata against evaluation evidence. Flag conflicts and vanished choices. Preserve old labels for history. Every admin model or effort picker uses the platform inventory. No free text for execution IDs.

On Connect, discover in memory, verify authentication and send one minimal synthetic probe per role against the recommended available model, then return the list. Never send repository data in probes. If none passed, use a reachable candidate for connectivity probes only. Save a verified but inactive connection with all untested choices disabled. A failed credential check stores nothing. Re-probe a changed selection before enabling it. If high is unsupported, disable execution. The owner never chooses effort.

Run the current findings evaluation on current Claude candidates separately through Anthropic, Bedrock and Vertex, and on the strongest current OpenAI candidate at apply time. Record failures too. Never transfer a pass across providers or revisions. Require passing reachability, evaluation and role capability before selection. Default to the recommended passing option. Show other reachable choices disabled as **Not tested yet**. Allow zero OpenAI selections.

Use an authenticated internal LiteLLM adapter with an opaque, short-lived invocation grant bound to account, inspection, credential version, role and tested model. The trusted adapter resolves secrets just in time and passes provider credentials to LiteLLM per request. Never mutate shared routing state, store customer keys in proxy config or expose provider overrides to clients. Verify this path against the pinned proxy with concurrent tenants before activation. Block unsupported combinations. Disable fallback, shared response caching, payload traces and secret-bearing error forwarding for customer routes.

| Role | Platform route | Effort |
|---|---|---|
| Full read | `health-inspection-performance-full` | high |
| Incremental read | `health-inspection-performance-incremental` | xhigh |
| Architecture, notes, accuracy, recheck, fix guidance | `health-inspection-performance` | xhigh |
| Podcast episode script | `code-inspection-model` | high |

Keep the existing auxiliary title route on platform accounts. For customer accounts bind all auxiliary calls, including titles, ranking, retries and batches, to the owner’s tested model. Use high for auxiliary calls outside xhigh roles. Only fall back from xhigh to high when documented support requires it. Platform inspection credentials remain `CODE_INSPECTION_API_KEY` behind aliases. Customer media rendering and speech stay on CarlNotes’ budget.

Record payer, provider, model and credential version on each inspection. Audit owner, timestamp, action and model selections without values. On revocation, exhaustion, disabled model or throttling, stop dispatch, checkpoint and notify once with a sanitized reason. Resume outstanding work only after successful checks on the owner’s connection. Reconcile pending charges first. A key rotation keeps completed work. Removing the key leaves own-key work paused. Switching billing mode requires an explicit owner choice and a fresh estimate before changing payer.

### 8. Pricing and checkout

Count distinct active GitHub repository IDs across all kinds per billing account. The requested 1, 3 and 10 limits are product constraints. Evaluate the sustainable limit at each price too. Preserve Premium benefits and strict rank ordering. Keep `enterprise`, add `enterpriseGrowth` and `enterpriseScale`, and represent payer separately. A standard or own-key change preserves Topics, issues, history and Journal. On downgrade ask the owner which repositories remain active. Pause every kind for the rest. If an external downgrade arrives first, block excess starts pending selection. Never delete content.

Measure a baseline full read and optimized full read on the same CarlNotes commit and selection. Compare the optimized read with one incremental read over a real week, reporting both SHAs and changed share. Include fix guidance. Record cold and warm behavior, time, token categories, compactions, actual charges, provisional rate estimates and fixture scores in `apply-notes.md`. Do not extrapolate a percentile from one week.

For each tier compute separate launch-month, steady-month and stress cases. Include first reads, quarterly refreshes, changed-share and alias fallbacks, manual starts, failed retries, billing intervals, unchanged skips and push bursts. Count each start once. Use the actual UTC schedule for month lengths. Model future kinds as labelled sensitivities until measured.

- Let M be total model dollars across full and incremental starts. Let F include sandbox, storage, speech, film, inherited plan usage, support reserve and fixed fees. Let r be variable processing fees and g the target gross margin of 70%. Present both 60% and 80% sensitivities.
- Standard cost C = F + M. Own-key cost C = F plus credential handling and provider integration overhead. Show M separately on the customer’s bill estimate. Derive the monthly platform budget from metered platform costs plus an explicit variance allowance. Show the remaining headroom after inherited usage and planned starts.
- For monthly price P, month margin = 1 − r − C/P. Annual margin = 1 − r − 12C/(10P), adjusted for actual fixed fees. Quote the larger required price across the two intervals and round up. For equal monthly costs use P ≥ 12C / (10 × (1 − r − g)). Annual list price = 10P.
- Solve the same inequality for the largest affordable whole repository count using per-repository cost and fixed account cost. Compare with 1/3/10. Flag any gap. Enterprise standard stays $299/$2,990. Its $250 current budget is a limit, not a measured cost. Escalate an unsustainable result for approval.

Report the six variants, margins, budgets, evidence and sensitivities in apply-notes.md. Configure Growth and Scale using `STRIPE_PRICE_ENTERPRISE_GROWTH_MONTHLY`, `STRIPE_PRICE_ENTERPRISE_GROWTH_YEARLY`, `STRIPE_PRICE_ENTERPRISE_SCALE_MONTHLY` and `STRIPE_PRICE_ENTERPRISE_SCALE_YEARLY`. Keep the two base prices. Add distinct configured own-key IDs following `STRIPE_PRICE_ENTERPRISE[_GROWTH|_SCALE]_OWN_KEY_{MONTHLY|YEARLY}`. Use Doppler price IDs alone for tier, interval and payer. Missing or duplicate IDs disable the affected checkout and log a warning. Keep product names and metadata out of entitlement decisions. Project entitlements from verified webhooks. Keep existing subscription history and purchase protections.

Omit the private repository promotion from inspection pages. Connect GitHub in the same browser tab. Store a signed, expiring return intent through signup and web checkout. Resolve it only for its authenticated account. After verified payment, land first on the repository picker with Connect GitHub inline. Retain the intent through installation. Existing subscribers bypass payment. Keep own-key setup after selection and before a charged start. Native purchase restrictions still apply. Keep Stripe links out of native screens.

Use the shared PlanCard and Monthly/Yearly control. Wide web and tablet layouts show two rows of three when space allows. Phones stack. Lead each Enterprise checklist with Health Code Inspections. Use the tier-specific tagline and the eight checked lines in subscription-billing, ending with the monthly coffee fund from the catalog. Put the frequency first for each inspection kind. Generate ** (soon)** from kind availability. In Feature windows, group the three Enterprise columns together. On narrow screens pin the feature labels and horizontally scroll the columns with visible headers, focus and a scroll hint. Avoid page overflow or a second hardcoded mobile table.

## Risks / Trade-offs

- **Evidence leaks between audiences** → Filter before every use, bind derived objects to their inputs and invalidate on access or feedback changes. Test private canaries in cached and fresh responses.
- **A key or provider retains text** → Store no request or response transcripts in telemetry. Limit snapshots and resumable checkpoints to their documented lifetimes. Document storage and provider retention honestly. Never promise that no other artifacts exist.
- **Hot paths escape static analysis** → Keep unresolved edges visible. Test the unchanged caller of a changed callee. Re-estimate when evidence is insufficient.
- **A provider cannot honor the same controls** → Verify capabilities per region and route. Leave execution disabled until proven. Never substitute another payer or cheaper model.
- **Existing contracts conflict** → The deltas replace public-only admission, kind-only cadence, mandatory compaction, four-plan display and universal plaintext episode metadata. Preserve legacy readers, private access and deterministic exports.

## Migration Plan

1. After approval, add the domain rows, nullable versioned storage, registry coverage and telemetry behind switches. Baseline the old reader. Never infer historical usage per call.
2. Roll out the six cuts individually, then test the paired incremental fixture and measured week. An old inspection without usable notes requires a full read on the next changed commit. Existing workflows finish on their recorded version.
3. Record the economics and price recommendations without pausing. Test installation revocation and privacy before accepting private code. Test provider isolation before enabling real keys. Activate approved billing only after compatibility and entitlement checks.
4. Roll back by disabling new starts and draining or pausing work. Retain decryptors, private read guards, key versions, billing projections and successful baselines. Restore the last passing reader only for compatible public work. Never auto-switch a customer to platform spend.

## Vocabulary for approval

| Code and planning | Reader wording | Boundary |
|---|---|---|
| `InspectionReadMode`, `full`, `incremental`, `inspectionReadReason` | Full read, Incremental inspection, Full re-read | Separate from who triggered it |
| `RepositoryMap`, `InspectionArchitectureNote`, `InspectionModuleNote` | Code map, architecture and workspace notes | Encrypted reader state |
| `RepositoryMemoryPool`, `RepositoryMemory`, `repositoryMemoryTag` | Journal, Codebase Takeaway, Performance / Security / Tech Stack / Product | Extends Topic Memory conventions without a Scan foreign key |
| `InspectionFieldNote`, `InspectionFinding`, `inspectionFixGuidance` | Binder field note, issue, fix guidance | Topic-local, never pooled |
| `inspectionCadence`, `monthly`, `weekly`, `onPush` | Monthly, Weekly, On every push | Plan and inspection kind |
| `GitHubAppInstallation`, `CustomerModelKey`, `InspectionModelCall` | GitHub connection, your own model key, model call | IDs and metadata alone in history |

Use repository in identifiers, team for ownership, upgrades for Tech Stack and topic video for film. Keep fix size separate from model reasoning effort. Register new words in the domain-model skill before introducing code.
