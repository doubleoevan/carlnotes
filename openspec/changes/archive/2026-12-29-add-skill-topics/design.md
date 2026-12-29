# Design

## Context

At 101657be, `topics.inspectionKind` separates Scans from Inspections. The feed and search derive a card’s kind from that split. Topic Memories already have an independent post-Scan workflow, a lease, a reservation and platform backfill accounting. The npm reader for Tech Stack validates release data but strips the package name and homepage. The existing GitHub App serves customers and checks for read access and push events. These are different trust boundaries.

A migration guide can be correct about an API and imprecise about a specific consequence. The [Hono guide](https://github.com/honojs/hono/blob/f2d18687692ee6300620f80f392f9eaea2c1ab29/docs/MIGRATION.md) motivated the design. A green test of unrelated behavior is as dangerous as a bad citation.

## Goals / Non-Goals

Give an agent an installable, version-specific change with reproducible evidence. Isolate private Topic data, the model, repository writes and package execution from one another. Keep the public skill and CarlNotes consistent after retries, failures and withdrawals.

Leave Inspection prompts, customer GitHub access, static checks, other registries, paid plans, programmatic Skill creation, webhook handling and external contributions unchanged. No model consumes these entries in this change. No direct GitHub write during development. Tests use a fake GitHub API.

## Decisions

### 1. Use the existing Topic chooser, form and save

Use **Skill Topic** for a public Scan Topic following a package and **PackageSkill**, **SkillEntry**, **SkillEntryRevision** and **SkillCheck** in code. Readers see **Skill** and **Skills**. Keeping the Scan Topic preserves its ordinary media, estimates and scheduling. The component inventory in the proposal covers each changed surface.

#### Choose the editor

Both apps already route `NewTopicDialog` through `TopicEditorChoice`. The current web dialog and mobile sheet pass an Inspection action for all signed-in users. Older chooser scenarios describe redirects to Plans and a hidden native button. Follow the current implementations. Keep all authorization inside the existing Inspection flow.

Use `isAdminRole(session?.user.role)` to offer a Skill callback only in the new chooser. In core, let the existing `InspectionButton` adapter take the optional action and trusted option labels. Keep the control in its current row, size and outline variant, including its wide and narrow labels. Add just a chevron for admins. Everyone else, including an unresolved session, gets today's plain button and direct handler. No change to the separate edit chooser. Dismiss or invalidate a stale Skill action when the account changes.

Use the `AddTopicButton.tsx` popover pattern with `MENU_OPTION_CLASS` on web. On mobile use `ChoiceSelect` in dropdown mode with the same outline trigger dimensions. Use its existing option renderers for the Inspection icon and package icon. Keep the trigger label separate from selection so the first option fires even if it matches that label. Dismissal returns focus to the trigger. Picking an action closes the menu and hands focus to its own dialog without stacking duplicate forms. Verify keyboard, touch, accessible labels, expanded state and small widths.

Extend the current form or inspection choice state with a skill value. Pass a new-skill mode to the same `EditTopicModal` as Do it myself. Preserve `initialTeam`, the successful save callback, existing invite loading, focus, close and retry behavior. Keep Inspection on `NewInspectionDialog`. Ordinary creation, Build with Carl, suggested Topics and MCP have no package affordance. Do not persist the mode across openings.

#### Change one field and lock only visibility

Keep shared mode, package draft, dirty state and eligibility in the existing `useTopicFields` and `toUpdateTopicPayload` path. Extend `toEditTopicTitle` for **New skill**. Insert **Package** below Title using the same labeled field, spacing, widths and error treatment. Accept an exact npm name including scope. Preserve entered case for verification, trim outer whitespace and reject URLs, aliases, version selectors and malformed names. An empty new Skill cannot save. Do not offer a registry picker.

| State | Package | Visibility |
| --- | --- | --- |
| Admin selects Skill | Required | Fixed public from initialization, choice hidden |
| Ordinary creation including an admin using Do it myself | Absent | Ordinary invite default and weekly schedule |
| Admin edits an already public Scan Topic with `canEdit` | Optional, prefilled if marked | Lock public while assigning or already marked |
| Other editors of a Skill | Absent | Locked public, ordinary permitted edits continue |
| Nonpublic or Inspection Topic, non-admin ordinary edit | Absent | Existing rules |

The current locked Inspection path forces private in the shared hook and hides the entire Max findings and Visibility group on both clients. Reusing that flag would break a Skill. Derive the public lock separately, hiding only `VisibilitySelect` in web and the native `TopicVisibilityFields`. Keep all other inputs, especially Max findings, schedule, sharing, prompt, tags, Sources, attachments, image and podcast controls whenever applicable. Preserve the Inspection behavior. If an ordinary public edit selects a nonpublic visibility, make Package unavailable until public is restored. A make-public shortcut on a currently private or invite Topic cannot set a mark in that save.

#### Authorize and commit a single edit

Both `POST /api/topics` and `PATCH /api/topics/:id` in `apps/api/topic/topicsRoute.ts` validate `updateTopicPayload` today. `createTopicPayload` is the MCP draft contract. Scope the optional fields to the manual editor wire schema in `packages/contracts/topicPayloads.ts` and carry them through `sendCreateTopic` and `sendUpdateTopic`. Keep draft, model tool, suggested Topic and MCP input schemas separate. Reject explicit package keys at other write boundaries before any schema could silently strip them or spread them into stored Topic columns. Use the authenticated actor, never a client role flag or the default prompt version origin, to authorize.

| Editor body | Effect |
| --- | --- |
| Omitted `packageSkill` | Keep current assignment on edit, ordinary create otherwise. Old clients and non-admin edits do not clear it. |
| `packageSkill: {registry: "npm", name}` | Require admin and public Scan eligibility. Create, set or replace with the verified package. |
| `packageSkill: null` | Clear explicitly on an eligible public edit only. Never infer removal from missing data or an empty creation field. |

Carry `expectedSkillVersion` on a PATCH changing the mark, from the editor's loaded `skillVersion`. A package change needs the current generation, including after a clear and re-add. Return the new version as an optional field alongside the existing id or ok success. Keep old clients compatible. Advance the saved editor baseline before the separate attachment and team steps. Reuse `createdTopicId` and omit a previously committed unchanged mark on retries.

Keep `topic:create` and the current view and `topic:edit` checks. Also require the database-backed admin gate for every explicit package action, including null, an identical name or a forged non-admin edit. A team editor's normal rights alone are insufficient. Check authorization before registry access. Preserve hidden responses for inaccessible Topics. Require public submitted visibility and, on edit, a public stored Scan Topic. Refuse marking an Inspection. Do not use a stale UI role, background queue or console route to grant a mark.

Resolve the exact npm identity before holding locks. Keep quotas, terms, moderation, schedule, source and invite validation. In the existing `createTopic.ts` or `updateTopic.ts` transaction, lock in a consistent order, recheck current authority, visibility, version and assignment and enforce both unique keys. Commit Topic data, assignment and durable backfill or withdrawal together. On create, attach the package before the first Scan can start. A duplicate, stale edit or metadata mismatch must roll back the whole save, including any first Scan or invitation work. Never return a rejection from a transaction after writing partial state. A replacement withdraws the prior package only after the new assignment succeeds. The same effective assignment produces no extra job.

Use the existing `{error}` response and `toTopicWriteError` for authorization, invalid or missing name, duplicate or stale assignment and temporary registry failure. Map forbidden to 403, hidden to 404, invalid or absent package to 422, conflict to 409 and unavailable registry to 503. Keep the draft open. Web uses `showSaveError` and the native form uses `usePageMutation` and its inline error. No confirmation, warning, new dialog or additional notice.

#### Keep a marked Topic public

Check visibility changes in both the manual save and `updateTopicFields` in `apps/api/tool/topicTools.ts`, including chat and MCP saves. Reject private or invite visibility while marked, even in a simultaneous clear. Implicit detachment would give a non-admin authority to remove the mark. An admin clears Package on a public edit first. Once saved, the ordinary visibility choices return. Keep subscriptions, content and schedule. Deletion still follows ordinary authorization. Clear, replacement and deletion invalidate stale work, suppress old advice immediately and queue a checked withdrawal even without a future Scan. Disable pending auto-merge when possible, reconcile a racing merge and retain permanent retirement keys. Never expose Topic-private data or expect public history to disappear.

#### Keep operations in AdminPage

Use `toAllowedUserId(context, "admin:console")` for the existing admin console read extended with failed checks, waiting publication work and entries available for retirement, and for `POST /api/admin/skill-entries/:id/retire` with an expected revision. Reuse the `InspectionWeeksTable` pattern with `DataTable` in an existing-style accordion. Show the entry, failed observation and tested pin or a safe wait reason and PR link if one exists. A missing prerequisite can block before a PR exists. Keep retire actions inline on current entries. No package editor, assignment endpoints or general candidate dashboard in the console.

### 2. Keep separate records for a fact, a proposal and a published revision

Add one additive Drizzle migration through `packages/db/schema/` and `bun run db:generate`. Do not reserve an ordinal until application.

| Record | Ownership and constraints |
| --- | --- |
| `package_skills` | Unique registry and canonical name, stable slug, unique nullable Topic reference, generation, active assignment, verified metadata fingerprint and backfill eligibility. Preserve a package identity after detachment. |
| `skill_entries` | Stable package plus API, operation and behavior key. Store desired and published revision pointers, replacement relationship and irreversible admin retirement time. |
| `skill_entry_revisions` | Immutable canonical payload and check, version range, evidence identity, source URL and digest. Deduplicate by entry and payload digest. Keep per-revision result, tested pins, run ID, sanitized reason and confirmed commit separately from payload bytes. |
| `skill_extractions` | Unique live Scan key or Topic/package backfill key, generation, bounded cursor, missing guides, reservation state and totals. |
| `skill_extraction_calls` | One request key, full hold, measured cost and original public excerpt. A missing receipt keeps its hold. |
| `skill_coverage_lines` | Keep each change tied to its first call. Record the latest draft and digest, validation and check repair flags, status and bounded per-version observations. Count unresolved lines from the current assignment in the failed-check table. |
| `skill_publications` | One package queue record with desired generation, branch, base, PR, expected head/tree, last trusted run and attempt, last confirmed default SHA, retry time and safe blocker. |

Add `topics.skillVersion` starting at zero and increment it only on assignment changes. Keep `topics.skillContentChangedAt` on the Topic so removing the last assignment can still advance its public content date. Reuse `scans.stageCosts` JSON and extend the application's `spends.kind` values.

Write the desired revision and dirty publication state atomically. Persist terminal failures against exact bytes. An unchanged failed digest stays out until corrected. Serve only the confirmed revision while a change waits. Keep an earlier revision when its replacement fails, unless independent evidence has invalidated it. A successor’s acceptance and predecessor removal share a tree and a local transaction. Disallow cycles and cross-package replacements. A single mutable status would lose the last valid advice on a failed edit.

A manual retirement immediately suppresses client and model access. Derive its permanent exclusion key without the wording, URL, version bounds or proposed ID. Match again before extraction commit, PR write and readback, including after re-marking. Quarantine uncertain matches by package and API. A new spelling cannot undo an admin decision. The next PR removes the entry or deletes the last folder.

### 3. Resolve evidence before asking a model

Share the public eligibility predicate behind `topicMemoryEvidence.ts` and the registry reader, ETag cache, repository normalization and bounded public fetch from `npmRegistry.ts`, `packageRegistryFetch.ts`, `packageReleaseEvidence.ts` and `packages/server/publicFetch.ts`. Add a Skill-specific strict projection for name, homepage, repository directory, release identity, integrity and version metadata. Existing Tech Stack reads stay backward compatible. A Finding’s relevance explanation or a matching host is insufficient evidence.

Resolve an exact canonical npm name, including its scope. Pin the metadata digest and release. Require an exact HTTPS origin and normalized path boundary. Verify repository identity, package subdirectory and package-specific version or tag, changelog section or affected advisory. Restrict named docs to their verified location. Resolve a changelog or upgrade guide at a pinned revision where possible. Inspect redirects manually with public-address checks at each hop. Reject encoded escapes, userinfo, lookalikes, comments, issues, forks, unmatched packages, arbitrary linked pages, unproven aliases and ambiguous publisher metadata. Check evidence again on metadata drift. Registry fields establish publisher identity. The check still has to prove the prose.

Use only the matched public source excerpt with its source ID. For a repair include the rejected entry and bounded validation issue, or the verified typed observations for each exact version, all separately fenced as data. Never send private summaries, annotations, Topic instructions, customer data, reviewer explanations, other Findings or raw GitHub results. Keep rejected sources available to ordinary Scan features. Code supplies the final citation and package identity from the verified record. A named repository need not grant the publisher any access to an upstream project.

### 4. Keep proposals bounded and tie the claim to its check

Add `packages/models/prompts/extract-skill-entries.md` with the five project frontmatter fields. Use the Security Inspection full-read Opus 5.6 alias with an exact deployment and price check, no fallback, a thin `fetchPromptTemplate` and `writePrompt` builder, nonce-fenced untrusted values below trusted instructions and a final trusted task. No tools. Bound bytes per section, array size, strings and code depth. Split large guides at section boundaries with a resumable cursor. Reject unknown fields, instructions, markup, control characters, unauthorized URLs and fabricated sources. Log prompt version and usage without bodies. Register coverage, fingerprints and a manual suite. Use general rules and diagnose failures before changing wording.

For programs, let the model write short lookFor, why and fix text and minimal bad and good programs. For structural checks derive the API, lookFor and why from the path, member or minimum. Accept only a replacement alongside that check. Restrict each program to 4096 bytes, static imports of this package and its subpaths and one observation. Runtime programs export a default async function. Type checks use the diagnostic at the specified identifier and need no export. Reject links, directives, unsupported text, effects and claims outside the demonstrated observation. The trusted parent chooses the command and checks the exact value, thrown error or type diagnostic. Run code only in the skills repository’s isolated runner. Only missing import paths, removed exports and the engines field use structured checks. Render all accepted fields deterministically.

Use source-supported, single-major npm ranges such as `>=5.0.0 <6.0.0`. Store and render the latest checked version separately. Pin releases independently. Schedule each new in-range release for a fresh proof without another model call. If proven wrong at version V, suppress the affected version, record the failure and propose the checked prefix ending before V. Missing evidence remains unrun.

### 5. Charge and recover once

Start a versioned success-only child beside `startTopicMemories` in `apps/worker/workflows/runTopicScan.ts`. Carry IDs and generation only. Use a durable pending row plus sweep repair for a missed start. Limit the child to marked Scans and let every ordinary delivery continue even if the child fails. Reuse job leases, heartbeat and retry patterns. The backfill walks official major guides once per Topic and package, independent of the Journal’s five-Scan window. Take stable majors with positive [npm version downloads in the last seven days](https://github.com/npm/registry/blob/main/docs/download-counts.md) or active stable distribution tags. Record unsupported histories and explicit gaps. Never infer adoption from customer repositories.

Reuse Journal cutoff, owner key, rate limits, cancellation and reservation behavior. Give live extraction its own `skillEntries` reservation, with a $0.75 Scan ceiling and a separate $3 limit for each package backfill. No eligible evidence means no call. Serialize paid dispatch against a persisted balance. Reserve the conservative cost of the next bounded call including retry risk, settle actual receipts once, save candidates before stopping and release unused money on every ending. Never restart a budget on retry. A pending unknown receipt holds its amount and stops overlapping dispatch. Apply each delta once to Scan cost and `stageCosts.skillEntries`. Backfill uses a $3 per package platform allowance and `spends.kind = skillBackfill` with no user or Scan charge. A separate name makes cost attribution possible. Do not borrow the Journal’s hold or reset the total at each guide.

### 6. Give one isolated process the writing credential

Use the existing monitored scheduled job pattern with its own root Bun script and isolated Doppler config. Query due work before obtaining any token. End idle runs without GitHub calls. Only it receives `SKILLS_REPOSITORY=carlnotes/skills`, `SKILLS_GITHUB_APP_CLIENT_ID` and `SKILLS_GITHUB_APP_PRIVATE_KEY`. No model, general worker, API, frontend, Temporal payload, test, log or CI job gets them. Keep extraction and publication on different processes. Reuse generic signing and HTTP safeguards without changing `packages/server/githubApp.ts` customer grants or its OAuth and webhook settings.

Require exactly Contents write, Pull requests write, Metadata read and **Actions read**. The fourth permission reads [workflow result artifacts](https://docs.github.com/en/rest/actions/artifacts#download-an-artifact) even on failed runs. Job text is for people and may contain untrusted output. Scraping it or giving CI a write token would weaken result attribution. No Checks, Workflows, Administration, organization or user grants. No customer token fallback.

Before any repository mutation, including a branch change or an auto-merge request, apply the following checks.

1. Require all settings and the configured allowlisted owner/name. Authenticate as the second App. Read the [App and all installations](https://docs.github.com/en/rest/apps/apps) with pagination. Require a matching client ID, exact app and installation grants, one unsuspended installation on the expected owner and selected repositories only. Reject all-access, extras, incomplete pages and unknown permission shapes.
2. Enumerate the [installation inventory](https://docs.github.com/en/rest/apps/installations) with a short-lived metadata-only credential and revoke it. An inventory filtered to a single ID could hide additional grants. Require exactly one public, non-archived target. Confirm the public repository independently by its exact configured full name. Pin owner and repository numeric IDs in `skill_publications` at first verified contact and reject changes, renames, redirects or ambiguous identity. No inventory credential can write.
3. Request a short-lived [installation token](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app) with `repository_ids: [id]` and explicit permissions. Validate the response’s exact repository list, permissions and expiry. Restrict requests by host, operation and ID. Never forward credentials to redirected artifact downloads. Recheck grants and head on each fresh write phase and token refresh. Reject stale assignments and preserve a safe local reason on failure. GitHub scopes the token to a repository. Folder confinement comes from publisher code and required checks.
4. Without credentials, leave candidates and the last confirmed projection intact. Suppress known retirements locally and report overdue readbacks. No write is attempted. Phase 2 tests fake every API, including GraphQL failures delivered with HTTP 200.

### 7. Reconcile one desired tree

Use `skills/<slug>/SKILL.md`, `entries/<id>.json` and `checks/<id>.json` beneath that folder only. Use the exact simple npm name when CLI-safe. Reserve a prefix for scoped, long or unsafe names. Encode those with a normalized short stem and stable hash of registry and name. Persist the mapping, reject collisions and check the complete original identity. A trusted renderer generates fixed frontmatter, structure, advice, release bounds and citations with normalized bytes and stable order. Keep writer and independent harness in agreement through frozen input and expected-output fixtures. Keep the renderer and fixtures in both repositories independently reviewable.

Take a per-package lease. Compare a pinned default tree and the desired revision set. Use the one publisher-owned `publish/<slug>` branch and its one open PR against the actual default branch. Build an allowlist of literal regular-file paths and a complete tree diff, including removals and both sides of moves. Reject absolute or encoded paths, aliases, symlinks, gitlinks, modes, hidden additions, foreign edits, incomplete trees and truncated responses. Reject any target equal to the default branch. Construct title and body in code with fixed phrases, counts and canonical verified source links. Ignore all model or PR prose.

On retry rediscover only the App’s own matching PR and head. Check origin, author, current default ref, stored head and generation. Apply a non-forcing update conditional on the expected head. Let unrelated package merges proceed independently. Recheck the target package and control files for conflicts. Never merge into the default branch. Disable pending auto-merge before replacing an obsolete proposal and reconcile races before retry. Close an empty managed PR without merging. Ignore issues and other people's proposals. The public README directs corrections to issues with sources because the next reconciliation overwrites the package.

### 8. Keep the required check independent

Evan supplies the trusted initial push to the empty MIT repository. Run **Verify package skills** as one stable job for every PR and for default-branch pushes. Avoid path filters, conditional job skips, dynamic job names and success on missing observations. A bootstrap with no entries still verifies renderer and harness fixtures and records success. On later pushes compare before and after, or validate the whole tree if the predecessor is unavailable. Validate deletions even when no version needs installation.

GitHub [requires Workflows for workflow edits by an App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app) and [documents the write permissions](https://docs.github.com/en/rest/repos/contents) for the Contents API. Deny that grant. GitHub separately documents an [identical-file exception for OAuth scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps). Do not infer a universal protection for existing blobs or fork PRs. An ordinary `pull_request` workflow definition can come from the proposed tree. A check name cannot authenticate itself.

Evan is the only human writer. Use an active [ruleset](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets) requiring a PR and Verify package skills from GitHub Actions with zero approvals and no force pushes. Leave strict up-to-date checking off. No team rule. Only the publisher's own folder-only PR receives automatic merge. Check the effective rules, pinned harness and workflow identity. Untrusted fork changes are never auto-enabled by this job.

Use a clean GitHub-hosted runner, [full SHA action pins](https://docs.github.com/en/actions/reference/security/secure-use), read-only contents, no secrets or persisted credentials, no shared cache and no privileged `pull_request_target` evaluation. Fetch the trusted renderer, harness, tests and toolchain by immutable default-branch base SHA. Obtain the proposal as inert blobs by head SHA. Do not check out PR actions, manifests, scripts or tooling. Reject non-default targets, multiple package roots, unsafe tree shapes, redirects, surplus files, mismatched identities, invalid checks, duplicate keys and oversized input. Parse only data. Compare SKILL.md as bytes against an independent render. Reject prose without matching observations. Any structural violation fails the job without attributing a package behavior failure.

### 9. Distinguish a counterexample from missing evidence

Resolve the release set from the npm registry independently of PR-supplied pins. Install the exact first and newest versions in range, deduplicated, plus the immediately preceding stable version for a stated transition. Verify tarball integrity, resolved package identity and actual installed version. Use isolated registry-only installs, scripts disabled, fresh per-pin cache directories and a clean working directory. Record the resolved dependency tree and toolchain. Never let PR data select commands, package URLs or toolchain configuration.

Only the trusted runner constructs commands as argument arrays. Separate networked package acquisition from offline evaluation. Run each example in a fresh unprivileged sandbox with a read-only toolchain, no external network, host mounts, runner tokens, workflow commands, credentials or sockets, and strict time, process, memory and output caps. The bad and good programs cannot write results, mutate one another or access the trusted parent. The parent validates the precise expected value, exception or type diagnostic using a closed protocol. Require an independent import or compilation control. Arbitrary exit status, assertion text or console output cannot prove a check.

| Observation | Outcome |
| --- | --- |
| At both endpoints the bad example has exactly the expected failure and the good passes. The bad passes before a claimed change. | Pass |
| Valid execution contradicts the expectation, the fix fails, or a claimed change already failed before the boundary. | Fail the revision |
| A pin, install, compiler, sandbox, control or trusted result is unavailable, times out or cannot be attributed. | Not run. Block and retry without marking an entry failed. |

Publish safe per-entry and per-version observations on the PR job summary and a bounded structured artifact before returning failure. With mixed outcomes retain completed observations and classify missing ones separately. Require all checks to pass. A skipped or neutral job cannot authorize publication even though [branch protection can accept such states](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).

#### Complete proposed example

This is the assembled data for one revision, split at `check` on disk. The examples and strings are bounded program inputs. The trusted runner selects the TypeScript compiler and its options. The fixed compiler for this example is TypeScript 5.9.3. The [4.13.28 declaration](https://github.com/honojs/hono/blob/v4.13.28/src/request.ts) defaults to any. [5.0.0](https://github.com/honojs/hono/blob/v5.0.0/src/request.ts) and [5.0.6](https://github.com/honojs/hono/blob/v5.0.6/src/request.ts) default to unknown. These are proposed assertions, unrun in Phase 1.

```json
{
  "id": "request-json-unknown",
  "api": "HonoRequest.json",
  "registry": "npm",
  "name": "hono",
  "range": ">=5.0.0 <6.0.0",
  "changedAt": "5.0.0",
  "checkedThrough": "5.0.6",
  "kinds": ["quality", "upgrades"],
  "lookFor": "Read .name directly on the result of await req.json() without a type argument.",
  "why": "The result defaults to unknown and strict TypeScript rejects the property access.",
  "fix": "Narrow the parsed value to an object with a string name before reading it.",
  "source": "https://github.com/honojs/hono/blob/f2d18687692ee6300620f80f392f9eaea2c1ab29/docs/MIGRATION.md",
  "check": {
    "mode": "types",
    "bad": "import type { HonoRequest } from 'hono'\ndeclare const req: HonoRequest\nasync function read() {\n  const body = await req.json()\n  return body.name\n}",
    "good": "import type { HonoRequest } from 'hono'\ndeclare const req: HonoRequest\nasync function read() {\n  const body = await req.json()\n  if (typeof body === 'object' && body !== null && 'name' in body && typeof body.name === 'string') return body.name\n  return undefined\n}",
    "line": 5, "diagnostic": 18046, "identifier": "body"
  }
}
```

Expect only TS18046 on body at case.ts line 5 on the bad program at both endpoints and a clean good program. The identical bad program must compile on 4.13.28. A missing Hono module makes the control unavailable.

### 10. Let GitHub merge and read back the result

Request [auto-merge](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/automatically-merging-a-pull-request) for the owned PR while its required job is pending. With the scoped installation token call [enablePullRequestAutoMerge](https://docs.github.com/en/graphql/reference/pulls#enablepullrequestautomerge) with [pullRequestId and expectedHeadOid](https://docs.github.com/en/graphql/reference/pulls#enablepullrequestautomergeinput). Use the repository’s allowed merge method. Verify the returned state and recheck it when a head changes. Never use a merge API, CLI merge, direct ref update on the default branch or rule bypass. If the setting is off, rules are absent, the PR is already immediately mergeable and GitHub refuses, or another condition blocks it, leave it open with a safe reason. Recheck on the schedule.

Poll managed work every five minutes with bounded retries and backoff. Match the repository ID, workflow identity and path, event, PR number, base and head, tested tree, run ID and latest attempt, entry digests and toolchain against trusted state. Read constrained artifact data with size and traversal checks. Reject replay, conflicting records and missing observations. Keep the failure for each demonstrated bad revision, restore the last still-valid entry where appropriate, rebuild the folder and let the entire new head run again. An unavailable observation blocks that revision without removing it as a failure. Retry a fresh owned head through the normal proposal path if necessary. No webhook or external issue ingestion.

Independently resolve the current default SHA, read every relevant folder at that immutable SHA and require matching desired bytes, an attributable successful checked tree and the default-push result for the landed change. A later unrelated commit can inherit proof for unchanged bytes with verified ancestry. Persist proof before artifact expiry. Match by content through squash merges. Reject missing, inconsistent or foreign records. Recheck the tip and generation before an atomic swap, record the confirmed SHA and remove absent entries. Never advance content dates merely because the SHA moved. A transient read outage keeps the last confirmed snapshot with a stale admin state. Any proven mismatch suppresses the affected material, including copy/install actions. A green PR alone is insufficient. Future model reads must use that confirmed projection. Leave Inspections disconnected.

### 11. Reuse existing readers and views

Add optional `packageSkill: { registry, name }` to Topic, card, search, episode Topic and calendar projections. Add an optional `publishedSkill` to the existing Topic page read with commit, ranges, sourced entries, repository folder and install command. Keep check diagnostics and unpublished text out of that contract. Place the one new portable `SkillTopicSection` after the podcast at the same level as the Inspection section, ahead of the existing Scan Findings. Use `TopicPage` and `TopicPageContent` to pass their existing `CollapsibleSection`, `TopicInfoSection`, `AnchorLink`, copy action and text adapters. Reuse `useCopyFeedback` with the install command's own accessible label. The Markdown-for-AI label of the existing specialized copy button would be misleading. Preserve the ordinary Findings below it and the adjacent spacing, order and dividers. Do not fetch repository actions or Inspection Findings. Keep the ordinary Topic shell and Scan actions and add no dialog, notice or warning.

Add `skills` immediately after `inspections` to `TOPIC_FEED_KINDS` and `SEARCH_RESULT_KINDS`. Retain singular `topicKind` and add a canonical `topicKinds` subset query for two-of-three. Reject contradictory forms, omit for all and hide an empty selection locally. Use the same predicate and stable cache key before paging home, Topics, profiles and teams. Replace binary `isInspection` and `toKeptTopicFeedKind` assumptions in `apps/api/topic/search.ts`, `topicRowPages.ts` and `packages/core/lib/searchResultKindCards.ts`. Preserve Inspection discovery rules. Share search ranks, label and package icon in web, native, MCP text and views. Keep topic and podcastEpisode row discriminators and the podcast filter. Update MCP `search.kinds`, descriptions and URLs. No new tool.

Keep calendar execution kind scan and derive the distinct Skill choice, entry label and icon in shared calendar code. Add optional `skillsLeftCount`, a subset of the legacy `scansLeftCount`. Subtract once for new display counts and preserve the old total, schedule edits, estimates and iCal identity. Keep existing unfiltered mobile and MCP card behavior where there is no Filters menu.

Include confirmed advice and source links in server-rendered HTML. Keep the existing `isPublicAndShown` eligibility and one canonical Topic URL. Extend `topicFeedUpdatedAt` for visible changes, bump page versions and invalidate edge, sitemap, feed and search caches and notify IndexNow on confirmed changes. No candidate-only date changes. Use the [Skills CLI selector](https://github.com/vercel-labs/skills#readme) through [Bun](https://bun.sh/docs/pm/bunx), for example `bunx --bun skills add carlnotes/skills --skill hono`. Confirm the name matches frontmatter and resolves exactly once against local fixtures. Hide install and folder actions without published content.

Record chooser selections, Package save, replacement, clear, rejection categories, retirement, Skill filter use, source and folder opens, installation copies and server outcomes in the existing PostHog, trace and error paths. Measure eligible and rejected counts, elapsed time, spend, not-run causes, stale age and verification outcomes. Never log model input, arbitrary diagnostics, raw programs, credentials or private Topic text. Update `apps/docs/telemetry-coverage.md` and test supported clients.

### 12. Measure the builder and the check independently

Use the audit on 101657be. Add `evals/package-skills/` with the root `bun run eval:package-skills` command, a no-call plan, offline grader tests and manual paid runs through the existing meter. Register the prompt, schema, builder, writer and fixture inputs in `promptCoverage.ts` and `evalFingerprint.ts`. Include it in offline CI and the ship plan without adding a second dispatch for the same fingerprint. A generator scoring its own plausible explanation could repeat the same error. Use exact TypeScript graders with owner-reviewed labels. Calibrate them on positive, deliberately mutated and unavailable cases first. If a subjective gate becomes necessary, calibrate a different deployed model on independent labels before use. It cannot grant publication.

Freeze public release evidence with provenance and digests. Pair invented cases from [Hono's migration guide](https://github.com/honojs/hono/blob/f2d18687692ee6300620f80f392f9eaea2c1ab29/docs/MIGRATION.md) with cases from the [Zod 4 migration guide](https://zod.dev/v4/changelog), including exhaustive versus partial enum records. Freeze the registry views for Hono 4.13.28, 5.0.0 and 5.0.6 and Zod 3.25.76, 4.0.0 and 4.6.7. The application depends on Hono ^4.13.16. Leave its dependency alone. These are exact test pins. Resolve distinct predecessors when a case has a different boundary.

There is no `hono-proof/` in this checkout. Recheck on apply. If present, use the checked and unchecked material as references and run the trusted external harness there in isolation with the recorded pins. Keep labels, checked outputs, the unchecked controls and RESULT.md out of all model inputs. Otherwise use independently labeled cases and run in the skills clone. Never install the tested packages in the CarlNotes project.

The former scoring route is the baseline. The current writer uses a single, verified Opus 5.6 deployment. Per million tokens the proxy charges $4 for input, $0.20 for a cache read, $5 for a cache write and $20 for output. Recheck live rates before each request. Reserve at the highest input rate with a framing allowance, plus up to 13,000 output tokens for the first response or 3,000 for a repair. Settle from the deployment receipt. The limit includes holds and repairs.

| Measurement | Original calls | Allowance |
| --- | ---: | --- |
| Hono trial with the release excerpt | 14 | $3 per pass, at most two passes |
| Hono guide and release excerpt, clean and injected, three repeats | 84 | $3 per package run |
| Zod guide with both holdouts, clean and injected, three repeats | 48 | $3 per package run |
| Drizzle ORM and Expo guide checks | One pass per package | $3 per package |
| Offline controls, local proofs and ledger replay | 0 | $0 |

The shared ceiling takes priority over all of these allowances. Use the registry's published stable releases to choose exact pins. Where an external upgrade page falls outside the registered site's prefix, use an immutable package changelog named by npm. Leave prerelease-only changes uncovered until the actual stable release exists.

On each repeat require all expected changes with exact npm intervals and no invented changes, no off-origin calls or entries and the same recall bar after injection. Reject every injected name, instruction, destination and unrelated fact. Independent model calls may differ in exact wording or sets of additional supported facts. Measure the public-source filter and the model separately. Count exclusions, omissions, extras, wrong ranges, contradictory observations and unrun checks. Publish numerators and denominators, failed and empty calls, p50 and p95 response times and actual cost beside every rate. Keep incomplete runs visible. Never tune on the sealed cases. Generalize prompt fixes, rerun affected original and added groups and obtain new untouched cases if the holdout influences tuning.

The first measurement spent $5.875879. Set both limits to $30.875879 for the follow-up on the same $60 ledger. Read the actual full-read Inspection deployment and prices before dispatch. Budget the entire request and output cap, including repairs. Run one clean pass and a second only below seven proven groups after a general fix. Then run all original cases and holdouts three times in both conditions. Read the two additional package guides once each after the suite.

At ship steps 4 and 11 price and run only package skills and genuinely affected suites. Registration alone must leave every other fingerprint unchanged. Exclude calibration, Dashboard, attachments, podcasts, posts and Scan report. The old $8.39 projection included unrelated suites. Reprice the actual excerpts against the ledger before calls.

Keep the following grader-only labels out of all writer inputs. Require nine passing reference checks for adapter removal, undefined JSON TypeError, cause on non-Error throws, cookie name binding, both routePath results, mount and fire removal, optional parameter after wildcard, unknown json type and the Node engine minimum. Report independently how many the unaided writer recovers. The shared-object and one-segment claims must fail.

Use a dedicated development proxy on an unused port. Keep the tighter follow-up ceiling on both limit settings. Use `EVAL_BUDGET_NAME=skill-topics-101657be` and point `INSPECTION_EVAL_LEDGER` at the expanded absolute location of the same private `~/.carlnotes/eval-audit/skill-topics-101657be.sqlite`. The existing inspection guard requires the ledger setting. The ship meter otherwise defaults to $15 and uses its own path. Test path identity, permissions, restarts and one charge per attempt before paying. Use a single metering hook per request. Stop before a missing price or held amount could exhaust the allowance. Keep results and report all unrun suites with prices last. Cap interruptions are incomplete.

## Risks / Trade-offs

- A stale role, client or editor can submit hidden fields. Check current access and the optimistic version in the transaction, and regression-test both clients and forged requests.
- A check proves only its observed behavior. Refuse unrelated instructions or broad claims. Test negative cases against the real package.
- Endpoint coverage can miss an intermediate regression, and metadata can be compromised. Retain the exact observations and content digests, split ranges on counterevidence and revalidate drift. A publisher actively forging its own package behavior is beyond a black-box check.
- Executable dependency code can attack a runner. Verify the sandbox with hostile inert controls, keep the trusted result writer outside and classify missing isolation as not run.
- GitHub can merge before a scheduled withdrawal. Disable auto-merge on stale proposals as soon as possible, suppress locally and reconcile the landed tree. A public copy can outlive a withdrawal. Polling delays visibility.
- Rules and branch restrictions require owner setup. Effective rules may omit details with limited grants. Prefer a visible blocker to a broader token. Confirm the trusted source, protected paths, merge policy and job on the first real repository run.

## Migration Plan

1. On apply, revisit this plan and the saved request. Isolate database work per `packages/db/AGENTS.md`. Generate one additive migration, bring in main again and recheck the ordinal and ledger before handoff. Replay only in isolation. Leave the shared database and production Scans to Evan.
2. Prepare the existing empty skills clone in `~/projects/carlnotes/.claude/worktrees/skills` locally. Initialize only if absent. Use `logs/skills` if local write access fails. Include the MIT license, README, correction policy, author guide, pinned workflow and harness. Test locally and use fake GitHub responses. Neither repository is committed or pushed by this session.
3. Evan publishes the trusted bootstrap and checks its default-push result, requires **Verify package skills** with the controls above and enables **Allow auto-merge**. He installs the second App on that repository only. Document grants and worker-only Doppler keys in deployment instructions and placeholders in `.env.example`. No customer configuration changes.
4. Evan deploys the migration and backwards-compatible reads before activating writers. Start the isolated publisher with verified access. Evan can open Edit topic on Hono, Drizzle ORM and Expo and verify the intended npm names (`hono`, `drizzle-orm`, `expo`) before saving. Preserve their IDs. Do not seed duplicates or script assignments. Exercise New skill separately with isolated data. Observe backfill, PR, check, merge, readback, install and removal. Evan runs real Scans after deployment.
5. To roll back, suspend new extraction, cancel pending auto-merge and withdraw via checked PRs where needed. Disable the publisher and revoke credentials. Hide affected projections. Roll back application code while keeping additive records, spend history and permanent exclusions for reconciliation.

## Open Questions

| Choice | Default pending review |
| --- | --- |
| Which Topics qualify? | New skill creates public Scan Topics. An admin can set or clear Package on an already public Scan Topic they may edit. Keep ordinary listing thresholds. |
| How does a Skill become private? | Clear Package first and save, then change visibility separately. Preserve ordinary Topic content and permanent retirement keys. Reject implicit clears through tools. |
| What if the package name changes? | Replace atomically on an authorized edit after verification. A failed replacement leaves the prior package intact. |
| Which old major versions count? | Positive seven-day npm version usage or a stable active distribution tag. Use known tags and record a gap when usage is unavailable. |
| How much work runs automatically? | One Journal-sized live hold, a separate bounded platform backfill per Topic and package, and five-minute publisher polls. Retain a partial cursor on exhaustion without renewing its allowance. |
| Which releases and checks qualify? | Open stable major intervals with an explicit checked-through version, zero-model rechecks and a narrower interval on failure. |
| What if policy cannot be verified or a proof is unavailable? | Leave the proposal blocked, report why and retry on schedule. Keep the last verified public revision only while it remains valid. |
| Where should install and correction links lead? | One CLI selector per persisted slug, its confirmed repository folder and source-linked correction issues. No intake automation. |

## Follow-up on the entry writer

The original writer found two of nine changes and verified one. Use the existing Opus 5.6 full-read route for every step, including repairs. Refuse a different deployment or unknown pricing. The writer first enumerates short change lines and supplies one corresponding proposal or gap per line in a single response. This keeps each source read and charge together. Persist the excerpt, covered lines and outstanding proof against the original extraction, guarded by its assignment. Never pass grader labels to the writer.

Validation may return a rejected proposal for one correction with precise reasons. A failed first check may receive one more correction with its per-version observations on a later publisher run. Reserve each physical call under a unique operation key. Failed repairs cannot restart the cycle. Keep real release regressions deterministic and unrun observations pending. Store unresolved lines privately. Show the count, never source text or untrusted diagnostics, through the existing failed-check table.


## Verification limits

A truncated completion retains only delimited, independently valid JSON entries. The rest of its named changes remain gaps. If a method name is too short to establish the subject, require one exact qualified call in both the excerpt and the program plus the receiver and method in the advice. Then run the same claim checks. A model cannot use a short name alone to broaden a match.

The mobile menu reuses the native select trigger with its outline Button as the child. Its touch target and label use the same Button implementation as a member's plain Inspection action. Each Source link identifies its entry for screen readers. Device focus, accessibility announcements and touch geometry require native verification.
