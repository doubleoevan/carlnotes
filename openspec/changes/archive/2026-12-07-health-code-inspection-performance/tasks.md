# Tasks

The user approved design.md D1 to D12 with the amendments that design.md's Amendments at approval lists. Before the
apply, these are in Doppler dev and prd (design.md, Migration Plan): the ids of the Stripe product's two prices,
`CODE_INSPECTION_API_KEY`, which the Northflank `litellm` service alone also holds, and `GITHUB_PUBLIC_TOKEN`, a new
GitHub token that is granted no permission. The release sync's `GITHUB_TOKEN` stays as it is. Groups 2 to 5 build what
every later group reads. Task 3.2 is a spike that stops the apply only if caching, compaction, resuming, or refusals
fail on the LiteLLM Anthropic route. Tasks 1.1 and 8.1 are settled during the apply, and each choice is recorded under
design.md's Apply decisions, as are the five open details of amendment 4. A path marked "new file" or "new folder" does
not exist before its task, and a name that a task says to add or write is new. Every other path, function, constant,
test, script, and command named below was confirmed in the code on 2026-12-03.

## 1. Guards and the domain words

- [x] 1.1 Read `contracts/releases.json`. If it lists no submitted, released, or retired app version, the change ends
  with `bun run contract:freeze` (design.md D23). If it lists one, the plan value and the two cutoff kinds would extend
  strict response enums a released app reads: settle it during the apply without stopping, by declaring those enums
  with `displayEnum` so that app reads a new value as a label. Record which held and the choice under design.md's Apply
  decisions. Verify the file's content against what is recorded
- [x] 1.2 Add every row of design.md D1's table to `.agents/skills/domain-model/SKILL.md`: Inspection, inspection kind,
  inspection Topic, Topic Repository, pause reason, Inspection Finding, finder, fingerprint, status, dismissal reason,
  Inspection Finding Event, risk place, Fix Prompt, shape, module paths, repository module, inspection size limit,
  inspection estimate, commit SHA, Fix Prompt Model Recommendation, coding agent, script check, and the Enterprise plan,
  each with the rejected terms of its row's last column. Add the plan sentence under Layering rules
  (`free`/`plus`/`premium`/`enterprise`) and D1's rule for customer copy: "Health Code Inspection" where a page, a
  dialog's title, or an email's subject first names the feature, "Health Code" where space is tight, and a bare
  "inspection" only where D1 allows it. Verify `.claude/skills/domain-model/SKILL.md`, which links to that file, shows
  every row and every line wraps as the file's other rows do
- [x] 1.3 Add a routing table row "Inspection, Inspection Finding, or Fix Prompt" to the root AGENTS.md naming the paths
  this change creates and one rule: `bun run eval:inspection-findings` is started before a change to an inspection
  prompt, the finding pass, or the model an inspection kind calls, with its score committed in that change. Add the new
  folders to the module map lines for `apps/api/`, `apps/worker/`, `packages/pipeline/`, and `evals/`. Verify in task
  13.5 that every named path exists

## 2. The Enterprise plan, its prices, and the plans page

- [x] 2.1 Add `enterprise` after `premium` in `plans` (`packages/contracts/enums.ts`) and its `PLANS` entry in
  `packages/contracts/plans.ts`: rank 3, `MONTHLY_PRICE_CENTS.enterprise = 29900` with the yearly price ten times it as
  every plan's is, `monthlyBudgetCents: 25000`, every other limit equal to Premium's at both billing intervals with
  `canEmailCarl` and `canUseAiAgentApiKeys` on, and a new `repositoryLimit` field (1 here, 0 on the other plans). Add
  `PLAN_NAMES: Record<Plan, string>` ("Free", "Plus", "Premium", "Enterprise") to `plans.ts`. Make `plans.test.ts`
  iterate `plans` in rank order instead of naming three. Verify `bun test packages/contracts/plans.test.ts`, a new test
  that a user on `enterprise` passes each gate that names Plus or Premium (an email to Carl, an AI Agent API key, a
  topic limit of 25, 30 image regenerations a month), and that `bunx tsc -b` names every record keyed by `Plan` still to
  fill
- [x] 2.2 Extend `monthlyBudgetCutoffKinds` (`packages/contracts/plans.ts`) to `spokenQuestions`, `fullPodcastEpisodes`,
  `podcastEpisodes`, `dailyScans`, `manualInspections`, `manualScans`, with shares 0.5, 0.7, 0.85, 0.8, 0.9 on
  `enterprise` and null for the new kind on the other plans. Add its copy to
  `packages/core/lib/monthlyBudgetCutoffCopy.ts`: the table row "Manual inspections pause (scheduled ones keep
  running)", an empty `noShareLabel` so the other plans' cells are blank with no "None" wherever a table of the plans'
  cutoffs is drawn, the meter line "Manual inspections pause", the tooltip in the form of the others, the heading "At
  80%: manual inspections pause" over the bullets "Scheduled inspections keep running" and "Manual inspections come back
  on the 1st", the state line "Next at 80%: manual inspections pause.", the table's last row "Every brew and inspection
  pauses until the 1st", and the meter's spent line by plan: that line for a plan whose `repositoryLimit` is above 0 and
  "Every brew pauses until the 1st" for the rest. Verify `bun test packages/contracts/plans.test.ts
  packages/db/monthlyBudgetCutoffs.test.ts packages/core/lib` with new tests that the kinds keep that order, that the
  new tooltip has its heading and its two bullets, and that a premium user's cutoffs do not list the new kind
- [x] 2.3 Add the value to the `plan` pg enum in `packages/db/schema/columns.ts`, which `users.plan`,
  `billing_subscriptions.plan`, and an Admin Plan Change all read, and run `bun run db:generate`. Verify `bun test
  packages/db/schema.test.ts` and that the migration only adds an enum value and rewrites no row
- [x] 2.4 In `apps/api/billing.ts` build a price's env name from a per-plan word so the keys are
  `STRIPE_PRICE_ENTERPRISE_MONTHLY` and `STRIPE_PRICE_ENTERPRISE_YEARLY`, derive `checkoutPayload.plan`
  (`packages/contracts/payloads.ts`) and `fetchCheckoutUrl`'s plan (`packages/client/billingClient.ts`) from the plans
  Stripe sells so `free` is still rejected, stamp `enterprise` in the subscription's metadata, and keep
  `storeCheckoutPayload` on the stores' two. Add the keys to `.env.example`, the SETUP comment in `billing.ts`, and
  `apps/docs/development-services.md`. Verify `bun test apps/api/billing.test.ts` with a monthly Enterprise checkout
  that includes the overage line and a yearly one that does not
- [x] 2.5 Make `toPaidSubscription` (`apps/api/billing.ts`) read the plan from the subscription's price ids against the
  configured plan prices, falling back to `metadata.plan`. The metered overage price names no plan. Verify new tests: a
  webhook for a Customer Portal switch from the Premium price to the Enterprise price sets `billing_subscriptions.plan`
  and `users.plan` to `enterprise` and reissues the LiteLLM key at that plan's budget, a switch down sets `premium`, a
  subscription with the Enterprise price and the overage price reads `enterprise`, and a subscription with no
  configured plan price keeps the metadata plan
- [x] 2.6 Move each card's lines out of `packages/core/components/PlanCard.tsx` into one list for each plan in
  `packages/core/lib/planCards.ts`: the lines that the `free`, `plus`, and `premium` cards list today unchanged, and for
  `enterprise` the eight lines of the `subscription-billing` delta in order, the last built from `monthlyBudgetCents` in
  the other cards' words, with no monthly Scan total, no Comments line, no image regenerations line, and neither
  Personal sources line. Add "Carl reads your code." to `PLAN_TAGLINES`, which the card draws right under its title,
  take the title from `PLAN_NAMES`, and add an optional `Note` element to `PlanCardElements` for "More repos? Let's
  talk." linking `SUPPORT_MAILTO_HREF` (`packages/contracts/contact.ts`), drawn above the card's action and kept out of
  `PURCHASE_COPY`, the two elements implemented in each app's `PlanCard` adapter with a story each. Verify `bun test
  packages/core/lib/planCards.test.ts apps/web/src/components/account/PlanCard.test.tsx` with a test that the three
  existing cards' lines did not change, `bun scripts/check-purchase-paths.ts`, and `bun
  scripts/check-component-parity.ts`
- [x] 2.7 Widen `apps/web/src/pages/PlansPage.tsx` to one column under `sm`, two from `sm`, and four from `lg`, with the
  Enterprise card after Premium, and take the Feature windows header from `PLAN_NAMES`. Update
  `apps/web/src/components/account/MonthlyBudgetCutoffTable.test.ts` and
  `apps/docs/src/content/docs/account/plans-and-limits.md`: the plans table's last column with no value below Premium's,
  the cutoff table with the Enterprise column and the new row, a sentence under it that a scheduled inspection still to
  start holds its cost back so manual inspections can pause below the table's share, a sentence that the podcast cutoffs
  apply to a Scan's podcast episodes alone, the sentence that the plan is bought on the site and shown in the app
  without a purchase, and both screenshots through the Playwright docs flow. Verify the pinned test passes cell for cell
  and fails on a docs table that reads "None" in a blank cell, that the docs' monthly budgets test covers the plan, `bun
  run build:docs`, and the page at 1280 and 375 pixels wide in the browser
- [x] 2.8 In `apps/mobile/app/plans.tsx` pass `onCheckout` and `storePrice` only for a plan the stores sell, so the
  Enterprise card shows after the premium card with the catalog price and no purchase control at either interval.
  `STORE_ENTITLEMENT_IDS` (`packages/contracts/storeBilling.ts`) stays as it is. Add one shared rule to
  `packages/core/lib/storefrontPurchaseRules.ts`, whether a user has a plan of a higher rank to buy where they are, and
  read it in `toSpokenQuestionsPausedAction` (`packages/core/lib/spokenQuestionsPaused.ts`) in place of `isPremiumPlan`.
  Remove `isPremiumPlan` from `packages/contracts/enums.ts`, which has no caller left. Verify `bun test
  packages/core/lib/spokenQuestionsPaused.test.ts packages/core/lib/storefrontPurchaseRules.test.ts
  apps/mobile/src/storeProducts.test.ts apps/api/authorization.test.ts` with new tests: a premium user on the web opens
  the plans page, a premium user in the app and a user on `enterprise` keep the toast, the four store packages are still
  the full offering, and no store entitlement projects `enterprise`. Verify `bunx knip`, `bun
  scripts/check-purchase-paths.ts`, and the Plans screen in the simulator beside the web page
- [x] 2.9 Fill every other site that names the plans: `apps/web/src/pages/AdminPage.tsx` and
  `apps/web/src/components/table/AdminUserRows.tsx` (the plan select with its four options shown by `PLAN_NAMES`, and
  the toast), the account page's plan line, `apps/api/seed.ts`, `packages/contracts/seo.ts` and `apps/api/seo.ts` (the
  offer's name and price), `packages/db/quotas.ts`, the Storybook fixtures and both apps' `PlanCard` and `AccountPlan`
  stories, `packages/db/aiAgentApiKeys.test.ts`, `packages/db/topicVideoAnimationQuota.test.ts`,
  `packages/pipeline/adminPlanChanges.test.ts`, `apps/api/admin.test.ts`, the `PlansPage.tsx` doc comment, and the docs
  pages that list plans (`get-the-app.md`, `feed/hot-takes.md`, `topics/personal-sources.md`, `topics/email-carl.md`).
  Verify `git grep -n '"premium"' -- apps packages` shows no list of plans that stops at three, that no site builds a
  plan's name by capitalizing its key, and `bun test apps/api/admin.test.ts` with an admin who sets a user to
  `enterprise`
- [x] 2.10 Set a test user to `enterprise` through the admin console's plan change. Verify the account page reads
  "Enterprise", the spend meter shows a $115 budget with the six cutoffs in share order, the AI Agent API keys
  section offers a key, and every Premium feature still works for that user
- [x] 2.11 Update `packages/contracts/AGENTS.md`, `packages/core/AGENTS.md`, `apps/api/AGENTS.md`, and
  `apps/mobile/AGENTS.md` where they name the plans, `isPremiumPlan`, the plan card's lines, or the shared rule for a
  higher plan. Verify `git grep -n isPremiumPlan -- apps packages` finds nothing

## 3. Claude through LiteLLM

- [x] 3.1 Add to `litellm-config.yaml` one alias for each role, each with its model, a timeout, and its four prices,
  `input_cost_per_token`, `cache_read_input_token_cost`, `cache_creation_input_token_cost`, and `output_cost_per_token`:
  `health-inspection-performance-full` at `reasoning_effort: high`, `health-inspection-performance` on Claude Fable 5.2
  (`claude-fable-5-2`) and `health-inspection-security` on Claude Opus 5.5 (`claude-opus-5-5`), which no inspection kind
  calls yet, each of those two at `reasoning_effort: xhigh`, and the script's `code-inspection-model` on Claude Fable
  5.2 at `high`, with `code-inspection-model-fallback` on Claude Opus 5.5 at `high` in `router_settings.fallbacks`. Each
  sets `api_key: os.environ/CODE_INSPECTION_API_KEY`. Add `readLiteLLMModelPrices` to `packages/models/litellmProxy.ts`,
  which reads the aliases' prices from the proxy's `/model/info` with the master key, keeps a read 5 minutes, keeps no
  failed read, and refuses by name an alias that lists fewer than four. Add `inspectModelCost(usage, prices)` and
  `aliasModelCost(usage, prices)` to `packages/models/budget.ts`, so the app prices each call as the proxy bills it,
  with no price as a constant in code. Pass `CODE_INSPECTION_API_KEY` to the proxy in `docker-compose.yml`, which local
  development and CI both start, and start the proxy there and in `infra/litellm/Dockerfile` with `ANTHROPIC_API_KEY`
  and `ANTHROPIC_AUTH_TOKEN` unset, so LiteLLM has no key to fall back to. Make the root script `litellm:restart`
  recreate the proxy container, so a changed key or config reaches it. The app and the worker never read the key. Add it
  to `.env.example`, `apps/docs/development-services.md` with the default models and how to swap one, the README's Stack
  lines, and `apps/docs/deployment.md` as a setting of the Northflank `litellm` service alone, with the path rule that
  restarts that service on a model swap, and with Anthropic and where to read its quota in the Launch runbook's pre-wave
  list of quotas the app does not own. Add Anthropic and GitHub to the table in `apps/web/src/pages/PrivacyPage.tsx`.
  Verify `docker compose config`, `bun scripts/check-dependency-pins.ts`, `bun test packages/models/budget.test.ts
  packages/models/litellmProxy.test.ts` with a test that prices a cache read and a cache write apart from input and a
  test that refuses an alias missing a price, that `git grep -n ANTHROPIC_API_KEY -- apps/api apps/worker apps/web
  packages` finds nothing, and a `curl` of the proxy's `/v1/models` under `doppler run` that lists the aliases
- [x] 3.2 Spike, in two parts. Write `packages/models/inspectModel.smoke.ts` (new file) with the root script
  `smoke:inspect-model`, its `knip.jsonc` entry, and its line in the README's Development section. Every call goes
  through the proxy's Anthropic Messages route on the performance kind's aliases, priced at each alias's prices from the
  proxy's `/model/info`, and the smoke needs `CODE_INSPECTION_API_KEY` on the proxy. First, before group 6, it proves
  the route on a short read of this repository: cache read tokens above zero on every turn after the first, a compaction
  asked for at a low trigger and accepted by the next turn with its compaction block sent back as returned, a pass
  stopped mid-loop and resumed from its stored messages with each assistant message exactly as returned, a refusal read
  as an outcome of its own and never as a finished pass, and a schema-locked call that returns valid output without a
  forced tool choice. If caching, compaction, resuming, or refusals fail, stop the apply and ask, because the read
  depends on them. Second, once task 6.5's finder exists, it runs a full Performance inspection of this repository at
  `HEAD`: the finding pass with the real tools, compaction at 300,000 tokens, and a checkpoint store in a scratch
  folder, then the architecture read. It reads the key's spend from the proxy before and after. Write to
  `openspec/changes/health-code-inspection-performance/apply-notes.md` (new file) the inspectable bytes, the measured
  cost, the duration, the input, cache read, cache write, and output tokens, the turns, the compactions, the findings
  reported, and whether the pass stopped at its Budget, the app's sum against the key's spend change, and from those
  numbers an estimate of a Security inspection on `health-inspection-security`'s default model, Claude Opus 5.5, with
  the same read and of four weekly Upgrades runs. Keep going with the current plan budget and price whatever the cost.
  Verify the app's sum is within 5% of the key's spend change, set the finding activity's attempt to twice the measured
  duration if that is more than 8 hours, and set `INSPECTION_KINDS.performance`'s cents a megabyte from the measured
  cost if it is off by more than a fifth
- [x] 3.3 Add `inspectionKinds` (`performance`) to `packages/contracts/enums.ts`. Add to `packages/models/models.ts`
  `INSPECTION_KIND_ALIASES`, one map from inspection kind to its `{ fullRead, inspection }` aliases, `performance` to
  `health-inspection-performance-full` and `health-inspection-performance`, `INSPECTION_SCRIPT_ALIAS`,
  `code-inspection-model`, with its fallback alias, and `INSPECTION_OUTPUT_TOKENS`, the 64,000 output tokens every call
  to an inspection alias asks for. Add `inspectModel(inspectionKind, litellmApiKey, role)` over the map, on a client of
  the official `@anthropic-ai/sdk`, pinned in `packages/models/package.json` under the release age rule, with its base
  url at the proxy for its Anthropic Messages route, its fetch through the module's LiteLLM fetch, and a request timeout
  of its own apart from `MODEL_TIMEOUT_MS`. Add `readInspectionModelPrices(inspectionKind, role)` over
  `readLiteLLMModelPrices`, `inspectionScriptModel(litellmApiKey)` for the script's alias and its fallback on the
  OpenAI-compatible chat route, and `toServedAlias`, which reads the alias that served a call from the proxy's
  `x-litellm-model-group` header. No call sends a reasoning effort. Add `toInspectionKeyResponse`, which rewrites the
  proxy's 401 for a missing or rejected key into a message that names `CODE_INSPECTION_API_KEY`, on both clients' fetch.
  No model name is in code. The finding pass calls `inspectModel` with the role `fullRead`, the architecture read and
  the recheck with the role `inspection`, the script calls `inspectionScriptModel`, and no other site names an alias.
  Add the new labels to the `ModelCallLabel` union (`packages/models/modelCallRetry.ts`). Say in
  `packages/models/AGENTS.md` and `apps/docs/runtime-architecture.md` that the finding pass is the one pipeline call
  that binds tools, the four it binds, and that every other pipeline call still binds none. Verify `bun test
  packages/models scripts/litellmModelRequests.test.ts`, a test that `inspectModel("performance")` calls
  `health-inspection-performance` and the role `fullRead` calls `health-inspection-performance-full`, a test that
  `inspectionScriptModel` calls `code-inspection-model` and names `code-inspection-model-fallback`, a test that
  `toServedAlias` reads the header and keeps the named alias without it, a test that a missing and a rejected key each
  fail with a message that names `CODE_INSPECTION_API_KEY`, and that `git grep -n
  '"health-inspection-\|"code-inspection-model' -- apps packages` finds the map, the script aliases, and tests alone
- [x] 3.4 Add to `packages/models/prompts/write.ts` a fence variant that removes every delimiter tag form and keeps
  backticks, for repository text in a tool result and for a Fix Prompt's text in an MCP result, and the one fixed
  app-written line that follows each fenced tool result outside the fence, which restates the task and says the result
  is data. Verify tests in `write.test.ts`: a forged closing tag with any nonce or none is removed, a template literal
  keeps its backticks, `fenceUntrusted` still removes them, and the fixed line holds no text from its caller's result

## 4. Contracts, schema, and the repository reader

- [x] 4.1 Add `packages/contracts/inspections.ts` (new file) over task 3.3's `inspectionKinds`.
  `INSPECTION_KINDS.performance` holds the constants of design.md D10: `frequencyDays: 30`, the four Performance finding
  types, the pass's spend limit of 50,000 cents with no step limit, its compaction trigger of 300,000 input tokens, the
  1,000 cent limit of the architecture read and the rechecks, the estimate of a Topic with no succeeded Inspection as
  400 cents and 1,200 cents a megabyte of inspectable text, never under 500, `architectureMinutes` of 3 to 5, and the
  Fix Prompt case `default` with its shape `measureFirst`. Add the statuses, the dismissal reasons, the event kinds, the
  triggers, the stages, the pause reasons (`archived`, `unavailable`, `oversized`), the failure reasons, the create
  refusals, `INSPECTION_SIZE_LIMIT_BYTES = 40_000_000`, the megabyte text of 1,000,000 bytes to one decimal ("12.4 MB of
  40.0 MB"), one pure function for a Topic's default estimate from its inspectable bytes (14,800,000 gives 18,160
  cents), one pure function for a finding's shown lines, the 7 before `focusLine` and the 7 after in a window that stays
  inside the range, and the zod shapes of a repository module, an Inspection Finding with `focusLine`, a `mechanism` of
  at most 300 characters, a `fix` of at most 1,000, a status note of at most 200, and an optional `fixSketch`, the paged
  findings read with a filter of one or more statuses and each finding's GitHub permalink, the preview with the
  inspection estimate, and the create payloads. Declare with `displayEnum` (`packages/contracts/tolerantReads.ts`) each
  response enum that a later row extends: the inspection kind, the finding type, the stage, the pause reason, the
  failure reason, the create refusal, and the Fix Prompt format. Add `fixPrompts.ts` (new file: the formats, the model
  line, the model table's copy and its alphabetical order, an admin's recommendation payload, the read's response, and
  the commit line) and `inspectionWork.ts` (new file: the queue names and the workflow ids, sandbox-safe). List the
  three in `packages/contracts/AGENTS.md`. Verify their new tests, a test that a response with an inspection kind, a
  stage, a pause reason, or a Fix Prompt format that the schema does not know parses as a label, and `bun
  scripts/check-package-boundaries.ts`
- [x] 4.2 Add the `inspection_kind` pg enum built from `inspectionKinds` to `packages/db/schema/columns.ts` and the
  tables and columns of the `domain-schema` delta. `packages/db/schema/inspections.ts` (new file) holds
  `topic_repositories` (the GitHub repository id, owner, name, default branch, and visibility, a copy of the Topic's
  owner and inspection kind under a unique index with the repository id, `module_paths`, `inspectable_bytes`,
  `inspected_commit_sha`, `commit_checked_at`, `budget_notice_sent_at`, `paused_at`, and `pause_reason`), `inspections`
  (the trigger, the status with its failure reason, `stage`, `commit_sha`, the copied module paths, visibility, and
  GitHub owner, the billed user, `started_by_user_id`, `findings_written_at`, `restarted_at`, the cost,
  `inspectable_bytes`, whether the finding pass stopped at its Budget, `finding_usage` as a nullable jsonb of the pass's
  turns, compactions, and tokens, and a partial unique index on the Topic where the status is `running`),
  `inspection_findings` (unique on the Topic and the fingerprint, with `focus_line`, `fix_sketch`, the status, the
  dismissal reason, the Inspection that first reported it, the Inspection and commit SHA that last saw it, the hash of
  the symbol's lines, the not inspected mark, and the note), and `inspection_finding_events`.
  `packages/db/schema/fixPrompts.ts` (new file) holds `fix_prompt_model_recommendations` alone (unique on kind, case,
  and position). Add `topics.inspection_kind` in `topics.ts`, and in `podcast.ts` `episodes.kind`,
  `episodes.inspection_id` under the check that a `scan` row names no Inspection and an `inspection` row names no Scan,
  `episodes.inspection_visuals` as a nullable jsonb column, and nullable `episode_chapters.resource_id` with
  `inspection_finding_id`. No table and no column tracks a snapshot or a read of one. Give each the delete rules of the
  delta: the `inspections` rows kept with the Topic cleared on a Topic's delete and deleted with the user they bill, and
  the reference to a user who only acted cleared. Run `bun run db:generate` and append to the migration the three seed
  rows of design.md D6 at positions 0, 1, and 2. Verify `bun test packages/db/schema.test.ts` with a second `running`
  row for one Topic rejected, that the migration rewrites no existing row, the migration applied to the dev database,
  and the tables listed in `packages/db/AGENTS.md`
- [x] 4.3 Add the new folder `packages/pipeline/inspections/` with `repositoryReader.ts` (new file: the
  `RepositoryReader` interface of design.md D13, `readReleases(repository, limit)` among its reads) and
  `githubRepositoryReader.ts` (new file) over `fetchPublicUrl` (`packages/server/publicFetch.ts`) with
  `GITHUB_PUBLIC_TOKEN`, read through a new settings module in `packages/server/`. The reader never reads the release
  sync's `GITHUB_TOKEN`. It builds each `api.github.com` url from a parsed owner and name, each checked as a GitHub name
  before it enters a request path, follows a redirect only to `api.github.com` or `codeload.github.com`, and sends
  `Authorization` to `api.github.com` alone. It holds the url check (one owner and name on `github.com`), the lookup by
  url and by repository id, the rename redirect, the default branch's commit, the tree listing with its truncated case
  read folder by folder, small file reads, the archive stream, the latest releases with each body as text, and the
  commit count between two SHAs. List the token in `.env.example`, `apps/docs/development-services.md`, and
  `apps/docs/deployment.md` as a new token that is granted no permission and is required for inspections, and add
  GitHub's api rate limit beside Anthropic in the Launch runbook's pre-wave list of quotas the app does not own. Verify
  tests against recorded responses for a renamed and an archived repository, a private and a deleted one that both read
  as not found, a url on another host that sends no request, a missing `GITHUB_PUBLIC_TOKEN` that sends no request, a
  redirect to another host that is not followed, an archive redirect to `codeload.github.com` that is sent no
  `Authorization`, and that `git grep -nw GITHUB_TOKEN -- packages` finds nothing
- [x] 4.4 Add `fixtureRepositoryReader.ts` (new file), which reads a folder and a manifest whose tree hash is the commit
  SHA, with no network. It serves a fixture's releases from its `releases/` folder, each with its body as text, and its
  context pages from the files that its manifest lists. Verify a test that it refuses a folder whose tree no longer
  matches its manifest, and tests that the releases and the context pages come from the folder with no request to GitHub
  or Exa
- [x] 4.5 Add `inspectableFiles.ts` (new file): the rules of design.md D3 as one pure function over a tree listing and
  module paths, returning the files and their total bytes, with one version constant of the rules and the sum of every
  blob size in the tree for the 1 GB check. Every rule reads a path or a blob size, and generated code is told by its
  path alone: a name that holds `.gen.`, `.generated.`, `_pb2.`, or `.pb.`, a `generated` or `__generated__` folder, or
  a `.json` file under a `migrations` folder. Verify a test for each rule: module path, size, extension, folder,
  lockfile, minified, test snapshot, generated name, generated folder, migration snapshot JSON beside a kept `.sql`
  migration, test file, and module `README`, a test that a first line that says generated leaves the file in, that the
  function takes no file content, and that this repository at `HEAD` measures between 12 and 20 MB
- [x] 4.6 Add `repositoryModules.ts` (new file): detection from `package.json` `workspaces`, `pnpm-workspace.yaml`,
  `go.work`, and `Cargo.toml`, files outside every member grouped by top-level folder, the root files as `.`, and each
  module's inspectable bytes. Verify a test for each manifest, for a repository with none, for a glob member, and that
  each file belongs to exactly one module
- [x] 4.7 Add `inspectionSnapshot.ts` (new file). The writer unpacks the archive in a memory-limited child process as
  `packages/pipeline/attachExtraction.ts` does, keeps the inspectable files alone, skips links and device entries, and
  writes `inspections/snapshots/<repositoryId>/<commitSha>/<modulePathsHash>.tar.gz`, where the hash is of the module
  paths and task 4.5's version constant. It fails with `archiveTooLarge` at 1 GB of unpacked bytes read or 200,000
  entries. The reader holds a snapshot's files in memory as a map from path to text, unpacks nothing to a disk, and
  writes a missing snapshot again from the archive. Nothing from a repository is executed, installed, or imported. Pin
  the tar reader in `packages/pipeline/package.json` under the release age rule, and describe the folder in
  `packages/pipeline/AGENTS.md`. Verify tests with a crafted archive that holds a link, a path that climbs out, and
  200,001 entries, that a snapshot holds the same files that `inspectableFiles.ts` measured, that a changed version
  constant gives a new key, that a reader with no snapshot writes one, that a read writes no file to a disk, that a
  fixture with an install script starts no process, `bun scripts/check-package-boundaries.ts`, and `bun
  scripts/check-dependency-pins.ts`
- [x] 4.8 Add `inspections.cost` to `loadSpendSince` and `RecordedSpend` (`packages/db/recordedSpend.ts`), the sweep's
  day spend (`apps/worker/dailySpend.ts`), the reservation check's spent figure, and the admin console's totals and each
  owner's cost. An inspection podcast episode's cost and its topic video's stay on their own rows as Podcast Episode
  spend. Verify `bun test packages/db/recordedSpend.test.ts apps/api/admin.test.ts` with an Inspection in the month's
  sum, counted once for the Topic's owner whoever started it, and still counted after the Topic is deleted
- [x] 4.9 In `deleteTopic` (`apps/api/topic/deleteTopic.ts`) keep the Topic's `inspections` rows with the Topic cleared,
  and delete its Topic Repository and its Inspection Findings with their events. It also deletes the Topic's checkpoint
  objects of the finding pass. In `deleteUser` (`apps/api/users.ts`) let the rows that bill the user go with the user,
  and keep an Inspection and an Inspection Finding Event that the user caused on another owner's Topic, and a Fix Prompt
  Model Recommendation that the user saved, each with the user reference cleared. Neither deletes a snapshot or records
  a snapshot key as pending. Verify new tests for each scenario of the `account-closing` delta and that the owner's
  month still sums a deleted Topic's cost

## 5. Inspection Topics: the gate, the create path, and the reads

- [x] 5.1 Add `inspection:create`, `inspection:start`, `fixPrompt:read`, and `inspectionFinding:update` to the
  `Capability` union, each with its own case in `decideTopicCapability` (`packages/db/authorization.ts`), as the
  `authorization` delta rules: `inspection:create` from a plan's `repositoryLimit` above 0 alone with no repository
  counted, `inspection:start` from `topic:edit` and the owner's plan, `fixPrompt:read` and `inspectionFinding:update`
  from `toTopicEditRole` (`packages/db/topicPermissions.ts`) with no plan need, and an admin passes all four. A member
  of a Team that the Topic is only shared into gets no role for any of them. Verify `bun test
  apps/api/authorization.test.ts packages/db` with the owner, a member of the owning Team, an owner who left the owning
  Team, a member of a Team the Topic is only shared into who is refused the three Topic capabilities, a subscriber on no
  Team, an admin on the free plan, an owner who left the plan, and a user at the repository limit who still passes
  `inspection:create`
- [x] 5.2 Add the new folder `apps/api/inspection/` with `createInspectionTopic` (new file) beside `createTopic`
  (`apps/api/topic/saveTopic.ts`): the user-row lock, the repository limit as a refusal of its own over distinct
  repositories for a non-admin once the repository is known, the topic limit, the unique index's conflict as a duplicate
  refusal, a repository that is archived or not found, which a private one reads as, a tree over 1 GB, picked module
  paths that are over the limit or not a detected repository module, no module paths for a repository over the limit,
  the measured size stored as `inspectable_bytes`, null module paths when none is picked, the default name and the
  code-written
  prompt, a private Topic, no Sources and no first Scan, the topic image render, and `attachDraftTeam`. The create
  writes the Topic, its Topic Repository, and its first Inspection together or nothing: it asks every refusal of task
  6.1's start first, with the trigger `creation`, and a refused start refuses the create whole. Add the routes `POST
  /api/inspection-topics/preview` (the repository and optional module paths, its modules with sizes, the measured size
  of what is picked against the limit, the inspection estimate of that size, the same refusals, and nothing written,
  reserved, or charged) and `POST /api/inspection-topics`, with route
  contracts, `packages/client/inspectionClient.ts` (new file), and the folder in `apps/api/AGENTS.md`. Verify route
  tests signed in through `toSignedInApp` for each refusal in the `repository-inspections` delta, a 401 for a visitor,
  that a refused create leaves no Topic, no Topic Repository, and no `inspections` row, and that a user who fails
  `inspection:create` sends no request to GitHub
- [x] 5.3 On an inspection Topic refuse a manual Scan (web, app, and MCP `start_scan` in `apps/api/mcp/scanTools.ts`),
  Personal sources matching, and a change to the prompt, the frequency, the max results, the podcast switch, or the
  Sources, in the api's update, the MCP `edit_topic` tool (`apps/api/mcp/topicEditTools.ts`), and the chat's Topic Tools
  (`apps/api/tool/`). Its update accepts its name, visibility, Team, image, and tags alone. Leave it out of
  `toScheduledTopicFilter` (`apps/worker/scheduledTopicFilter.ts`) and out of the daily topic limit's count in the gate
  and in `apps/worker/scheduledTopicLimits.ts`. Verify tests for each refusal with its reason named and nothing written,
  a rename with new tags that applies, that a sweep over a database with one inspection Topic starts no Scan for it, and
  that an old inspection Topic takes no daily slot from a newer daily Topic
- [x] 5.4 Extend `isPublicAndShown` (`packages/db/index.ts`), `isPublicAndShownPodcastEpisodeVector`
  (`apps/api/podcast/podcastEpisodeSearch.ts`), and `apps/api/share/pageHeadBuilders.ts` so a public inspection Topic is
  shown once it has a published Podcast Episode, in the Finding minimum's place, and a Topic that is not an inspection
  Topic is never shown by a Podcast Episode alone. Verify tests for the home sections, the owner's profile table, the
  topic search, the podcast episode search, the sitemap, `llms.txt`, the page's `noindex` and canonical, and the public
  MCP topic list, each with a public inspection Topic before and after its first podcast episode, and that the preview
  card and the feed serve it before
- [x] 5.5 Add to the topic read and its page read in `packages/contracts/topics.ts` an optional `inspectionKind`, the
  repository line (owner, name, commit SHA, and for whoever passes `topic:edit` the pause reason and a failed
  Inspection's failure reason), and, in the read that is built for a signed-in user alone, three optional fields:
  whether the user passes `fixPrompt:read`, `inspectionFinding:update`, and `inspection:start`. Verify the contract
  tests, a test that the visitor's shared copy holds none of the three, a test that a member of a Team the Topic is only
  shared into may do none of the three, a test that a subscriber reads no failure reason, and `bun
  scripts/check-contract-freeze.ts` after task 13.1
- [x] 5.6 Add the pause: `paused_at` and `pause_reason` (`archived`, `unavailable`, `oversized`) set by the pin and by
  the sweep's commit read, a "Check again" route for whoever passes `topic:edit` that reads the repository and clears a
  pause that no longer holds, and a route that saves module paths at or under the limit, or none for a whole repository
  at or under it, refuses a save over it, and clears `oversized` unless the tree is over 1 GB. Add
  `packages/emails/inspection-notice-email.tsx` (new file) with the email kind `inspection-notice` in `EmailKind`
  (`packages/emails/email.ts`) and its three notices to the owner alone: paused, as `archived` or as `unavailable` with
  the copy "is private or was deleted", picked modules or the whole repository over the limit, and a scheduled
  Inspection skipped for budget. Each has a subject that names "Health Code Inspection" and the repository as
  `owner/name`, names the repository, links the Topic's page, has no unsubscribe link and no `List-Unsubscribe` header,
  takes its slot from the shared rate limit, and is sent whatever the owner's Subscription's email setting. Add it to
  `previewEmails.ts`, `renderedColors.test.ts`, and `packages/emails/AGENTS.md`. Verify tests for archived, unavailable,
  and oversized, that a private repository and a deleted one store the same reason, that one notice is sent for a pause,
  none while it stays paused, and one more for a pause set again, and `bun test packages/emails`
- [x] 5.7 At an `unavailable` pause set the Topic's visibility to private, refuse a visibility change while that pause
  lasts, in the api's update and in `edit_topic`, and delete that repository's snapshots under
  `inspections/snapshots/<repositoryId>/`. An `archived` or an `oversized` pause changes neither. Verify tests: a public
  Topic whose repository reads as not found turns private and its snapshots are deleted, a visibility change during the
  pause is refused, an archived repository keeps its visibility and its snapshots, and a cleared pause lets the owner
  set the visibility again

## 6. The Inspection: workflow, finding pass, comparison, and budget

- [x] 6.1 Add `packages/pipeline/inspections/startInspection.ts` (new file), the one start for the api and the sweep, in
  this order. First come the refusals, each with no row and no charge: the owner's plan, a paused Topic Repository, an
  admin's recording pause, topic video pause, and an empty speech model, an unchanged commit with unchanged module paths
  for a manual start, unless the last succeeded Inspection recorded that its pass stopped at its Budget or its step
  limit, then for a `creation` or manual trigger a spent budget and then the `manualInspections` cutoff through
  `loadMonthlyBudgetCutoffStatus`, and last the start gate, which needs the owner's remaining budget less their open
  reservations to be at least the Topic's inspection estimate. Then comes the insert of the `inspections` row as
  `running`, with its trigger, `started_by_user_id`, null for the sweep, and the Topic's owner as the billed user
  whoever started it. A conflict on the partial unique index returns the Inspection under way. That index is what holds
  a Topic to one Inspection under way, so a new Inspection may start while the earlier one's topic video still renders.
  Then come the reservation of task 6.16 and `startWorkflowOnce` (`packages/pipeline/temporalClient.ts`) with the id
  `inspection-<inspectionId>`. A rejected reservation or a workflow start that fails marks the row `failed` and releases
  the reservation. The start clears the status read. Add `POST /api/topics/:topicId/inspections` behind
  `inspection:start`. Verify tests for each refusal with no row and no charge: a 402 as a spent budget, a 402 as paused
  past the cutoff and not as short, a 402 with 2350 cents left against a 2400 cent estimate refused as 50 cents short,
  paused for each admin pause, a plan without inspections, 403 and 404, and already under way. Verify that a manual
  start at the commit of an Inspection whose pass stopped at a limit is not refused as unchanged, and that a start while
  the earlier Inspection's topic video renders writes a new row. Verify that two starts a moment apart leave one row and
  one reservation, that a rejected reservation leaves the row `failed`, that a member's manual start bills the owner,
  and that a refused first Inspection leaves no Topic (task 5.2)
- [x] 6.2 Add `apps/worker/workflows/runInspection.ts` and `runInspectionActivities.ts` (new files) with the activities,
  timeouts, and stages of design.md D16 under the workflow id `inspection-<inspectionId>`, each stage written to
  `inspections.stage` with the status read cleared and the reservation replaced as task 6.16 rules, the queues
  `inspections` (two slots) and `inspection-writes` in the main group of `apps/worker/temporalWorkers.ts`, the
  `knip.jsonc` entries, a new `ReportedStage` (`packages/server/monitoring.ts`), the workflow's longest time in
  `packages/pipeline/stageTimeouts.ts`, and the queues in `apps/worker/AGENTS.md`, `apps/docs/deployment.md`, and
  `apps/docs/runtime-architecture.md`. `findInspectionFindings` has 8 hours an attempt and 3 attempts, and an
  attempt that a worker shutdown cuts is scheduled again without counting, as `renderThroughShutdowns` does in
  `apps/worker/workflows/renderTopicVideo.ts`. Each activity returns at once if its output is already stored: the commit
  SHA on the row, the snapshot object, the pass marked complete on the checkpoint, a stored recheck result,
  `findings_written_at`, the podcast episode's row. At its recording stage the workflow waits while an admin's recording
  pause is on, asks again every 15 minutes for up to a day, renewing the reservation's expiry at each ask (task 6.16),
  then fails with the reason `recordingPaused` and keeps its findings. The Inspection is `succeeded` once its podcast
  episode publishes: that write stores `topic_repositories.inspected_commit_sha`, and `sendInspectionEmail` follows. The
  `rendering` stage lasts until the topic video is ready or has failed by the rule of any topic video, and then the
  stage is `done`. A topic video pause that is on at the publish, or a render that fails for good, leaves the Inspection
  `succeeded` with no topic video. A failed Inspection keeps the last stage it reached. Verify `bun
  scripts/check-workflow-bundles.ts`, `bunx knip`, and workflow tests with stubbed activities: the stages in order, a
  retry that repeats no stored output, the wait and its failure after a day, the topic video pause, a render that fails
  for good, a failed Inspection that keeps its stage and leaves `inspected_commit_sha` alone, the reservation released
  on each ending, and no `scans` row written
- [x] 6.3 Write `pinInspectionCommit` and `storeInspectionSnapshot`. The pin is the workflow's first activity: it reads
  the repository by its GitHub repository id, stores a renamed repository's new owner and name, stores `commit_sha`,
  measures the size again with the whole tree's sum, writes it as `inspectable_bytes` on the row and on the Topic
  Repository, and copies the module paths, the visibility, and the GitHub owner onto the row. A pin that is tried again,
  or started again by the reaper, keeps the commit SHA that is already on the row. If it finds the repository archived
  or unavailable, the picked modules or the whole repository over the limit, or the tree over 1 GB, it sets the pause
  and sends one notice, and the Inspection goes no further: it spends nothing, releases its reservation, and ends
  `failed` with a failure reason that names the pause. Verify activity tests with the fixture reader: each pause reason,
  a tree over 1 GB paused as `oversized`, a renamed repository, a retried pin that keeps its commit after a push, and a
  snapshot written twice for one commit and module paths is one object
- [x] 6.4 Move the three Exa callers (`packages/pipeline/ingest/search.ts`, `chat/search.ts`, `suggest.ts`) onto one
  shared client in `packages/pipeline/` (new file), and write `readInspectionContext`: the latest three releases through
  the reader's `readReleases` with no Exa call, and at most three code-built urls read through Exa's contents endpoint,
  which are the repository's homepage and its docs link and changelog link if the README's links name them on the
  homepage's domain or on GitHub. Each release and each page is trimmed to 8,000 characters and fenced, and the Exa
  reads are charged to the Inspection's Budget. A failed read is reported and the Inspection goes on without it. Verify
  the three callers' existing tests still pass, a test that a README with twenty links reads at most three pages, a test
  that a README link off the homepage's domain is never read, a test that the releases make no Exa request, and a test
  that an Inspection whose every context read fails still reaches the finding pass
- [x] 6.5 Write the finding pass in `packages/pipeline/inspections/`. `findInspectionFindings.ts` (new file) looks the
  inspection kind's finder up in one map, a function from the snapshot and the context to verified reports, calls it,
  and then calls `readInspectionArchitecture` (new file) in the same activity and stage. `performanceFinder.ts` (new
  file) is Performance's finder, an agentic read on `inspectModel` through the Anthropic Messages route: the four tools
  over the snapshot's files held in memory, with `readFile` taking a line range and `searchText` a literal substring
  search with a result limit, each result fenced under the pass's one nonce with the fixed line of task 3.4 after it, an
  explicit cache breakpoint on the system prompt and the context with automatic caching of the conversation, server-side
  compaction at 300,000 input tokens with instructions to keep the files read, the open leads, and the risk places, no
  step limit, and a Budget that is the lower of 50,000 cents and the reserved amount less 1,300, with one last step to
  stop at it. The Inspection's row records whether the pass stopped at its Budget, and its `finding_usage` holds the
  turns, the compactions, and the input, cache read, cache write, and output tokens. A refusal by the model ends the
  pass as the Budget does and is never read as a finished pass. A checkpoint object in storage, keyed by the Topic id,
  the commit SHA, and the module paths hash so that one owner's Inspection never reads another's, holds each step's
  messages with each assistant message exactly as returned, its compaction blocks with it, the step number, and the
  Budget, with the step number alone in heartbeat details. A retry, a restart by the reaper, and the next day's retry,
  which is of the same Topic, resume at the stored step at the same commit with the Budget already spent, and a pass
  marked complete is not made again. With each checkpoint write the pass writes its cost to `inspections.cost` and
  replaces the reservation in the same step (task 6.16). An Inspection row that resumes another row's checkpoint records
  only its own calls: the stored spend counts toward the pass's Budget and not toward the new row's cost. The finder
  takes its checkpoint store from its caller, and the evaluation scripts pass none. A checkpoint object is deleted with
  its Topic (task 4.9) and by the sweep 90 days after it was written, as a snapshot is (task 6.9). The architecture read
  is schema-locked with no tools and no forced tool choice. It is given the tree listing with sizes, the manifests and
  READMEs, the verified findings, and a fenced list of risk places. Those come from the optional `riskPlaces` field of
  the loop's final message, each with a path that code checks is in the commit's tree, and one whose path is not is
  dropped. The read is charged first against the limit that it shares with the rechecks, the lower of 1,000 cents and
  what the reservation has left above 300 cents after the pass. It returns components, edges, an ordered list of groups,
  and risk places: a component loses a file path that is not in the snapshot, and a component with no path left is
  dropped. Add the prompts `inspection-performance-findings.md`, which sends a mechanism that depends on code outside
  the module paths to the architecture read as a risk place in its final message's `riskPlaces` field and never to
  `reportInspectionFinding`, and `inspection-architecture-read.md` (new files) with their builders, by the
  prompt-authoring skill, registered in `FALLBACK_PROMPT_TEMPLATES` (`packages/models/prompts/fetch.ts`) and
  `apps/worker/scanPromptChecks.ts`. Verify a test with no model call that the loop binds exactly those four tools and
  the architecture read none, a test that a path outside the snapshot's map or a url reads nothing, a resume test that
  starts at a stored step with its stored Budget, a test that a stubbed refusal keeps the verified findings and sets no
  stored finding `fixed`, a test that a second Topic on the same repository and commit reads no checkpoint of the first,
  a test that a resumed row's cost holds its own calls alone, a test that a risk place whose path is not in the tree is
  dropped, a test that a reserved amount of 11,500 cents gives a Budget of 10,200 and then a limit of 1,000 cents for
  the architecture read and the rechecks, a test that a stubbed pass of 500 turns is not stopped for its turns, a test
  that a stubbed compaction block is sent back as returned and stored on the checkpoint, and that a pass stopped at its
  Budget is still followed by the architecture read
- [x] 6.6 Write `inspectionFindingFingerprint.ts` and `verifyInspectionFinding.ts` (new files) as pure functions with no
  model. The fingerprint is the sha256 of the inspection kind, the file path, the full symbol name as reported, and the
  finding type, joined by newlines. The same file holds the match that the comparison calls before it inserts a report
  as new: the report is treated as a stored row if exactly one stored row and exactly one report in that file and
  finding type share the last segment and one name is the end of the other, and the stored row keeps its fingerprint.
  The symbol's lines, for the stored hash and for the recheck, are the whole file if it holds at most 600 lines.
  Otherwise they are 100 lines around each line that holds the symbol name's last segment as a whole word, up to 600
  lines, with a mark if the read was cut. A `<module>` finding's are its reported range. A repeat report of a
  fingerprint already reported in the pass replaces the first report's fields, which is how the model widens the one
  `<module>` finding of a file and finding type. A `<module>` report is verified by its file, its line range, and its
  `focusLine` alone. Verify tests: the same finding ten lines lower has the same fingerprint, `OrderService.listOrders`
  and `listOrders` in one file are two fingerprints and one finding by the match, `OrderViewSet.get_queryset` and
  `CustomerViewSet.get_queryset` are two findings, a file of 300 lines gives the whole file, a file of 2,000 lines gives
  100 lines around each line with the whole word, a read over 600 lines is cut and marked, a repeat report leaves one
  finding with the later fields, and each of these is refused with a reason the model can correct: a missing field, a
  finding type outside the kind's four, a missing file, a line range past the file's end or over 200 lines, a
  `focusLine` outside the range, a symbol whose last segment is absent from its lines, a `mechanism` over 300
  characters, a `fix` over 1,000, and a `fixSketch` over 15 lines
- [x] 6.7 Write `compareInspectionFindings.ts` (new file) on `inspection-writes`: the table of design.md D15 in one
  transaction under the Topic's row lock, taken `for no key update`, with `findings_written_at` set in it. It reads each
  stored status again under the lock, then applies the pass's reports and the stored recheck results of task 6.15. It
  writes the four counts, an Inspection Finding Event with the Inspection's commit SHA for every change, the hash of the
  symbol's lines, and no `topic_memories` row, and it clears the Topic's shared page copies through
  `clearVisitorPagesOfTopic` (`packages/db/visitorPageCaches.ts`). A finding reported again or found present keeps
  `open` or `reopened`, and a `fixedUnverified` one is `reopened` with the note "marked fixed on <date>, still present
  at <sha>". Absent sets `fixed`, but an absent result from a read cut at 600 lines keeps the status and never sets
  `fixed`. A finding whose latest `markedFixed` event is later than the Inspection's start stays `fixedUnverified`, is
  in no count, and is judged by the next Inspection. A file is gone only if the commit's tree listing does not hold it:
  a stored finding whose file is in the tree but not in the snapshot keeps its status, is in no count, and is marked not
  inspected, and the mark is cleared once a snapshot holds the file again. Before a report is inserted as new, the match
  of task 6.6 treats it as a stored row. A finding with no stored recheck result keeps its status: an `open` or
  `reopened` one counts as still open and a `fixedUnverified` one is in no count. A finding whose file moved is one
  `fixed` and one new, as a renamed symbol is. A dismissed finding reported again with changed lines is marked for one
  mention. Verify a test for each cell of the table, for the present and absent results by status, for a finding left
  unchecked at the limit, for an absent result from a cut read, for a mark fixed after the Inspection's start that stays
  `fixedUnverified`, for a file in the tree and not in the snapshot that keeps its status with the mark, for a report
  under a shorter name that is the stored row, for a moved file that gives one `fixed` row and one new row, for a
  `<module>` finding, for one mention for each change of a dismissed finding's lines, for a member's mark fixed during
  the Inspection that the comparison does not overwrite, and that a second call writes nothing
- [x] 6.8 Add the finding routes in `apps/api/inspection/`: the read behind `loadViewableTopic` with a filter of one or
  more statuses, the latest Inspection's counts, pages of 50 with a cursor, the order by status (`reopened`, `open`,
  `fixedUnverified`, `fixed`, `dismissed`) then impact from `high` to `low` then last seen with the newest first, and
  every field but `fixSketch` with the not inspected mark and each finding's GitHub permalink of its shown lines at the
  commit SHA of the Inspection that last saw it, as one function that task 11.1 also calls. Add mark fixed, dismiss with
  a reason, and restore, each behind `inspectionFinding:update` and under the Topic's row lock that the comparison
  takes. Each writes an event that holds the commit SHA of the Topic's latest succeeded Inspection and clears the
  Topic's shared page copies. Verify route tests for each status transition the delta allows and refuses, that following
  the cursors returns each finding once in order, a 403 for a user who may view and not update, a member of a Team the
  Topic is only shared into among them, a 404 for a user who cannot view the Topic, and that a mark fixed clears the
  visitor's shared copy of the page
- [x] 6.9 Add the sweep stage `startScheduledInspections` to `apps/worker/schedule.ts` under the sweep's job lease, with
  the lease's abort signal checked before each Topic and a Topic that throws reported and passed over. A monthly
  kind's Topic is scheduled at its `scheduledTime` in UTC on the first `scheduledDayOfWeek` of a UTC month after its
  last Inspection started, whatever started it, in a month with no scheduled Inspection yet, and it never gets a
  second scheduled Inspection in one UTC month, counting one that succeeded or is under way and not a failed one. A
  failed scheduled Inspection is started once more a day after it started, and a second failure waits for the next
  scheduled moment. Paused repositories and owners off the plan
  are left out, and an admin's pause leaves the Topic scheduled. For each scheduled Topic the stage first makes the
  once-a-day commit read, which writes `commit_checked_at`, may set a pause, and for an unchanged commit writes no row
  and sends no budget notice. Only then does it ask the start gate, and a Topic that the gate refuses gets the skipped
  notice at most once a UTC month, read from and written to `topic_repositories.budget_notice_sent_at`. Add a second
  stage under the same lease that deletes each snapshot and each checkpoint object of the finding pass 90 days after it
  was written. It reads that time from the object's own last modified time in a listing of the `inspections/snapshots/`
  prefix and of the checkpoints' prefix through `packages/db/store.ts`, reads and writes no table, and reports and
  passes over a failed listing or delete. Verify tests for each rule, that an unchanged commit writes no `inspections`
  row and sends no notice on a short budget, that a second skip in one UTC month sends none and the next month's sends
  one, that a snapshot and a checkpoint object written 91 days ago are deleted whatever read them, and that
  `apps/worker/AGENTS.md` lists both stages
- [x] 6.10 Add the Inspection to `apps/worker/reapedKinds.ts` as the sixth kind, its limit derived in
  `packages/pipeline/stageTimeouts.ts` from its workflow with the reaper's margin. An Inspection's limit is counted from
  its row's write or its `restarted_at`, through its podcast episode's publish: it includes the three attempts of the
  finding pass, the recording workflow's timeouts, the day it may wait at its recording stage, and for a scheduled one
  its chapters' wait for speech. Only the Inspection's row is restarted: a Podcast Episode at `recording` that names an
  Inspection is not read as a Podcast Episode, and the path that fails an Inspection fails its recording with it. A
  restarted Inspection keeps its row, commit, snapshot, and workflow id `inspection-<inspectionId>` and resumes what it
  stored, so two restarts of one row start one workflow. An Inspection under way whose Topic was deleted is failed with
  no restart. A `succeeded` Inspection at its `rendering` stage is never read. Verify `bun test
  apps/worker/reaper.test.ts apps/worker/reapedKinds.test.ts` with a stale row of each kind restarted once and then
  failed, a recording that names an Inspection left alone, a deleted Topic's Inspection failed with no restart, and that
  the file's header comment and `apps/worker/AGENTS.md` name six kinds
- [x] 6.11 Add the `inspection` status read: the kind and its 10 second poll in `STATUS_FIRST_POLL_MS`
  (`packages/contracts/statusReads.ts`), one key for the Topic with a lifetime of 20 seconds, the route in
  `apps/api/status/` that names the Topic and follows it, so a public Topic's is read without credentials, the function
  in `packages/client/statusReadClient.ts`, and `clearStatusReads` (`packages/db/statusReadCaches.ts`) after each stage
  or status write, the write that opens a row and the reaper's writes among them. It returns the status and the stage of
  the Topic's latest Inspection and nothing else. Verify the route returns the stage to a visitor of a public Topic and
  to a user who may view a private one, the response of a missing Inspection to one who may not, the last stage reached
  for a failed Inspection, and `rendering` for a `succeeded` one whose topic video still renders
- [x] 6.12 Add the inspection estimate (the mean total cost of up to the Topic's last three succeeded Inspections with
  their podcast episode and topic video, never under 500 cents, at none the kind's default from the Topic Repository's
  `inspectable_bytes` by task 4.1's function, a failed one never counted) and `loadScheduledInspectionCentsLeft` beside
  `loadDailyScanCentsLeft` (`packages/db/monthlyBudgetCutoffs.ts`): the sum, over the user's inspection Topics that are
  not paused, of each Topic's estimate times the count of scheduled Inspections that its schedule still holds before the
  UTC month ends, from one function that returns 0 or 1 for `performance`. A Topic leaves the sum once its scheduled
  Inspection of the month is under way or succeeded, a failed one puts it back, and a Topic whose commit has not moved
  stays in. Pass it to `toMonthlyBudgetCutoffs`, which takes the lower of the fixed share and one minus that sum over
  the budget, never below zero, for `manualInspections` alone. Verify tests: a mean of 400 cents is held at 500, a Topic
  with none at 2,900,000 bytes estimates 3880 cents and at 600,000 bytes 1120, one repository on a 25000 cent budget
  gives 0.79 before the month's scheduled Inspection and 0.8 once it is under way, a failed scheduled Inspection gives
  0.79 again, a Topic whose commit has not moved stays in the sum, a paused Topic Repository adds nothing, no Scan
  cutoff moves, and a user on another plan gets no `manualInspections` cutoff
- [x] 6.13 Add the three fixture repositories of design.md D7 under the new folder
  `evals/inspection-findings/repositories/` with their manifests and labels, each label a fingerprint,
  `evals/inspection-findings/inspectionFindingsEval.ts` (new file), the root script `eval:inspection-findings`, its
  `knip.jsonc` entry, its section in `evals/README.md`, and its lines in the README's Evals table and Development
  section. The result holds found, missed, wrongly flagged, and cost, `passedRunCount` and `runCount` over 20 labels,
  the 10 planted fingerprints and 10 clean symbols, the commit, whether the tree had changes, and the model ids. The
  script is started by hand and is in neither `bun test` nor the per-push Evals workflow. Write in `evals/README.md`
  and in `.agents/skills/prompt-authoring/SKILL.md` that it is started before any change to an inspection prompt, the
  finding pass, or the model an inspection kind calls, which is the model `litellm-config.yaml` maps to the kind's
  `health-inspection-<kind>` alias, with its score committed in that change. Start it and commit
  `evals/results/inspection-findings.json` (new file). Verify the committed score meets the bar: at least 9 of 10 found,
  no labelled clean symbol flagged, nothing flagged in the package left out, and at most 2 findings outside the labels
  with each read and labelled by a person first. Verify that the script refuses a fixture whose tree no longer matches
  its manifest and makes no request to GitHub or Exa
- [x] 6.14 Add the "Inspections" segment to the account's spend meter: the month's Inspection cost in the Activity
  payload (`apps/api/activity.ts`), `packages/core/lib/spendMeter.ts`, `packages/core/components/SpendMeter.tsx`, and
  both apps' `SpendMeter` adapters and stories, in a color of its own, shown if the month has that cost whatever the
  plan is now. Draw a dashed circle for a `manualInspections` cutoff that the reserve has lowered, with the tooltip,
  list line, state line, and spent line of task 2.2 and the lowered percent in the tooltip's heading and in the state
  line. Verify `bun test packages/core/lib/spendMeter.test.ts apps/web/src/components/account/SpendMeter.test.tsx` for
  each scenario of the `activity-page` delta, `bun scripts/check-component-parity.ts`, and the meter on web and in the
  simulator for a user on `enterprise`
- [x] 6.15 Write `packages/pipeline/inspections/recheckInspectionFindings.ts` (new file) and its activity
  `recheckInspectionFindings`, on the `inspections` queue after the finding pass and before the comparison, inside the
  `comparing` stage, with 30 minutes an attempt and a heartbeat. It is made for a kind whose finder can stop at a limit,
  which Performance's can. For each stored finding that the pass did not report, a file that the commit's tree listing
  no longer holds, or a file that no longer holds the symbol name's last segment, is absent with no call, at the limit
  too. A finding whose file is in the tree but not in the snapshot is not rechecked and gets no result. Otherwise one
  schema-locked call with no tools on `inspectModel`, with the prompt `inspection-finding-recheck.md` (new file, with
  its builder, by the prompt-authoring skill, registered like the others), reads the symbol's current lines of task 6.6
  and returns present or absent, and the stored result says whether the read was cut at 600 lines. A `<module>`
  finding's recheck always goes to the call, over its reported range clipped to the file. Rechecks go `fixedUnverified`
  first, under the limit that the architecture read's cost has already drawn on, the lower of 1,000 cents and what the
  reservation has left above 300 cents after the pass. At the limit the calls stop and nothing fails. The activity
  stores each result and its Budget on the checkpoint object, and a retry skips a stored result. Verify tests with a
  stubbed model: a gone file and a gone symbol make no call, a file in the tree and not in the snapshot makes no call
  and stores no result, a cut read is stored as cut, a `<module>` finding in a file that is still there always makes
  one, the order, a limit that leaves the rest unchecked and fails nothing, a retry that repeats no stored call, and
  that the call binds no tools
- [x] 6.16 Add the `inspection` reservation kind to `RESERVATION_MS_BY_KIND` (`packages/models/spendReservations.ts`)
  with a three hour expiry, and a whole-fit reserve for it: one atomic operation that accepts the amount only if it fits
  in the remaining budget less the open reservations, while every other kind keeps its living rule. A start reserves the
  lower of 52,500 cents and the owner's remaining budget less their open reservations. Each checkpoint write of the
  finding pass and each stage write replaces the reservation, in the step that records the cost, by one for the reserved
  amount less the cost on the `inspections` row, with a three hour expiry that each checkpoint write renews. From the
  `recording` stage on it is 1,500 cents with a 12 hour expiry, renewed at each 15 minute ask while the Inspection waits
  there, so it never ends while the Inspection is under way. It is released once the stage is `done` or the row is
  `failed`, a pin that pauses and a workflow start that fails among them. Describe the kind in
  `packages/models/AGENTS.md`. Verify `bun test packages/models/spendReservations.test.ts` with 52,500 cents reserved
  with room and the whole 25,000 left on the Enterprise budget, two starts on one budget where the second is rejected, a
  chat turn that keeps the soft limit, a recorded cost that is not counted twice, a checkpoint write that moves a step's
  cost from reserved to spent in one step, 1,500 cents held through a five hour wait at `recording` and through a 14
  hour wait for an admin's recording pause and gone 12 hours after its last renewal, and a release on each ending

## 7. The inspection podcast episode

- [x] 7.1 Make a script chapter's `findingId` nullable with optional `chapterKind`, `inspectionFindingId`, and `parts`
  (`packages/contracts/podcastEpisodes.ts`), let `toPodcastEpisodeChapterRows`
  (`packages/pipeline/podcast/podcastEpisodeChapterRows.ts`) write a chapter with no Scan Finding and no Resource, and
  add an optional chapter position and `inspectionFindingId` to a transcript block in `toTranscriptBlocks`
  (`apps/api/share/podcastFeed.ts`). Verify the existing podcast tests pass unchanged and new tests read an inspection
  script through every script reader
- [x] 7.2 Write `packages/pipeline/inspections/planInspectionPodcastEpisode.ts` (new file): one chapter for each finding
  left `open` or `reopened`, ordered by Carl's severity rank, then impact, then last seen, 5 minutes for a `high` one, 3
  for a `medium` one, and 2 for a `low` one, with no architecture or patterns chapter beside them. The plan stops before
  the next chapter would pass 150 planned chapter minutes or 30 finding chapters, with the theme cues outside it. It
  holds the counts for the cold open of each podcast episode after the Topic's first published one, the repository
  modules left out and the risk places, the dismissed findings marked for one line, the count of findings left out, and
  for an Inspection with nothing to narrate one architecture chapter at the kind's `architectureMinutes` maximum. A
  finding left out keeps its row in the findings list with its Fix Prompt (task 10.2). It reads no podcast cutoff.
  Verify tests for 0, 3, and 20 findings, for the order inside one impact, for a second Inspection's counts, and for an
  owner past the Podcast Episodes cutoff whose plan is still whole
- [x] 7.3 Add the prompts `inspection-podcast-episode-outline.md`, `inspection-podcast-episode-segment.md`, and
  `inspection-podcast-episode-hosts.md` (new files) with their builders, by the prompt-authoring skill, registered like
  the others and called on `code-inspection-model` through `inspectionScriptModel`, one alias for every inspection
  kind, which the config maps to Claude Fable 5.2 at `high` by default, each call priced at the alias that served it
  and sent with no effort of its own. The host has read the whole repository, explains the
  architecture, walks each finding, and proposes the fix. The cohost asks whether each finding matters at this size and
  what the fix costs, and concedes if the host's answer holds, not every time. The findings' fields and the
  architecture read's names and risk places are fenced alike, and every chapter's prompt reads the architecture read as
  background, with no chapter for a risk place or for code that is fine. The cold open starts with "This is Health Code:
  the <spoken repository name> <kind> podcast.", the hosts introduce themselves, and it says what the repository is,
  names each module left out once, gives the counts after the Topic's first podcast episode, and leads into the most
  important finding. A reopened finding's chapter says its note. The sign-off runs two to four short turns on what the
  findings share and the one habit that would prevent most of them, gives a marked dismissed finding one line, counts
  the findings left out, and ends on Vienna. The architecture chapter of an Inspection with nothing to narrate names the
  groups in the graph's order, tells the risk places, and says what to keep doing. The segment writer returns with each
  turn the component names it uses and no file path or symbol name, and with each finding chapter the component names
  and edges to highlight and a motion of `flow`, `repeat`, or `none`. No turn holds a file path, an identifier over two
  words, or code, and the title, description, cold open, sign-off, two fixed lines, and goodbye rules of any Podcast
  Episode apply. Identifiers say `host` and `cohost`. Verify `bun test packages/models/prompts` and that
  `podcast-episode-hosts.md` is unchanged
- [x] 7.4 Write the script check and the never-read-aloud check in the segment draft check (new file in
  `packages/pipeline/inspections/`), with no model. The script check is by turn: a turn passes only if each component it
  names is in the architecture read, and a finding chapter's turns belong to its planned Inspection Finding. The same
  code checks each finding chapter's highlights and edges against the architecture read. The never-read-aloud check
  refuses a token that holds a slash and a dot, a token with two or more slashes, a dot followed by an extension from
  the inspectable list, a camelCase or snake_case token over 20 characters, or a backtick. A draft with a failing turn
  is written again twice. After the third draft each failing turn is removed, and no chapter is dropped: a part left
  empty fails the last draft with `RejectedScriptError`. Verify tests: a turn that names a component outside the
  architecture read, a highlight that names an edge the read does not hold, a turn with a path, a turn with a 24
  character identifier, a turn with a backtick, "and/or" and "24/7" passing, a finding chapter that keeps its other
  turns after three drafts, a finding chapter whose part is left empty failing with `RejectedScriptError`, and a draft
  whose turns name no code keeping its chapter
- [x] 7.5 Record each part of a finding chapter as its own speech clip and store the parts' start and end seconds with
  the chapter. The cold open records with the first chapter, and the sign-off, the two fixed lines, and the goodbye
  with the last chapter, each split only to keep one call under 8 minutes. A chapter's time runs from its
  first turn to the next chapter's first turn, the last chapter's holds the closing cue, and the opening cue is before
  the first chapter's time. Verify a test that three clips' byte sizes give three contiguous part times that sum to the
  chapter's speech, and a test that a chapter's stored end is the next chapter's start
- [x] 7.6 Give `encodePodcastEpisode` (`packages/pipeline/podcast/podcastEpisodeAudio.ts`) an optional mix: the two
  theme cues cut with fades from the existing theme files in the concat list on the plain loudness path (the first 6
  seconds of `theme-intro.wav` before the first turn and 8 seconds of `theme-outro.wav` after the last), the chapters
  back to back with no cue between them, nothing under speech, and an FFMETADATA chapters file with `-map_chapters`
  whose times include the cues and equal the stored chapter times. Verify a Scan's Podcast Episode's arguments are
  unchanged in the existing test, and that `ffprobe -show_chapters` on a fixture MP3 encoded by the image's ffmpeg lists
  every chapter with its title and times
- [x] 7.7 Add `apps/worker/workflows/recordInspectionPodcastEpisode.ts` (new file), a child of the Inspection's workflow
  that writes the `episodes` row with the kind `inspection` and never short, whatever the Topic's `is_podcast_enabled`
  holds and whatever podcast cutoff the owner has passed. It proxies the existing script, publish, image, and cover
  activities on `episode-recordings`, the chapter activities on `episode-scheduled-chapters` with the Flex tier for a
  scheduled Inspection and on `episode-recordings` with the standard tier for a `creation` or manual one, and the encode
  on `episode-encodes`, with timeouts for 150 minutes in `packages/pipeline/stageTimeouts.ts`. It bills the Topic's
  owner, is given no Comment, signals no Scan email, groups its trace and its Sentry report by its Inspection, and
  starts the topic video's workflow unless the topic video pause is on. On publish the podcast episode takes the Topic's
  next number, joins the Topic's feed, and has its page like any Podcast Episode. Add its `knip.jsonc` entry and its
  lines in `apps/worker/AGENTS.md` and `apps/docs/deployment.md`. Verify `bun scripts/check-workflow-bundles.ts`, that
  `apps/worker/workflows/workflowReplays.test.ts` passes with no new history, and a workflow test with stubbed
  activities for each trigger's queue
- [x] 7.8 Add `packages/emails/inspection-email.tsx` (new file) with the email kind `inspection`, its content builder in
  `packages/pipeline/inspections/` (a subject that names "Health Code Inspection" and the repository as `owner/name`,
  the repository, the commit, the four counts, the first three findings in chapter order shown through `toUnlinkedText`,
  and a link to the podcast episode's page), and the activity `sendInspectionEmail`, which follows the podcast episode's
  publish for every trigger and does not wait for the topic video. It goes through `sendIdempotentEmailCall` keyed by
  the Inspection, in batches of up to 100, each call taking its slot from the shared rate limit, to each active
  subscriber with the Topic's email on who can still read it, the owner among them through their own Subscription, with
  no match on the Subscription's frequency, each copy with its unsubscribe link and `List-Unsubscribe` headers. Add it
  to `previewEmails.ts`, `renderedColors.test.ts`, and `packages/emails/AGENTS.md`. Verify `bun test packages/emails`,
  and tests that a retry sends nothing twice, that an owner with the email off gets none, that an Inspection that fails
  before its podcast episode publishes sends none, that an Inspection that ends with no topic video has sent its email,
  and that no link points at a media url
- [x] 7.9 On the podcast episode page (`apps/api/podcast/podcastEpisodePage.ts`) and the feed's chapters file, show an
  inspection chapter's GitHub permalink where a Scan's chapter shows its Finding: the code still's shown lines at the
  pinned commit SHA for a finding chapter and the repository at that commit for the other two. Its row opens no note,
  and the chapters table's totals row counts the chapters, their length, and the finding chapters as findings where a
  Scan's counts sources. Add to the page read that is built for a signed-in user two optional fields, whether the user
  passes `fixPrompt:read` and `inspectionFinding:update`, and which chapters are actionable by each finding's status at
  the read. Building the page read sends no request to GitHub. Verify a test that the visitor's shared copy holds no
  permission field and no Fix Prompt, a test that a chapter stops being actionable once its finding is marked fixed and
  is actionable again once a later Inspection reopens it, a test of the totals row, and the page in the browser signed
  out, as a user with no role, and as a member of the owning Team
- [x] 7.10 Leave the podcast switch, the share of a Comment with the podcast, and chapter ratings out for an inspection
  Topic: the api refuses each, the script is given no Comment, and a chapter of an inspection podcast episode is never
  eligible for a rating on web or mobile. An inspection podcast episode is removed like any Podcast Episode, and its
  removal changes no Inspection, Inspection Finding, or Inspection Finding Event. Verify route tests for each refusal,
  that an Inspection records its podcast episode with `is_podcast_enabled` false, and that a removed inspection podcast
  episode leaves its findings' statuses as they were
- [ ] 7.11 Map the chapters one to one to the findings they narrate. Before the save, check that the script's chapters
  are the plan's chapters in order, each naming its planned `inspectionFindingId`, and throw if not. A chapter whose
  speech fails for good fails the podcast episode. The film draws no patterns chapter, and its cold open shows the first
  finding chapter's first part. `inspectionChapterKinds` keeps `architecture`, `finding`, and `patterns` so a stored
  script parses. Verify tests: two planned findings publish as two chapters in order, a missing chapter and chapters out
  of order each fail the save, a chapter whose speech fails for good fails the podcast episode, and a stored script with
  a patterns chapter still reads

## 8. The inspection topic video

- [x] 8.1 Spike. Render a 12 node graph through `@terrastruct/d2` under the pinned Bun, with remote icons and imports
  off, and rasterize its SVG with `@resvg/resvg-js`. Verify the PNG shows every node label and edge in the bundled
  fonts. If the package does not load under Bun or resvg drops text or styles, pin the D2 binary in the Dockerfile's
  `media-tools` stage instead and verify the same PNG from its SVG. Settle the choice during the apply without stopping,
  record it and why under design.md's Apply decisions, pin the one chosen under the release age rule, write which one
  was chosen in `packages/pipeline/AGENTS.md`, and verify `bun scripts/check-dependency-pins.ts` and `bun
  scripts/check-package-boundaries.ts`
- [x] 8.2 Write `packages/pipeline/topicVideo/inspectionDiagrams.ts` (new file): the graph's zod shape of nodes, edges,
  and ordered groups, D2 text written by code with generated node ids (`n1`, `n2`) and every name a quoted label with
  its quotes, backslashes, newlines, and `$` escaped and cut to 60 characters, one SVG for each node group as it appears
  and for each highlight by changing styles alone, a node in no group with the first group and an edge once both its
  ends show, a graph of over 40 nodes drawn as its groups alone, and the PNG stills. Verify tests that a node name with
  D2 syntax in it is escaped, that a graph of 41 nodes shows its groups and no node, that the renderer makes no network
  request, and a snapshot test of the D2 text
- [x] 8.3 Pick the monospace font from the design's two, add its TTF and license under
  `packages/pipeline/assets/fonts/`, pin Shiki in `packages/pipeline/package.json` under the release age rule, and write
  `inspectionCodeStills.ts` (new file): the shown lines of task 4.1's function, which are the 7 lines before
  `focusLine`, that line, and the 7 after in a window that shifts to stay full inside the finding's range, a shorter
  range shown whole, each line cut to 200 characters, Shiki's `codeToTokens` with plain text if tokenizing throws or
  takes over 2 seconds, rows of spans through `toCardElementPng` as text alone, the lower third with the file path and
  the shown lines, and the same still for a `fixSketch` with the lower third "Sketch" and the file path. Verify a still
  for a TypeScript and a Python fixture by eye at 1280 by 720, a test that a 40 line range with `focusLine` 150 shows
  lines 143 to 157, a test that a `focusLine` on the range's last line still shows 15, and a test that a line of 5,000
  characters is cut and drawn
- [x] 8.4 Store each chapter's D2 text, highlights, code lines, and `fixSketch` in `episodes.inspection_visuals` once
  the podcast episode publishes, a jsonb column apart from the script that no route returns. Verify a test that a
  render, a second render, and a rebuild read no snapshot and make no model call for a chapter, that a read of the
  script holds no visual, and that no api response holds a code still's lines
- [x] 8.5 Write `inspectionChapterImages.ts` and `inspectionChapterShots.ts` (new files): `plannedShots` from the parts'
  times with no cut moved to a caption break, the static still with `zoomLimit: 1`, the system map's groups at an even
  split of the architecture chapter's first clip in the graph's order joined by the existing crossfade, the `blend`
  pulse for a chapter whose motion is `repeat`, the dot overlay along points sampled from the edge's SVG path for one
  whose motion is `flow`, no motion for `none`, the fix's 10 frame crossfade from the code still to the "Sketch" still
  or with no sketch from the highlighted slice to the plain one, the cold open on the first finding chapter's first
  part, a lower third while its still is on screen with the chapter's title on a diagram still,
  and the host illustration with its steam for the last 3 seconds of each chapter, the last chapter's holding the
  closing cue. The opening cue plays under the topic video's intro and the closing cue under its sign-off. If an edge's
  path cannot be parsed its edges light in order, a failed motion step leaves the static still, and a still that fails
  to draw is replaced by the host illustration with its steam. None of these fails the render. Verify tests of the
  ffmpeg arguments for each row of design.md D18's table and for each fallback, and a test that an inspection chapter's
  cuts equal its parts' times while a Scan chapter's cut still moves to a caption break
- [x] 8.6 Branch `renderFilmFiles` on the podcast episode's kind through `renderChapter`, left-join `resources` in
  `loadVideoChapterRows`, and skip `prepareChapterImages` for an inspection chapter, which fetches no Resource Image,
  draws no generated image, and calls no model at a render or a rebuild. The topic video's own image is drawn as any
  topic video's is, the seek bar tooltip of an inspection chapter shows the podcast card, the topic video pause and the
  render's failure handling apply as to any topic video, and no render version is added. Verify the existing topic video
  tests and the four replay histories pass unchanged, a rebuild test that makes no vision or video model request, and
  that a render of a three chapter inspection fixture plays
- [x] 8.7 Add the FFMETADATA chapters input to `toFilmMuxArguments` and the explicit map to `toFilmRemuxArguments`
  (`packages/pipeline/topicVideo/videoEncode.ts`) for an inspection's topic video alone. Verify `ffprobe -show_chapters`
  on the rendered fixture and on its rebuild, and that a Scan's topic video's arguments are unchanged
- [x] 8.8 Show each finding chapter's GitHub permalink, the code still's shown lines, in its row beside the player and
  at its transcript heading, in both apps. Verify the link opens those lines at the pinned commit SHA on web and in the
  simulator, and that the topic video plays in the shared player on the podcast episode page and on the inspection
  Topic's page
- [x] 8.9 Render a 50 minute inspection fixture on a machine limited as `temporal-films` is. Verify the peak temp disk
  is under 1 GiB and the render finishes inside the activity's timeout, and write both numbers in
  `packages/pipeline/AGENTS.md` and `apps/docs/film-rendering.md`. If either fails, stop and ask
- [x] 8.10 Describe the inspection branch in `packages/pipeline/AGENTS.md` and `apps/docs/film-rendering.md`: the
  diagram renderer, the code stills, the font, the timing from the parts, the stored visuals, and the fallbacks. Verify
  each path they name exists and `bunx knip` reports nothing for the new modules and dependencies

## 9. Fix Prompts

- [x] 9.1 Add the cached read of `fix_prompt_model_recommendations` as one ordered list for an inspection kind and case
  in `packages/db/fixPromptModelRecommendations.ts`, kept a minute in Redis across replicas, its zod contract, and the
  admin routes to list, save, add, and delete a row behind `admin:console` in the `mobile_minimum_versions` pattern. A
  save records `updated_by_user_id` and `updated_at`. It is rejected, with the rows unchanged, for an unknown kind, a
  case that the kind does not define, a position that is not a whole number of 0 or more, an empty label, or a kind,
  case, and position that another row holds. Each save and delete drops the cache, and a read that fails returns no
  line. Verify tests for each rejection, that a saved row is in the next read, that the lowest position left leads the
  read once the position 0 row is deleted, that deleting every row is allowed, and that a failed read is read again next
  time
- [x] 9.2 Write the formats in `packages/contracts/fixPrompts.ts`, `agentPrompt` and `githubIssue` as a `displayEnum`,
  and `apps/api/inspection/assembleFixPrompt.ts` (new file), which builds each format from the Inspection Finding's
  stored fields with no model call. Every format opens with the fixed untrusted data paragraph. Then come the commit
  where the finding was last seen, its title, its code location with the permalink at that commit, its impact, its
  mechanism as "What goes wrong", its fix, and the steps of its kind's case in order. Performance's `default` case has
  the `measureFirst` shape: check that the issue still holds, capture the baseline, make the change, measure again, and
  report the difference. The fix sketch comes last under "A sketch of the fix at the issue's commit, quoted from the
  inspection:", in a fence that names the file's language through `toCodeBlockLanguage` and is longer than any run of
  backticks in the sketch.
  Add `toFixPromptCommitLine`, which reads "based on abc1234, the commit where this issue was last seen". Verify
  `apps/api/inspection/assembleFixPrompt.test.ts` and `packages/contracts/fixPrompts.test.ts`: the agent prompt names
  the commit, the issue, the code, and the five steps in order, then the sketch, the GitHub issue links the code and
  lists each step as a task, top-level code, a finding with no title, and a finding with no sketch leave out what they
  lack, a sketch that holds backticks gets a longer fence and a file of no known language a bare one, and the model
  table lists its lines alphabetically under its heading and none without a line
- [x] 9.3 Write `readFixPrompt` in `apps/api/inspection/fixPromptRead.ts` (new file) for the route and the MCP tool: the
  Topic through `loadViewableTopic`, which must be an inspection Topic, then `fixPrompt:read` asked on every read, then
  the finding as the page read returns it with its `fix_sketch`, and the model lines of its kind and case, assembled at
  once. Add `GET /api/topics/:id/inspection-findings/:findingId/fix-prompt` in `fixPromptRoute.ts` (new file), which
  returns `{ commitSha, commitSubject, formats, modelLines }` with `PRIVATE_NO_STORE_CACHE_CONTROL`, and `readFixPrompt`
  in `packages/client/fixPromptClient.ts` (new file). The read writes nothing, charges nothing, and reads nothing from
  GitHub. A visitor gets a 401 before any read, a user who may view the Topic and fails the gate a 403, and a user who
  may not view it or a finding the Topic does not hold a 404. Verify `apps/api/inspection/fixPromptRoute.test.ts`: a
  member reads each format assembled from the finding at its last seen commit and every query is a read, a member of no
  team the Topic belongs to gets a 403 and an outsider a 404, a finding the Topic does not hold gets a 404, and a
  visitor is refused before any read
- [x] 9.4 Write `readFixPromptExport` beside `readFixPrompt`, through the same gate, which reads at most 500 findings of
  the issues list's statuses in the list's order with their fix sketches and returns `{ issueCount, text, modelLines }`
  from `assembleFixPromptExport`: the untrusted data paragraph, the steps once, then each finding under its numbered
  heading. Add `GET /api/topics/:id/fix-prompt`, `readFixPromptExport` in `packages/client/fixPromptClient.ts`, and the
  shared `FixPromptExportButton` and `FixPromptExportDialog` beside the status menu for whoever passes `fixPrompt:read`,
  with Copy beside Download on the web and Share in the app. Verify `assembleFixPrompt.test.ts`,
  `fixPromptRoute.test.ts`, `packages/core/lib/fixPromptDialog.test.ts`, and the export stories in both Storybooks
- [x] 9.5 Pick the model lines by fix effort. Add `inspectionFixEfforts` (`small`, `medium`, `large`) to
  `packages/contracts/inspections.ts`, the `inspection_fix_effort` enum, a nullable `inspection_findings.fix_effort`,
  and `fix_prompt_model_recommendations.fix_effort`, not null with the default `large`, in the unique index with the
  kind, case, and position. The finding pass's report holds `fixEffort`, which
  `packages/models/prompts/inspection-performance-findings.md` defines and each later report rewrites with the fix.
  `readFixPrompt` reads the lines of the finding's fix effort, `large` if null, and the export the lines of its hardest
  issue raised to `medium` at 4 issues and `large` at 10, in `apps/api/inspection/fixPromptFixEffort.ts` (new file). The
  admin card edits each row's fix effort. Set low, medium and high reasoning effort for small, medium and large fixes,
  and add each fixture label's `fixEffort`, which the finding evaluation reports outside its bar. The fix effort
  columns, the enum, the index, and the six seed rows are applied by hand in dev, so `/ship` regenerates the migration
  with them and extends the seed test in `packages/db/inspectionSchema.test.ts` to the seven final defaults. Verify
  `fixPromptFixEffort.test.ts`, `fixPromptRoute.test.ts`, `fixPromptModelRecommendations.test.ts`,
  `packages/contracts/fixPrompts.test.ts`, `evals/inspection-findings/inspectionFixtures.test.ts`, and the admin card's
  stories
- [x] 9.6 Run `bun run eval:inspection-findings` on the changed `inspection-performance-findings.md` prompt and commit
  `evals/results/inspection-findings.json`. Verify the bar still holds and read the fix effort misses it lists

## 10. Web, mobile, and the customer docs

- [x] 10.1 Add the third choice "Inspection" to `packages/core/components/TopicEditorChoice.tsx` and both adapters
  (`apps/web/src/components/topic/TopicEditorChoiceDialog.tsx`,
  `apps/mobile/src/components/topic/TopicEditorChoiceSheet.tsx`). On the web it shows to every user and leads one who
  does not pass `inspection:create` to the plans page. In the app it shows only to a user who passes it and opens no
  purchase. Add a shared `NewInspectionDialog` (new file in `packages/core/components/`, drawn in a web dialog and a
  mobile sheet) with the title "Health Code Inspection" and its logic in a tested core lib: the url field, the preview
  on submit, the module picker offered for every repository and opened for one over the limit, with the module rows and
  their sizes, the running total in megabytes of 1,000,000 bytes to one decimal against the limit, and a preview again
  on each pick, the inspection estimate of what is picked before the create as "About $24.30", or "Minimum $5.00" at the
  minimum estimate, nothing charged, reserved, or started until the create is confirmed and nothing on a close, the
  inspection kind `performance` sent, with the line "Carl audits the [kind] for your GitHub repository." whose dropdown
  lists Security and Upgrades as "(soon)" and can't pick them, the empty url field filled in with `https://github.com/`
  by Right Arrow on the web and a swipe right in the app, the workspace rows with `.` read as "Everything else" and
  listed last, the third choice on its own row with the inspection icon, the plans page opened with the toast
  "Inspections come with the Enterprise plan." for a user who does not pass `inspection:create`, each refusal shown in
  place with the paused and the repository limit refusals among them, and the Team preset if it was opened from a team
  page's Add Topic chooser. Verify `bun scripts/check-component-parity.ts`, `bun scripts/check-purchase-paths.ts`, a
  story for each of those cases in both Storybooks, and the dialog on web and in the simulator side by side
- [x] 10.2 Branch `TopicPage` (`apps/web/src/pages/TopicPage.tsx`) and the mobile topic screen
  (`apps/mobile/app/topics/[topicId].tsx`) on any non-null `inspectionKind`, from shared components: the repository line
  with its commit and the Inspection's stage, polled every 10 seconds while the status is `running` with one page read
  once it is not and no wait for the stage `done`, a shared `InspectionFindingsList` (new file) with each row's file
  path, symbol name, mechanism, status in customer copy ("Open", "Marked fixed", "Verified fixed", "Dismissed",
  "Reopened"), "Not inspected" beside it on a finding with the not inspected mark, and GitHub permalink, a status
  filter, more findings loaded by the cursor, Mark fixed, Dismiss with a reason through `RadioGroup`
  (`packages/core/components/RadioGroup.tsx`), and Restore for whoever passes `inspectionFinding:update`, and the Fix
  Prompt in the popup of each `open` or `reopened` row for whoever passes `fixPrompt:read`, then the topic video section
  and the podcast player. Hide the Sources, the Scan button, the Findings feed, the podcast switch, the share of a
  Comment with the podcast, the private chat panel, and the Journal button. Verify the page for an owner, a member of
  the owning Team, a member of a Team the Topic is only shared into, a subscriber, and a visitor on web and in the
  simulator, a stage that the app does not know shown as a generic label with the poll kept, and stories for the list in
  both Storybooks
- [x] 10.3 Add the optional `HeadingAction` element to `PodcastEpisodeTranscriptElements` in both adapters, the shared
  `FixPromptButton` and `FixPromptDialog` with its `FixPromptPanel` (new files in `packages/core/components/`) drawn by
  a web `Dialog` and the mobile `Sheet` (`apps/mobile/src/components/common/Sheet.tsx`), the hook `useFixPrompt` (new
  file), which reads the Fix Prompt once as the dialog opens, and the dialog's copy and rules in
  `packages/core/lib/fixPromptDialog.ts` (new file). The button reads "Fix prompt" and holds no price and no status,
  beside each actionable chapter's heading for whoever passes `fixPrompt:read`, and the popup of each `open` or
  `reopened` finding shows the panel. The dialog reads "Reading this issue's fix prompt…" while the read is under way,
  "Carl couldn't read this fix prompt. Close it and try again." if it failed, and then the Fix Prompt. Its tab row is
  drawn from an array that holds `prompt` alone and shows once the array holds two. A Fix Prompt shows in this order:
  the commit line ("based on abc1234, the commit where this issue was last seen") with its commit's subject as the
  tooltip on the web, in the dialog alone, a row with the format select at its start and Copy at its end, the text as
  rendered markdown in the standard scroll box that cannot be selected, and the model table "Recommended model and
  effort" with its lines in alphabetical order, absent if there is no line. In a popup the finding's buttons sit at the
  bottom right. Copy puts the chosen format's markdown alone on the clipboard. Verify
  `packages/core/lib/fixPromptDialog.test.ts`, the Loading, Unreadable, Ready, ReadyWithoutModelLines, SecondTab, and
  OpensOnFixPrompt stories in both Storybooks, that the dialog reads the Fix Prompt once as it opens and shows it with
  nothing to press first, that closing it sends nothing more, and that Copy puts the chosen format's text alone on the
  clipboard
- [x] 10.4 Keep inspection creation under New Topic. The inspection page, episode transcript and issue popup show
  no promotional button. Readers without Fix Prompt access can read the issues without seeing the private prompts.
- [x] 10.5 Add every new client function's route contract to `API_ROUTE_CONTRACTS`
  (`packages/contracts/apiRouteContracts.ts`), the rows that `apps/mobile/parity.md` needs, and the new components,
  hooks, and client modules to `packages/core/AGENTS.md`, `packages/client/AGENTS.md`, `apps/web/AGENTS.md`, and
  `apps/mobile/AGENTS.md`. Verify `bun scripts/check-client-parity.ts`, `bun scripts/check-component-parity.ts`, and
  `bun run check:components`
- [x] 10.6 Write `apps/docs/src/content/docs/topics/health-code-inspections.md` (new file, with its `sidebar.order`)
  with the write-docs skill and the customer's words: the Enterprise plan and a public GitHub repo, the "Inspect a
  repository" choice, the module picker as an option that a repository over 40.0 MB must use, the estimated cost before
  the create, that nothing is charged until the create is confirmed, that a new one starts private, how often a
  Performance inspection starts and "Inspect now", the podcast episode of up to 30 finding chapters and the topic video,
  the GitHub links, the five statuses ("Open", "Marked fixed", "Verified fixed", "Dismissed", "Reopened"), fix prompts
  with who sees the "Fix prompt" button, that a fix prompt shows at once and costs nothing, the two formats, the
  measure-first steps that start by checking the issue still holds, the fix sketch, the model table, and the untrusted
  data note, a paused repository with "is private or was deleted" and "Check again", and public repositories only. It
  names who may press "Inspect now" and who may read a fix prompt in the customer's words, the topic's owner and the
  members of its team. Verify `bun run build:docs`, `bun run docs:embed`, and that each step on the page works as
  written
- [x] 10.7 Give an inspection Topic's edit form, on web and mobile, its name, visibility, Team, image, and tags alone,
  with no prompt field, no Sources, no attachments, no frequency, no max results, and no podcast switch. Its Edit topic
  option opens the form with no choice between the form and Carl. Verify a story for the form in both Storybooks, that a
  save from it passes task 5.3's update, and that the option opens the form at once on web and in the simulator
- [x] 10.8 Add the "Inspect now" control to the inspection Topic's page for whoever passes `inspection:start`, with each
  refusal of task 6.1 shown on the page. For a paused Topic Repository show the reason, with "is private or was deleted"
  for `unavailable`, and the "Check again" control, and a way to open the module picker at any time, which an
  `oversized` pause points to, each to whoever passes `topic:edit`, on web and mobile. Show a failed Inspection's
  failure reason to whoever passes `topic:edit` and to no one else, with `recordingPaused` worded as a plain failure
  that the next scheduled Inspection will try again. Verify the page for an editor and a subscriber on web and in the
  simulator, that a start refused for an admin's pause says that it is paused, and that no copy for `recordingPaused`
  names a pause
- [x] 10.9 Label an inspection Topic "Health Code Inspection" on its page, or "Health Code" on a badge where space is
  tight, with a generic label for an inspection kind that the app does not know. Its info card
  (`apps/web/src/components/topic/TopicInfo.tsx` and `apps/mobile/src/components/topic/TopicInfo.tsx`) shows no Carl's
  Prompt row, no Sources row, and no Max results row, and its Schedule line reads its monthly schedule. Its delete
  dialog (`apps/web/src/components/topic/DeleteTopicDialog.tsx` and
  `apps/mobile/src/components/topic/TopicPageActions.tsx`) counts its Inspection Findings and its Inspections where
  another Topic's counts its Findings and its Scans, and reads "Delete this topic? '{name}' and its {N} findings and {M}
  inspections go with it." Verify stories for the card and the dialog in both Storybooks, `bun
  scripts/check-component-parity.ts`, and both on web and in the simulator side by side
- [ ] 10.10 Lay out a finding's popup in both apps under the heading `<kind name> issue`, as in "Performance issue",
  from `toInspectionIssueHeading`: The issue, The code, The fix, a reopened finding's Note, then The prompt, with a
  dashed divider between each two, and a metadata line that reads the impact's name alone, as in "github.com · Open ·
  New · Medium", while the inspection email keeps "Medium impact". Order the update buttons Dismiss, then Mark fixed,
  Reopen, or Restore, full size and wrapping: at the bottom right of The prompt, and in a row of their own at the right
  without a Fix Prompt. Render the Fix Prompt's markdown as a chat reply in the standard `ScrollBox`, with bare code
  blocks on the web whose fix sketch is colored through `toCodeBlockLanguage`, copy the raw markdown, color the web chat
  replies' code blocks the same way with their header and buttons, and use the mobile chat renderer with no coloring.
  Read an Audit log row as "Dec 4 · 8:23 am at ff63ad6" with a muted "at", and wrap a chapter row's pills whole onto the
  next line, aligned left. Verify stories for the button placement with and without a Fix Prompt, a narrow popup, a
  highlighted fix sketch, and a narrow chapter row in both Storybooks, and that copy puts the unchanged markdown on the
  clipboard
- [ ] 10.11 Name the inspection on an inspection Topic's page in both apps. Replace its info and settings cards with the
  Clipboard card: "Inspection by" and the owner, the Schedule, "Workspaces · 2 of 5" from `toClipboardWorkspaces` in
  `packages/core/lib/inspectionTopicPage.ts`, then the visibility and cost row, with dashed lines between them and no
  team or follower counts. Store `module_count` on `topic_repositories` at the create, each pin, and each picker save.
  Add "Edit inspection" after "Edit topic" in the action menu, opening the picker. Read the byline "Inspection by", the
  empty Changelog "No one posted an update yet.", and the empty notes "No notes on this inspection yet.". In a finding's
  popup put the chapter's pills right under the metadata line, which ends "at" and the last seen commit, show no Fix
  Prompt commit line, and make the Fix Prompt's shown text unselectable with the default cursor. Verify the Clipboard
  and popup stories in both Storybooks and both apps side by side
- [ ] 10.12 Make the new inspection dialog two steps in both apps: the url field and Cost estimate alone, then the schedule
  field, the visibility, and at the bottom the workspaces table with a Workspace and a Size column and a switch on each
  row, with the estimate under it and the picked size at its right, then Cancel and Start inspection, with no pick
  button, no repository line, no charge line, and no max findings. Share the table and the row under it as
  `packages/core/components/InspectionWorkspacesSection.tsx` over `packages/core/hooks/useInspectionWorkspaces.ts`, and
  flash the estimate on the web as the visitors count flashes. Give the schedule field,
  `packages/core/lib/inspectionScheduleField.ts`, Monthly with Daily and Weekly as "(soon)" that can't be picked, the
  week First, Second, Third, or Last, the weekday, and the time, with no UTC note, and show it in the edit form of an
  inspection Topic in place of the Scan schedule, with the visibility select shared with the dialog. Store the week as
  `topic_repositories.scheduled_week_of_month`, send the time, the week, the day, and the visibility in
  `inspectionCreatePayload`, let a settings edit of an inspection Topic change them, and schedule a monthly kind on that
  week's weekday of a UTC month at the scheduled time (`packages/contracts/inspectionSchedule.ts`), read in the sweep
  and the reserve. Read the Clipboard's schedule as "Monthly on the first Monday at 9:00 AM UTC". Make "Edit inspection"
  the one edit option of an inspection Topic in the action menu of its page and its podcast episode pages, opening the
  edit form titled "Edit your inspection" with the workspaces table and its estimate at the bottom, saved before the
  form's fields, and return the latest succeeded Inspections' totals with the workspaces read so the estimate follows
  the pick. Put the New Topic dialog's choices in one row under "Let's get started", with "Inspection" first. Verify the
  dialog stories in both Storybooks, the schedule tests, and both apps side by side

- [ ] 10.13 Rank the open and reopened findings and show Carl's top 30. Write
  `packages/pipeline/inspections/rankInspectionFindings.ts` and `packages/models/prompts/inspection-finding-ranks.md`,
  a schema-locked call on the kind's `inspection` alias over up to 400 findings that saves
  `inspection_findings.severity_rank` 1 to 30 in one transaction, and run it as the patched `inspection-finding-ranks`
  step after the finding titles, its failure caught. Order the findings read, the email, the podcast episode plan, and
  `read_inspection_findings` by rank, then impact, then last seen, keeping only the top 30 open and reopened. Raise the
  podcast episode to 30 chapters and 150 minutes, the recording reservation to 1,500 cents, the encode and film render
  timeouts to match, and the start gate to the estimate and at least 3,000 cents. Show five rows and "+ N more" in both
  apps with every row in the web's html, GitHub's icon on the repository line, and the line at the podcast episode's
  commit under an inspection podcast episode's description. Verify the read, plan, email, start, and page fields tests,
  and both apps in the browser and the simulator
- [x] 10.14 Call a Topic Post Discussion "Coffee Break Recap" in customer copy through `TOPIC_POST_DISCUSSION_TITLE`,
  the docs, the privacy page, the MCP descriptions, and the domain model, and move the discussion card's play button to
  the right of its row, after Regenerate, in both apps. On a narrow screen Regenerate wraps under the name to the
  left and the play button stays at the right, and with no Regenerate the play button stays beside the name. Verify
  the stories, the MCP view smoke, and the post page

## 11. MCP tools

- [x] 11.1 Add `apps/api/mcp/inspectionTools.ts` (new file) with `registerInspectionTools`, called last in
  `registerTools` (`apps/api/mcp/tools.ts`): the five tools of design.md D26 with their titles, annotations, and
  descriptions' phrases, each calling the function its web route calls and asking the gate on every call.
  `create_inspection` previews with no confirmation, with the inspection estimate in cents, and creates with one signed
  for the user, the client, the repository, the inspection kind, and the module paths. `read_fix_prompt` is read-only
  and asks for no confirmation: it takes `inspection_finding_id` and an optional `format`, `agentPrompt` if left out,
  calls `readFixPrompt`, and returns the text, the model table, and the structured content `{ status: "ready",
  commitSha, commitLine, format, fixPromptText, modelLines, notice }`. A member of a Team the Topic is only shared into
  is refused with "Only this topic's owner and the members of its team may read its fix prompts."
  `read_inspection_findings` returns the findings read's pages in an item shape of its own in `McpPage`
  (`apps/api/mcp/results.ts`), never `McpFinding`: every field but `fixSketch`, the status, the dismissal reason, the
  note, and the GitHub permalink, as many whole findings as fit `MCP_PAGE_MAX_CHARS` up to 50, with the next cursor
  after the last one returned. No tool restores a finding, no tool starts an Inspection of an existing Topic, none names
  an MCP view, and each keeps the bound Topic. Everything a repository or a model wrote is fenced in the text and the
  structured content, the Fix Prompt's text with the variant that keeps backticks. Add them to
  `mcpContractTestFixtures.ts` (`EXPECTED_TOOL_ANNOTATIONS`, `EXPECTED_TOOL_PHRASES`). Verify `bun test apps/api/mcp`,
  that the first 45 tools list in their old order and the list holds 50, that each refusal names its reason and writes
  nothing, that a member of a Team the Topic is only shared into is refused a Fix Prompt, that a page over the
  result-size limit holds whole findings, and that a forged delimiter in a quoted line cannot close a result's fence
- [x] 11.2 Add the five tools to the sections of `apps/api/mcp/mcp.smoke.ts` on both routes, to the tool table and the
  phrase table in `apps/docs/src/content/docs/account/add-to-ai.md` with which of them spend the owner's monthly budget
  and ask for a confirmation, and to any tool count that the README's `smoke:mcp` line and `apps/api/AGENTS.md` state.
  Verify `bun run smoke:mcp`, `bun run build:docs`, and that a findings page and a Fix Prompt of 20,000 characters stay
  within the result-size limit

## 12. Admin console

- [x] 12.1 Add `apps/api/adminInspectionWeeks.ts` (new file), the weekly outcomes over `inspection_findings`,
  `inspection_finding_events`, and `inspections`, and its part of `AdminConsoleResponse` in
  `packages/contracts/admin.ts`: one row for each inspection kind and UTC week from Monday 00:00 UTC for the latest 12
  weeks, the Inspections started, their cost, the false positive share, and the confirmed fixed share. Both shares count
  the findings first reported that week and read each finding's current status: the false positive share is the part
  dismissed as `falsePositive`, and the confirmed fixed share is the part an Inspection now has as `fixed`. No read
  joins the Topic, so a deleted Topic's Inspections still count. Verify `apps/api/adminInspectionWeeks.test.ts`: two
  weeks count their Inspections, their cost, and each share by the week each finding was first reported, a finding a
  member marked fixed is no confirmed fix, each share is between 0 and 1, a week with no findings has no share, a row
  before the oldest week counts nowhere, and the reads start at the oldest week's Monday and never join the Topic
- [x] 12.2 Add the "Inspections" section to `apps/web/src/pages/AdminPage.tsx`: the weekly rows and the model
  recommendations editor, listed in position order with who last saved each row, with a confirm dialog before a delete
  and a toast after each save, its client functions listed `web-only` in `apps/mobile/parity.md`, and the section named
  wherever `apps/web/AGENTS.md` and `apps/api/AGENTS.md` list the console's sections. Verify `bun test
  apps/api/admin.test.ts`, and in the browser that a changed model name shows in the next Fix Prompt with no deploy and
  that a deleted row is gone from the next Fix Prompt's model table

## 13. Integration

- [x] 13.1 Run `bun run contract:freeze`. Verify `git diff contracts/` only adds enum values and optional fields
- [x] 13.2 Add `apps/api/inspection/inspection.smoke.ts` (new file) with the root script `smoke:inspection`: under
  `doppler run`, create an inspection Topic over the public copy of the `orders-api` fixture, wait for the podcast
  episode and topic video, and read the Fix Prompt of a planted finding. Verify the findings match the fixture's labels,
  the MP3 and the MP4 hold chapter markers, the Fix Prompt comes back at once in `agentPrompt` and `githubIssue`, and
  the README's Development section lists the script
- [x] 13.3 Run `bun run check`. Verify every part of the gate is green
- [x] 13.4 Run `openspec validate health-code-inspection-performance --strict`. Verify it passes
- [x] 13.5 Verify every path the root AGENTS.md routing row and module map name (task 1.3) exists, and that `bunx knip`
  reports nothing

## Workflow follow-up

- After the deploy: `bun run prompts:sync:prd`, and poll the stateless MCP `tools/list` for the five new tools.
- After the deploy and before any customer's inspection runs: render a 150 minute fixture on `temporal-films` and
  compare its peak temp disk and render time with the numbers task 8.9 wrote in `apps/docs/film-rendering.md`.
- Before the deploy: create the Enterprise Prices at 29900 cents a month and 299000 cents a year in Stripe's test mode
  and live mode, and point `STRIPE_PRICE_ENTERPRISE_MONTHLY` and `STRIPE_PRICE_ENTERPRISE_YEARLY` at them in Doppler
  dev and prd.
- Work through the "After the apply" and "After the deploy" manual steps on the Notion row, 4 to 17.
- Ship through `/ship`, and archive with `openspec archive health-code-inspection-performance --yes`.
- The Purpose lines of the living `stale-work-reaper` and `status-reads` specs name five reaped kinds and three status
  reads. This change raises them to six and four, and a delta cannot change a Purpose, so both lines are edited by
  hand after the archive.
