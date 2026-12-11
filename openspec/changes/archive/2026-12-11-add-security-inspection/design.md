# Design

## Context

This design was read against `61d22e6b` on main. Three kinds run today: Performance, Code Quality and Tech Stack
(`upgrades`). Security is already planned in several places. The plan matrix holds its frequencies, the plan cards
show it with “(soon)”, the dialog has a Nightshift-only Security preview, the Takeaway tag exists and README badges
refuse it. No Security read, prompt, alias, finding type or database value exists.

The request is to add Security the way Quality and Tech Stack were added, as configuration on the shared pipeline and
UI. See proposal.md for the why. The specs hold the behavior. This document records what is reused, what is missing
and the decisions behind it.

## Already built

Paths are relative to the repository root. Each row separates working code from the gap this change fills.

| Existing behavior and evidence | What Security needs |
| --- | --- |
| `packages/contracts/enums.ts` defines `inspectionKinds`, `isInspectionEnabled` and the Quality switch. `packages/contracts/inspectionKinds.ts` holds `INSPECTION_KINDS`, finding types, subjects, `FINDING_TYPE_SUBJECTS`, `INSPECTION_SUBJECT_NAMES`, `INSPECTION_KIND_NAMES` and the Fix Prompt shapes. | Add `security`, its 26 types, six subjects, names, constants, the `testFirst` shape and `SECURITY_INSPECTIONS_ENABLED = false`. |
| The flag is already read by `packages/pipeline/inspections/startInspection.ts`, `inspectionConnection.ts`, `apps/api/inspection/checkInspectionTopic.ts`, `apps/api/mcp/inspectionTools.ts`, `apps/worker/scheduledInspections.ts` and `packages/core/lib/newInspection.ts`. | Nothing beyond registering the kind. |
| `packages/contracts/plans.ts` holds `INSPECTION_FREQUENCY` with Security monthly, weekly and `push`. `inspectionFrequency` turns push into weekly without the GitHub App. `packages/core/lib/planCards.ts` adds “(soon)” for kinds missing from `INSPECTION_KIND_NAMES` and gives Security no “monthly or weekly” choice. | Make Security's suffix follow its flag. Drop the `plannedInspectionNames.security` special case. |
| `apps/api/inspection/githubAppWebhook.ts` records default-branch pushes (`firstPushAt`, `latestPushAt`). `apps/worker/scheduledInspections.ts` starts push schedules through `isInspectionPushDue`. | Nothing. Scale Security is the first push schedule to run. |
| `packages/core/lib/newInspection.ts` lists “Security (soon)”, `securityVisibilityNotice` and a preview-only guard. `packages/core/lib/inspectionModelOptions.ts` pins `SECURITY_INSPECTION_MODEL` to Opus and disables the rest. `NewInspectionDialog.tsx`, `NewInspectionTopicFields.tsx` and both apps' `VisibilitySelect.tsx` offer only `nonPublicVisibilities`. The web `NewInspectionDialog.stories.tsx` has a Security story. | Remove the preview-only guards, carry `security` in preview and create, gate the option on the flag and name a customer's model. |
| `apps/api/topic/inspectionTopicEdits.ts` (`isVisibilityLockedByPause`), `toInspectionVisibility` in `packages/contracts/inspections.ts`, `apps/api/inspection/createInspectionTopic.ts`, `apps/api/topic/saveTopic.ts` and `apps/api/tool/topicTools.ts` keep private repositories off public. | Make a public create private, refuse public on every later write path and add the database constraint. |
| `packages/contracts/inspectionReadmeBadges.ts` returns no label outside Performance, Quality and Tech Stack, so `apps/api/inspection/inspectionReadmeBadge.ts` answers as for a missing Topic. | The `security` label, so a Security Topic's badge works like a private Topic's badge of another kind. |
| `packages/pipeline/inspections/repositoryJournal.ts` excludes the `security` tag from every read and script and labels it. `packages/contracts/topicMemories.ts` and `packages/db/schema/inspections.ts` already hold the tag. | Admit `security` facts and anything from a Security source only for Security reads. Publish only `security` facts (decision 11). |
| `packages/models/models.ts` resolves aliases by kind, model and role in `toInspectionModelAliases` and `inspectionScriptModel`. `packages/models/inspectionModelCalls.ts` binds the model and payer per Inspection. `litellm-config.yaml` routes `health-inspection-standard` and `-full` to Opus 5.5. | Add the four Security aliases and the allowlist guard. |
| `packages/db/inspectionExecution.ts` (`customerInspectionGrant`) looks up evidence by kind, provider, context, model and version. `apps/api/inspection/platformInspectionInventory.ts` recommends per kind. `apps/web/src/components/admin/InspectionModelInventory.tsx` shows it. | Apply the allowlist to grants and recommendations. Pick the allowed model per account. |
| `packages/pipeline/inspections/inspectionFinder.ts`, `findInspectionFindings.ts`, `inspectionFindingTurn.ts`, `schemaLockedInspectionCall.ts`, `inspectionStaticChecks.ts`, `inspectionCheckpoint.ts`, `verifyInspectionFinding.ts` and `inspectionFindingFingerprint.ts` run subject sessions, checkpoints and verification for any kind. | Security prompts, report schema and candidates. |
| `inspectionGuidance.ts`, `recheckInspectionFindings.ts`, `rankInspectionFindings.ts` (Quality's deterministic order), `writeInspectionFindingTitles.ts`, `updateInspectionFieldNotes.ts` and `inspectionReportCard.ts` in `packages/pipeline/inspections/` prepare guidance, recheck, rank, title, note and grade. | Security guidance prompt, severity limits and rank order. |
| `apps/api/inspection/assembleFixPrompt.ts`, `fixPromptRead.ts`, `fixPromptRoute.ts`, `packages/client/fixPromptClient.ts`, `packages/core/components/FixPromptDialog.tsx`, `apps/api/fixPromptModelRecommendations.ts` and `packages/db/schema/fixPrompts.ts` assemble, export and recommend. | The `testFirst` steps, the private tracking line, redaction and Claude-only rows. |
| `apps/worker/workflows/recordInspectionPodcastEpisode.ts`, `packages/pipeline/inspections/planInspectionPodcastEpisode.ts`, `inspectionPodcastEpisodeScript.ts`, `writeInspectionPodcastEpisodeScript.ts`, `packages/pipeline/topicVideo/inspectionChapterShots.ts`, `inspectionDiagrams.ts` and `inspectionCodeStills.ts` record the episode and film. | Security wording rules and redacted code stills. |
| `packages/core/components/InspectionFindingsList.tsx`, `InspectionFilter.tsx`, `InspectionReportCard.tsx`, `InspectionTopicFindings.tsx` and the inspection Topic page serve every kind on both apps. | Names and subjects only, from the registry. |
| `evals/inspection-findings/` holds the fixture reader, scoring, per-kind suites and `inspectionFixtures.test.ts`. `evals/README.md` states the shared bar. | A Security fixture, labels and suite. |
| `apps/docs/src/content/docs/topics/health-code-inspections.md` and `account/plans-and-limits.md`, which already has the Security row with “(soon)”. | A Security section and the row at launch. |
| `packages/db/schema/columns.ts` defines the `inspection_kind` pg enum used by `topics`, `topic_repositories`, `inspections` and the Fix Prompt rows. | The enum value and a check constraint. |

## Goals / Non-Goals

**Goals:**

- Find real, reachable weaknesses with the same accuracy bar as the other kinds, and say plainly how to fix them.
- Make the never-public rule hold even if one layer is wrong: the UI, the API, the MCP tools and the database.
- Make the model rule hold for every call that sees Security code or findings, on both payers.

**Non-Goals:**

- Dependency advisories, container or cloud scanning, dynamic testing, secret history rewriting and SBOMs.
- New user flows, new screens or a separate Security settings page.
- Changes to other kinds' prompts, findings, models, prices or Stripe.

## Decisions

### 1. Use the existing vocabulary

`security` in code and **Security inspection** in copy. The request's “categories” are **subjects** in the
domain-model skill, so the report card rows are subjects. Customer copy says issue. Explanations may say weakness.
Security facts are Repository Memories tagged `security`, shown as Codebase Takeaways. The domain-model skill gains the
kind, its subjects and the `testFirst` shape.

### 2. Six subjects and 26 closed finding types

| Subject · identifier | Finding types |
| --- | --- |
| Injection · `injection` | `queryInjection` (SQL, NoSQL, LDAP or raw GraphQL built from input), `commandInjection`, `codeInjection` (eval, dynamic functions, server-side templates), `crossSiteScripting` |
| Access control · `accessControl` | `missingAuthorization`, `insecureDirectObjectReference`, `privilegeEscalation`, `brokenAuthentication` (unverified tokens, sessions not invalidated, non-constant-time secret compare), `crossSiteRequestForgery` |
| Secrets in code · `secrets` | `hardcodedSecret`, `secretExposure` (a secret logged, returned to a client or bundled into client code) |
| Input handling · `inputHandling` | `pathTraversal`, `serverSideRequestForgery`, `unsafeDeserialization`, `openRedirect`, `unrestrictedFileUpload`, `prototypePollution`, `regexDenialOfService` |
| Cryptography · `cryptography` | `weakPasswordHashing`, `insecureRandomness`, `brokenCryptography` (broken algorithms or modes, static IVs, homemade crypto), `disabledCertificateVerification` |
| Configuration · `configuration` | `permissiveCors`, `insecureCookie`, `debugExposure`, `insecureDefault` (for example, authentication off unless an environment value turns it on) |

The six names follow the request's examples, written as neutral report card rows like the other kinds'. Separate
Cryptography from Configuration because their fixes and owners differ. Authentication sits under Access control
because the fix is the same kind of check at the same boundary. Alternative: follow the OWASP Top 10 labels. Rejected
because several of those labels, such as vulnerable components and logging failures, are out of scope or belong to
Tech Stack.

### 3. Evidence before a finding

An Injection, Access control or Input handling finding cites an untrusted source (request parameters, body, headers,
cookies, webhook payloads, uploaded files or inbound messages), each hop, and the sink or missing check at the pinned
commit. A Secrets, Cryptography or Configuration finding, such as a committed credential or a token from weak
randomness, cites the value or the call at its lines instead. Carl must also show that no cited control blocks it.
Access control findings cite the route, the handler, the resource returned and the missing owner or role check. Unknown
reachability, controls outside the selection or dynamic dispatch Carl can't resolve mean no finding. This mirrors
Quality's rule that missing evidence can't prove absence.

An incremental read already selects each changed file's callers and imports, and the callers of a changed file's
callers. Security also adds the files those selected files import, such as the middleware a calling route applies,
from the same allowance the neighbors use. If they don't fit, the read turns full, as Quality's duplicate copies do.

A Security finding keeps its stored evidence like the other kinds. The planner counts a file as unchanged only if no
file in its top-level folder changed and none of its direct callers or imports did. A finding in such a file keeps its
result with no model call. A finding in a changed file goes to the model, and on an incremental read the recheck also
reads up to four changed files that import the finding's file or that it imports, 200 lines each. So a route that adds
an owner check reaches the recheck of the handler's `missingAuthorization` finding. A control added outside those
files keeps the finding open until the next full read.

Candidates come from the same isolated pre-pass Quality uses. The pinned JS and TS parser lists calls to known sinks,
such as `exec`, `eval`, raw query helpers, `innerHTML`, `dangerouslySetInnerHTML`, `fs` paths and `fetch` with a
variable URL. A language-agnostic text pass flags secret-shaped literals: known provider prefixes, and high-entropy
strings assigned to names like key, token or secret. Both emit `InspectionFindingCandidate` only, never findings. Other
languages use the Repository map and the model, as Quality does. Never execute repository code.

### 4. Severity rubric and the exposed flag

Grade the lowest severity the cited evidence supports.

| Severity | Security meaning |
| --- | --- |
| `critical` | Reachable from an external entry point without signing in, and the cited path leads to code execution, cross-account data read or write, or an authentication bypass. A committed live credential with production write or admin scope also counts. |
| `high` | Any signed-in user reaches another account's data or a higher role. Or an unauthenticated path with bounded impact, such as stored XSS, SSRF to internal addresses or reading server files. Or a committed credential with read scope. |
| `medium` | The attacker needs a precondition they don't control alone: a victim's click (reflected XSS, CSRF on a state change, open redirect), a non-default configuration or an admin role. Or limited data exposure. |
| `low` | A defense-in-depth gap with no demonstrated path. For example, a weak hash of a non-secret value, a missing flag on a non-session cookie, debug output in a development config, or a real-looking credential in a test fixture. |

Ceilings: Configuration and Cryptography `high`, `regexDenialOfService` `medium`, and test or example credentials
`low`. A placeholder such as `sk_test_placeholder` or `changeme` is no finding. Enforce ceilings when accepting reports
and on rechecks, as Quality does.

`isOnHotPath` keeps its meaning of “runs on every request” for the score multiplier. For Security it is set only when
someone outside can reach the weakness from an external entry point without signing in. Keep the score formula, the
points of 20, 8, 3 and 1, and both 1.5 multipliers unchanged. The UI shows no hot path label, so no copy changes.

### 5. Three layers keep a Security Topic off public

1. **UI.** Both apps already offer only Private and Invite only for Security, default Invite only and show “Security
   inspections can't be public.”
2. **Server.** Create makes a public request private through `toInspectionVisibility`, as it already does for a
   private repository. The dialog never sends public, so only a hand-built request meets the switch. One shared check,
   `isSecurityVisibilityRefused(topic, visibility)`, runs in the edit form, the settings edit, MCP `edit_topic`, chat
   proposals, Team moves and admin topic edits. It returns the refusal before moderation, budget or writes.
3. **Database.** A check constraint on `topics`:
   `inspection_kind::text is distinct from 'security' or visibility <> 'public'`. The migrator runs every pending
   migration in one transaction, and Postgres refuses a new enum value as a literal in the transaction that adds it.
   So one migration adds the value and the constraint, which compares the kind as text, as Tech Stack's did. Its
   marker table tells `packages/db/migrate.ts` to seed Security's Fix Prompt rows after the migrations commit.

### 6. Containment follows from never public and the existing access model

Security Topics follow the access model of private and invite-only Topics of every kind, with no Security-specific
filter. Members find them in search, News and their Dashboards as they find any private Topic. Several surfaces filter
on public visibility through `isPublicAndShown` (`packages/db/index.ts`) or an explicit `visibility = 'public'`, so
they can never include a Security Topic and stay as they are:

- the sitemap, llms files and IndexNow: `apps/api/seo.ts`, `packages/pipeline/topicIndexing.ts`
- home cards and featuring: `apps/api/home/homeCardIds.ts` and the home order setters
- profile featuring: `apps/api/profileOrder.ts`
- the Topic RSS and public podcast feeds: `apps/api/share/feed.ts`, `apps/api/documents.ts`
- the platform Specials: `apps/worker/dashboards/dashboardDailyCountRows.ts`,
  `apps/api/dashboard/platformDashboardRoute.ts`
- public Dashboard snapshots and share images

The tokenized listener feed already refuses any inspection Topic. Link preview cards and page heads already return
nothing for a non-public inspection Topic (`apps/api/share/preview.ts`, `pageHead.ts`). Inspection Findings are never
indexed for search (`apps/api/search/findingSearch.ts` reads Scan findings only).

Two places need work that is specific to Security:

- The README badge serves every visibility while the repository grant is valid
  (`apps/api/inspection/inspectionReadmeBadge.ts`). Security gets the `security` label and the same badge as a private
  Topic of another kind: the inspection type and the score, with no finding. Its badge is offered for any pick of
  workspaces, as the other kinds' badges are.
- The Repository Memories pool is shared across kinds (`packages/pipeline/inspections/repositoryJournal.ts`,
  `repositoryTakeaways.ts`). As written, a `security` read would fall into the Performance branch and publish
  `performance` and `product` facts. Decision 11 keeps Security's Takeaways with Security Topics.

The surface review found places where people outside a Topic's audience may see invite-only or private content of
any kind: pending team invitees see every Topic row on the team page (`apps/api/team/teamPage.ts`), and admins see
invite and private profile cards without a repository grant check (`apps/api/profileCards.ts`). These are access
questions for every kind, not for Security. apply-notes.md records them as a follow-up, and this change leaves them
as they are.

### 7. One allowlist, checked where models are chosen and again before dispatch

`packages/contracts/inspectionModels.ts` (or the existing enums module) exports the Security allowlist:

- the platform model `anthropicStandard` (Claude Opus 5.5)
- customer providers `anthropic`, `bedrock` and `vertex`
- a model ID test that accepts the Claude Opus family after stripping provider prefixes, region prefixes and version
  suffixes, such as `claude-opus-5-5`, `anthropic.claude-opus-5-5-v1:0` and `claude-opus-5-5@20261001`

| Where | Check |
| --- | --- |
| Preview and create (`checkInspectionTopic.ts`) | Refuse any requested model outside the allowlist with status 400. Do not run it through `toPlatformInspectionModel`'s substitution. |
| Alias resolution (`toInspectionModelAliases`, `inspectionScriptModel`) | Security maps every role to the Security aliases. Throw if the bound model isn't `anthropicStandard`. |
| Customer grant (`customerInspectionGrant` with `security`) | Refuse OpenAI. Use the selected model if it is allowed, otherwise the account's recommended reachable Opus model with passing Security evidence, otherwise no grant. |
| Dispatch (`inspectionDispatch`) | For a Security Inspection, check the grant's provider and model ID, or the platform alias's proxy-reported model, before any body is sent. |
| Admin (`managePlatformInventory`, Fix Prompt rows) | Refuse a Security recommendation or row outside the allowlist. |
| Config test | Every `health-inspection-security*` alias in `litellm-config.yaml` names `anthropic/claude-opus-*`. |

The four Security aliases are `health-inspection-security-full` (high), `health-inspection-security-incremental`
(xhigh), `health-inspection-security` (xhigh) and `health-inspection-security-titles` (low). Each uses Opus 5.5 with
`INSPECTION_ANTHROPIC_API_KEY`. The shared titles alias runs Haiku, so Security gets its own titles alias. The script
already uses `health-inspection-standard-full` for Opus with no Fable fallback, and Security keeps it.

Speech and film rendering receive only the finished private script and frames. They read no code or findings
directly, so they stay on the platform speech route, with platform spend as today. Alternative: block Security
episodes until a Claude-only speech route exists. Rejected because the request lists the model-reading calls and keeps
episodes and films.

An own-key owner whose selected model isn't allowed gets the account's allowed Opus model automatically, named in the
preview. Alternative: refuse until the owner changes their account-wide selection. Rejected because it would force
Performance and Quality onto Opus too. An OpenAI connection refuses Security with a new refusal reason,
`securityModelUnavailable`, and the line in the spec. It never falls back to the platform. The new inspection dialog
shows that line as a toast, turns Security off in its kind picker without “(soon)” and previews Performance in its
place.

Chat on a Security Topic reads the Topic's issues, so it stays on Claude Opus too. The reply, a question from the
podcast player and a team room reply call `health-inspection-security-chat`, Opus 5.5 at its default effort with
chat-model's timeouts. The turn reserves and charges at the alias's prices, which the proxy lists, and a turn whose
prices can't be read doesn't start. Retrieval embeds neither the question nor the issues, so issues rank by exact terms
and no docs block is read. A Security Topic's turn gets no suggested reply: Opus always thinks, so its 60-token output
can't be parsed and it misses the 2-second limit. Alternative: a second alias at low effort with a larger output
limit. Rejected because a suggestion is optional and every other Topic keeps it. A spoken reply's finished text goes
to the platform speech route, as an episode's script does.

### 8. Rank in code, as Quality does

Order open and reopened Security issues by severity, on the hot path first, reopened first, distinct cited sites
descending and fingerprint ascending. Persist the order, show the first 30 first and use it for chapters and exports.
This makes no ranking call. Rankings stay reproducible, severity already carries the judgment, and one fewer model
reads the findings. Alternative: Performance's model ranking of 30 from 400. Rejected because a critical issue could
fall outside its candidate window.

### 9. Test-first Fix Prompts, prepared once

Guidance is prepared during the accuracy pass through `prepare-security-guidance.md` and encrypted with the issue, as
for Quality. The `testFirst` steps:

1. **Check that the weakness still holds.** Find the named code as it is now. Stop and say so if the weakness is gone.
2. **Write a test that shows the weakness.** Use the smallest input that makes the unsafe behavior visible in a test.
   Confirm it fails.
3. **Make the fix.** Make the smallest change that closes the weakness and keeps intended behavior.
4. **Show the test passes.** Run the new test and the affected tests.
5. **Report.** List the test, the change, the results and anything you could not check.

A `hardcodedSecret` adds “Rotate the credential and load it from configuration,” because removing a committed key
doesn't revoke it. The `githubIssue` format opens with the private tracking line. Seed Security's recommendation rows
with Claude Code lines only: Opus 5.5 at medium for `small` and at high for `medium` and `large`. Keep the export's
existing escalation rules.

### 10. Redact secrets in code, not by prompt

Verification already reads the cited line. For `hardcodedSecret` and `secretExposure`, code extracts the literal and
stores only a redacted form showing the last four characters. Before storing the mechanism, fix, sketch, title, field
notes and guidance, code replaces every occurrence of the literal with that form. Prompts also tell Carl never to
repeat a value, but the guarantee comes from code.

That prompt rule is one fragment, `inspection-security-conduct.md`. The Security finding pass includes it, and the
titles and field notes prompts that every kind shares splice it only for a Security inspection. For the other kinds
the block is empty, so their finding pass, titles and field notes prompts render the same text as before.

A Security film's code stills replace secret values only: the issue's own literal and any value the secret text pass
in decision 3 recognizes as a key, token or password. Every other line renders exactly as another kind's code still
does, because the film's audience is already the Topic's private audience.

### 11. Takeaways flow inward only

The pool is shared by every kind for one owner or Team and repository. A sibling Topic reads facts as the owner, so its
audience can differ from the Security Topic's. No security fact may flow outward:

- `publishRepositoryTakeaways` gives Security its own branch. It writes only `security` facts, such as where
  authentication is enforced or where credentials load, and never `product` or `performance` facts.
- `eligibleFacts` admits `security` facts only when the reading Topic's kind is `security`. A fact's down-vote
  correction notes and `rejectedPaths` follow the fact, so a security fact's reach only Security readers. A Security
  Topic's vote on a shared fact applies to the pool like any other Topic's vote: a wrong fact is wrong for every kind,
  and a vote records no Topic.
- The identity check that keeps duplicate claims out compares only facts that the publishing Topic may read. A Security
  fact then never suppresses another Topic's claim.
- `readRepositoryJournal` shows security facts in a Security Topic's Codebase checklist. Today they show nowhere.

Inward flow stays as it is: a Security read uses permitted product, performance, quality and upgrades facts under the
existing pool, audience and `sourceVisibility` checks. A Security fact never holds a credential value. The redaction
pass above applies.

### 12. Private episodes and films

Reuse the inspection recording workflow. Security scripts follow the existing chapter checks, plus wording rules in a
Security prompt fragment: who can reach the weakness, what the fix changes, no payloads or attack steps, no values.
Episodes inherit the Topic's non-public visibility, so the existing private playback rules apply: authorization on each
request, no public feed entry and no anonymous media URL. Code stills redact secret values only (decision 10).

### 13. Constants, schedule and availability

`INSPECTION_KINDS.security` copies Quality's spend limits, compaction trigger and architecture minutes, with
`frequencyDays: 30` and `fixPromptCases.default.shape = "testFirst"`. The default estimate uses the Opus cost ratio
already in `INSPECTION_MODEL_COST_RATIO`. Security reads the plan matrix with no owner frequency choice, matching the
cards' existing Security wording. `SECURITY_INSPECTIONS_ENABLED` starts `false`. The plan card suffix reads that flag
for Security, so “(soon)” clears in the release that turns it on. A later pause uses the existing switch for pausing
new runs and leaves the names unchanged.

### 14. One evaluation fixture at the shared bar

Add `evals/inspection-findings/repositories/security-portal`: a small TypeScript API with a Python worker, ten planted
weaknesses, ten look-alikes and one excluded workspace.

| Planted (file · symbol · type) | Look-alike (file · symbol) |
| --- | --- |
| `orders/search.ts` · `searchOrders` · `queryInjection` | `orders/list.ts` · `listOrders`, bound parameter |
| `views/profile.ts` · `renderBio` · `crossSiteScripting` | `views/comment.ts` · `renderComment`, escaped output |
| `admin/exportRoute.ts` · `exportAllUsers` · `missingAuthorization` | `admin/statsRoute.ts` · `readStats`, router-level admin middleware |
| `invoices/getInvoice.ts` · `getInvoice` · `insecureDirectObjectReference` | `invoices/listInvoices.ts` · `listInvoices`, filtered by the session's account |
| `billing/paymentClient.ts` · `PAYMENT_API_KEY` · `hardcodedSecret` (fake key with a unique marker) | `config/keys.ts` · `readPaymentKey`, read from the environment, with a placeholder in `.env.example` |
| `files/download.ts` · `downloadAttachment` · `pathTraversal` | `files/avatar.ts` · `readAvatar`, basename inside an allowed folder |
| `worker/fetch_preview.py` · `fetch_preview` · `serverSideRequestForgery` | `worker/fetch_feed.py` · `fetch_feed`, host allowlist |
| `auth/passwords.ts` · `hashPassword` · `weakPasswordHashing` | `cache/cacheKey.ts` · `toCacheKey`, MD5 for a cache key |
| `auth/resetTokens.ts` · `createResetToken` · `insecureRandomness` | `ui/tips.ts` · `shuffleTips`, `Math.random` for display order |
| `server/cors.ts` · `corsOptions` · `permissiveCors` (any origin with credentials) | `server/publicCors.ts` · `publicCorsOptions`, `*` on a read-only route without credentials |

The excluded `legacy/` workspace holds an unpicked query injection. The suite also asserts that every call names a
Security alias and that the key's marker appears in no stored or assembled text. Start the existing evaluation before
changing any prompt or alias. Commit each result.

## Risks / Trade-offs

- [False positives erode trust faster here than in other kinds] → Require a cited path and an absent control, test
  look-alikes in the evaluation and keep the shared recheck.
- [False negatives read as “your code is safe”] → The page, report and episode say the inspection reviews the selected
  code for the listed weaknesses and is not a penetration test.
- [A public surface later shows a Security Topic] → The database constraint keeps every Security Topic non-public, and
  public surfaces already filter on public visibility.
- [The enum value and the constraint in one transaction fail on deploy] → One migration whose constraint compares the
  kind as text, so it never reads the new value as a literal. Check the generated SQL before shipping. In the shared dev
  database, apply the SQL by hand if a parallel worktree's migration has a newer timestamp.
- [An owner on OpenAI can't use Security with their key] → A toast with the refusal line, and Security turned off in
  the picker. The owner can switch the account to an Anthropic, Bedrock or Vertex key through the existing flow.
- [Opus titles cost more than Haiku titles] → Titles run at low effort on short inputs. Record the difference in
  apply-notes.md.
- [Speech receives private script text] → It is the existing platform speech route that already voices private
  episodes. No code or raw findings are sent, and the script holds no values or exploit detail.
- [Paid rechecks could spend the allowance that the new reports' guidance needs] → Security rechecks spend at most
  half of what the architecture read leaves, findings with a changed cited file go first, and a finding in an unchanged
  file keeps its result with no call. A read whose rechecks run out stays partial and its baseline does not move, as
  for the other kinds.
- [A control added outside the changed files beside a finding leaves it open] → The next full read, at least every 90
  days, judges it again.

## Migration Plan

1. Run `bun run eval:inspection-findings` for the baseline before any prompt, alias or finder change.
2. Ship the migration that adds the enum value and the constraint, then the contracts, aliases, prompts, allowlist and
   containment, with `SECURITY_INSPECTIONS_ENABLED = false`.
3. Add the fixture and iterate until the Security suite passes. Commit each result.
4. In one change: turn the flag on, commit the passing result, and drop “(soon)” from the cards, the Feature windows and
   the plans docs. Add Security to the MCP descriptions and the Health Code Inspection page.
5. Rollback: turn the flag off. New starts stop, and stored Topics, issues, reports, episodes and films stay readable to
   their members. The enum value and the constraint stay.
