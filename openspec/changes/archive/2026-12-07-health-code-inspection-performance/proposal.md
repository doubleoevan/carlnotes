# Proposal

## Why

Teams that prompt their fixes have no one who reads the whole repository first. A Topic today reads the web about a
subject, and nothing reads the team's own code. This change adds the first inspection kind, Performance: Carl reads a
public GitHub repository, the two hosts talk the team through what he found in a long podcast episode and its topic
video, and each chapter with something to fix has a button that shows a free Fix Prompt for the team's coding agent,
built at once from what Carl found. It also adds the plan that pays for it and the shared parts that the Security and
Upgrades inspection kinds reuse.

## What Changes

- **A fourth plan.** `enterprise` ranks above `premium` and includes everything in it: 29900 cents a month, 299000 a
  year, a 25000 cent monthly budget shared by Scans and inspections, Premium's Scan limits and cutoff shares, and one
  inspected repository. Stripe sells it from configured prices. The app's stores do not sell it.
- **The plans page.** A fourth plan card after Premium in the same row, from the shared `PlanCard` on web and mobile,
  titled "Enterprise" with the tagline "Carl reads your code.", with its own eight lines and "More repos? Let's
  talk." above its button. The Feature windows table gains an Enterprise column
  and two rows, and its last row reads "Every brew and inspection pauses until the 1st".
- **A monthly budget cutoff kind**, `manualInspections` at 80%, with no share on the other plans. The scheduled
  inspections still to start this month reserve their cost, so a manual inspection pauses before a scheduled inspection
  is skipped. An inspection's podcast episode and topic video skip the podcast cutoffs.
- **Inspection Topics.** A Topic made from a public GitHub repository url and an inspection kind, for a user on the
  Enterprise plan. It has a Topic Repository, no Sources, and no Scans. The whole repository is read unless the user
  picks some of its detected modules, which a repository over the inspection size limit of 40 MB, a limit against abuse
  alone, must do. The picked module paths are stored on the Topic Repository. A repository
  that is archived, private, deleted, or grown past the limit pauses its Topic Repository with a pause reason,
  `archived`, `unavailable`, or `oversized`, and the owner is told.
- **The Inspection**, one execution at one commit SHA, in its own Temporal workflow. It pins the default branch's
  commit, skips a scheduled start if the commit has not moved, stores a snapshot of the picked files, reads the
  repository's releases from GitHub and its site and docs through Exa, finds Inspection Findings through LiteLLM on the
  kind's alias, Claude Fable 5.2 by default, in an agentic read that lists, searches, and reads the whole repository
  with read-only tools across many turns, compacting its context as it goes and bounded by a spend limit, verifies each
  against the snapshot, rechecks the stored ones it did not report, compares them, records the podcast episode, renders
  the topic video, and emails the Topic's email recipients. It bills the Topic's owner whoever started it, and it starts
  only if a reservation that covers the pass, the podcast episode, and the topic video fits the owner's budget.
- **Inspection Findings.** Each names a file, a symbol, and one mechanism from a closed list. A fingerprint of the
  inspection kind, the file path, the full symbol name as reported, and the finding type identifies it across
  inspections, never a line number. Its status is open, fixed unverified, fixed, dismissed, or reopened. The owner or a
  member of the Topic's owning Team marks one fixed or dismisses it with a reason, and the next inspection confirms or
  reopens it. They live in their own tables, not in Topic Memories.
- **The inspection podcast episode.** One chapter for each open finding, up to 12 chapters and 50 minutes, with a
  cold open on what the repository is and a sign-off on what the findings share. It has a short theme cue at its start
  and end and no music between chapters or under speech, chapter markers in the audio file, and a script check that
  keeps each chapter to its planned finding and fails the podcast episode before it drops one. An inspection with
  nothing to fix records one short chapter on how the repository is built.
- **The inspection topic video.** Diagrams drawn from the architecture read, highlighted code from the pinned commit,
  motion only where the narration describes motion, and chapter markers in the video file.
- **Fix Prompts.** A "Fix prompt" button on each actionable chapter and each open finding, for the owner and the members
  of the Topic's owning Team. Code builds the Fix Prompt at once from the finding's stored fields, with no model call
  and no read of GitHub, so it is shown at once, stored nowhere, and free. It comes in two formats, an agent prompt and
  a GitHub issue, in a measure-first shape whose first step checks that the issue still holds. Beside it is a table of
  tested models and efforts that an admin edits. Every format opens with a paragraph that marks the repository's text as
  untrusted data.
- **Claude through LiteLLM.** The first Anthropic aliases in the proxy, one for each role: an inspection kind's full
  read, its other reads, its finding titles, and the inspection podcast episode's script. The config maps each alias to
  a model and sets its four prices, so a model swap is a config change and a proxy restart with no app deploy. The read
  calls the proxy's Anthropic Messages route for compaction and cache breakpoints, and it is the first pipeline call
  that binds tools. One dedicated Anthropic key, `CODE_INSPECTION_API_KEY`, lives on the LiteLLM service alone.
- **An evaluation set** of three fixture repositories with planted issues and clean look-alikes, and a script that
  scores found, missed, and wrongly flagged.
- **Admin console.** For each inspection kind and week: the share of findings dismissed as false positive, the share of
  findings that an inspection now has as fixed, and inspection spend. An editor for the model recommendations.
- **MCP.** Five tools: create an inspection, read its findings, read a Fix Prompt, mark a finding fixed, and dismiss a
  finding.
- **Web and mobile.** Create an inspection with its estimate and the optional module picker, confirmed before anything
  is charged, play the podcast episode and topic video, read the findings with their statuses, open the Fix Prompt
  dialog, mark fixed, dismiss, and restore.
- **Docs.** A Health Code Inspection page, the plans page with the new plan, the MCP guide with the new tools, and the
  domain-model skill with the new nouns.
- **A billing fix this plan needs.** A Stripe subscription's plan is read from its price, so a Customer Portal switch to
  another plan changes the user's plan.

## Capabilities

### New Capabilities

- `repository-inspections`: inspection Topics and their Topic Repository, the repository reader, module detection and
  the inspection size limit, the Inspection's lifecycle, its snapshot and context, its schedule, its skip rule, its
  start gate and pauses, who it bills, repository changes, its record of who started it, the inspection Topic's page,
  and the new inspection dialog.
- `inspection-findings`: what an Inspection Finding must name, the finding pass with its model and limits, how a report
  is verified, the fingerprint, the statuses, the recheck, the architecture read, the comparison with stored findings,
  mark fixed, dismiss, restore, the reads, and the findings list.
- `inspection-podcast-episodes`: the podcast episode an Inspection records: the hosts' parts, the chapters, the script
  check, the highlight each finding chapter returns for its topic video, what is never read aloud, its length, its theme
  cues, its embedded chapters, its transcript, its GitHub permalinks, and the queues its script activities and its
  encode wait in.
- `inspection-topic-videos`: the topic video of an inspection podcast episode: diagrams, code stills, motion, timing,
  and embedded chapters.
- `fix-prompts`: the Fix Prompt: its button, its read, its build from the finding's stored
  fields, its formats and shape, the untrusted data paragraph, the model lines, and the dialog.

### Modified Capabilities

- `subscription-billing`: the fourth plan's key, name, price, budget, repository limit, and plan card, checkout for it,
  the plan read from a Stripe price, and Inspection spend in the monthly sum.
- `monthly-budget-cutoffs`: the new cutoff kind and every cutoff share, Inspection cost toward every cutoff, the order
  of a manual start's checks, the inspection estimate, the reserve for scheduled inspections, the Enterprise column and
  renamed row of the plans page table, inspection podcast episodes outside the podcast cutoffs, and the paused mic of a
  Premium user who can buy a higher plan.
- `activity-page`: the spend meter's Inspections segment, its new cutoff line with its tooltip, the dashed circle of a
  cutoff the reserve lowers, and its spent line.
- `store-subscriptions`: the app shows the Enterprise card and never sells it, the Enterprise plan has no store
  product, one shared rule decides an upgrade offer, and the app offers an inspection only to a user who may create one.
- `authorization`: the plans catalog with a fourth rank, the four inspection capabilities, no inspection role from a
  Team that a Topic is only shared into, the removed `isPremiumPlan` helper, and inspection Topics outside the daily
  topic limit.
- `domain-schema`: the plan value, the new tables and columns, and the rows of an inspection podcast episode and its
  chapters.
- `scheduled-scans`: the sweep leaves inspection Topics out of Scan scheduling, starts scheduled inspections after it
  reads each Topic's commit, deletes old snapshots, and counts inspection spend, and an inspection Topic's creation
  opens no Scan.
- `topic-publishing`: a public inspection Topic is shown once it has a published Podcast Episode.
- `seo`, `feed-homepage`, `podcast-episode-search`: the same shown rule where each states the three Findings minimum on
  its own.
- `topic-editing`: the topic limit's plan list with an inspection Topic counted against it, an inspection Topic's edit
  form and the changes its save refuses, its delete dialog's counts, and its Edit topic option opening the form.
- `topic-detail-page`: an inspection Topic's page leaves out the Scan sections and the private chat panel, its info card
  shows no prompt row, and its page read tells a signed-in user what they may do with an inspection.
- `topic-memories`: an inspection Topic has no Journal and no Journal button.
- `personal-sources`: Personal sources never match an inspection Topic, and the plan card and API key lines that named
  Premium as the top plan.
- `mobile-feed`: the app's Plans screen with a card it does not sell.
- `mobile-chat`: the app's New topic choices, with the third shown to whoever may create an inspection, and Edit topic
  opening the form on an inspection Topic.
- `social-sharing`: a shown inspection Topic's canonical url.
- `scan-history`: an inspection Topic's page has no manual Scan control and no Journal button.
- `topic-creation-chat`: the New Topic button's third choice, on every page and from a team page.
- `podcast-episode-rendering`: the requirements that say every Podcast Episode comes from a Scan, and the removal of an
  inspection podcast episode.
- `podcast-episode-pages`: an inspection podcast episode's chapters, totals row, and transcript on its page, what its
  page read tells a user they may do, its actionable chapters, and a visitor's shared copy of the page.
- `podcast-feeds`: a chapter of an inspection podcast episode links its lines on GitHub.
- `topic-video-rendering`: the montage, crossfade, caption break, and cutoff requirements apply to a Scan's Podcast
  Episode.
- `observability`: an inspection podcast episode's trace is grouped by its Inspection.
- `emergency-switches`: what the podcast episode pause and the topic video pause do to an Inspection and tell its user,
  and Anthropic and GitHub in the runbook's list of quotas the app does not own.
- `account-closing`: the inspection rows that go with the account, and the rows on another owner's Topic that stay with
  the user reference cleared.
- `status-reads`: the Inspection's status read and its poll.
- `stale-work-reaper`: the Inspection as a reaped kind, its limit, and what a restart keeps.
- `deploy-mechanics`: the inspection queues in the main queue group, where an inspection podcast episode records and its
  topic video renders, and `CODE_INSPECTION_API_KEY` on the LiteLLM service alone with no key to fall back to.
- `injection-defense`: the bounded read-only tool loop, repository text inside the delimiter, and the fixed line after
  every tool result.
- `spend-reservations`: the Inspection's reservation.
- `eval-harness`: the fixture repository evaluation.
- `admin-console`: the plan picker, Inspection cost in the cost this month, the inspection outcomes by week, and the
  model recommendations editor.
- `mcp-server`: the five tools, the tool counts, and the changes that `edit_topic` refuses on an inspection Topic.
- `email-delivery`: the inspection email and the three notices to an owner.
- `docs-site`: the Health Code Inspection page, the new tools in the MCP guide, and the Enterprise plan on the plans
  docs page.

## Impact

- **Contracts**: `enums.ts` (plan, inspection kind, statuses), `plans.ts`, a new `inspections.ts`, `fixPrompts.ts`,
  `inspectionWork.ts`, route contracts, `podcastEpisodes.ts` (optional fields), `admin.ts`, `statusReads.ts`. The
  inspection response enums a later row extends are declared with `displayEnum`. The frozen api contract
  `contracts/0.1.0.json` is written again, which `contracts/releases.json` allows while it lists no submitted version.
- **Authorization**: four capabilities in the gate, `inspection:create`, `inspection:start`, `fixPrompt:read`, and
  `inspectionFinding:update`. The last three follow `toTopicEditRole`: the owner and the Topic's owning Team.
  `inspection:start` also needs an owner whose plan inspects.
- **Database**: the `plan` enum value and a new `inspection_kind` enum. Five new tables: `topic_repositories`,
  `inspections`, `inspection_findings`, `inspection_finding_events`, and `fix_prompt_model_recommendations`. On
  existing tables: `topics.inspection_kind`, `episodes.kind`, `episodes.inspection_id`, `episodes.inspection_visuals`,
  and a nullable `episode_chapters.resource_id` with `inspection_finding_id`. Among the new tables' columns: the Topic
  Repository's `module_paths`, `paused_at`, `pause_reason`, `commit_checked_at`, `inspected_commit_sha`, and
  `budget_notice_sent_at`, `inspections.restarted_at`, `inspections.findings_written_at`, and a partial unique index on
  `inspections(topic_id)` for an Inspection under way.
- **Pipeline and worker**: a new `packages/pipeline/inspections/`, two workflows with their activities on two new
  queues, inspection branches in the podcast encoder and the topic video renderer, a sixth reaped kind, and a sweep
  stage.
- **Models**: four `health-inspection-*` aliases and the script's `code-inspection-model` with its fallback alias in
  `litellm-config.yaml`, each with its model, its reasoning effort, its four prices, and `CODE_INSPECTION_API_KEY`.
  `inspectModel` picks the alias by inspection kind and role, and `inspectionScriptModel` returns the script's alias,
  so no model name and no effort is in code. The app reads each alias's prices from the proxy's
  `/model/info`, and `budget.ts` prices a call at them. New prompts go under `packages/models/prompts/`.
- **Spend**: one reservation kind, `inspection`, whole or refused, and `inspections.cost` in the monthly sum.
- **Api**: `apps/api/inspection/`, billing, the admin routes, the status routes, and `apps/api/mcp/inspectionTools.ts`.
- **Web and mobile**: shared components in `packages/core/components/` with both apps' adapters, the plans page, the
  topic page, and the podcast episode page.
- **Dependencies**: a diagram renderer that needs no browser, a syntax tokenizer, a monospace font, and a tar reader,
  each chosen in the design. The runtime image gains no Chromium.
- **Outside services**: Anthropic through LiteLLM, the GitHub REST api with `GITHUB_PUBLIC_TOKEN`, a new token that is
  granted no permission, Exa, Stripe prices `STRIPE_PRICE_ENTERPRISE_MONTHLY` and `STRIPE_PRICE_ENTERPRISE_YEARLY`,
  and Resend. The Privacy page lists Anthropic and GitHub.
- **Cost**: about 1,200 cents a megabyte of inspectable text and 400 cents more for a Performance inspection with its
  podcast episode and topic video, $180.98 measured for CarlNotes's 14.9 MB by task 3.2, against a $250 monthly budget.
  A Fix Prompt is free.
