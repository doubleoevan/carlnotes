# Apply notes: health-code-inspection-performance

Measured numbers from task 3.2, and the estimates built on them.

## Status on 2026-12-04

`CODE_INSPECTION_API_KEY`, the one Anthropic key the proxy's inspection aliases bill, starts with `sk-ant-` in Doppler
dev and prd since 2026-12-04. The value before was an Anthropic workspace id, which Anthropic refused. Tasks 3.2, 6.13,
10.6, and 13.2 ran with it.

The Anthropic account behind the key ran out of credit at 18:45 UTC on 2026-12-04, which stopped task 3.2's full run at
step 509 and the rerun of task 13.2's smoke. The owner added credit with auto-reload the same day, and each ran again:
task 3.2's run resumed from its checkpoint and finished, and the smoke passed.

Checked before the key was valid:

- `litellm-config.yaml` holds the aliases `health-inspection-performance` on `anthropic/claude-fable-5-2`,
  `health-inspection-security` on `anthropic/claude-opus-5-5`, and `health-inspection-script` on
  `anthropic/claude-sonnet-5-5`, each billing `CODE_INSPECTION_API_KEY`. The proxy's
  entrypoint unsets `ANTHROPIC_API_KEY`, so no alias falls back to another key.
- A side proxy on port 4100 with this config listed the aliases at `/v1/models`. A `/v1/messages` call on it with a
  dummy key reached `https://api.anthropic.com/v1/messages` and returned Anthropic's `invalid x-api-key`, so each alias
  resolves and the call is sent to Anthropic natively.
- LiteLLM v1.106.4 forwards `cache_control`, `context_management`, `compaction`, `output_config`, `thinking`, `tools`,
  and `tool_choice` on that route, and keeps Anthropic's beta headers.
- `evals/inspection-findings/inspectionFixtures.test.ts` passes with no model.
- `GITHUB_PUBLIC_TOKEN` is set in Doppler dev, so the inspection preview and the module picker run.

The shared dev database had 0199 applied by hand and no journal row past 0198, so `bun run db:migrate` would run 0199
again and fail. 0200, `inspections.finding_counts` and `topic_email_sends.inspection_id`, was applied to dev by hand on
2026-12-03 too. Regenerate both migrations at ship time, so prd runs them, and insert their journal rows in dev after
the push, or Smoke's migrate fails.

A refusal is not provoked by the smoke. Asking Claude for content it declines would mean writing such a request. The
smoke and the finder treat `stop_reason: "refusal"` as an outcome of its own, and the finder's unit tests (group 6)
prove that a refused pass keeps its verified findings and is never read as finished.

## Task 3.2, part one, on 2026-12-04

`bun run smoke:inspect-model` passed on `health-inspection-performance` after the smoke's read changed, as design.md's
Apply decisions say under task 3.2. It read 8 turns with cache read tokens on every turn after the first, asked for a
compaction at a low trigger that the next turn accepted with the compaction block sent back as returned, stopped the
pass and resumed it from its stored messages, and made a schema-locked call that returned valid output with no forced
tool choice. The app's sum was $1.3494 and the key's spend change was $1.3494.

## The evals on 2026-12-04

`bun run eval:inspection-findings` met the bar: 19 of 19 labelled symbols passed, all 9 planted issues found, no
labelled clean symbol flagged, and nothing flagged in the package left out, for $0.99. It reported one finding outside
the labels, `build_stock_report` in `inventory-service/app/reports.py`: "The stock route selects every StockItem of
the warehouse with no limit or page size and builds the whole report list in memory". The fixture's code does that, so
it was read and labelled a true positive. The owner may overrule that label. The script's refusal tests for a fixture
whose tree no longer matches its manifest pass, and the fixture reader makes no request to GitHub or Exa.

The findings eval ran again at the efforts in design.md's Apply decisions, `xhigh` with 64,000 output tokens, on a side
proxy with the new config. `eval:inspection-findings` met the bar again: 20 of 20 labelled symbols, all 10 planted
issues found, nothing flagged outside the labels, for $1.24 against $1.03 at `high`, 20% more. Each fixture cost more:
`orders-api` $0.34 against $0.29, `inventory-service` $0.49 against $0.39, and `shop-monorepo` $0.41 against $0.35.

With the full read split off at `high` on `health-inspection-performance-full`, and the architecture read on
`health-inspection-performance` at `xhigh`, `eval:inspection-findings` met the bar on a side proxy with that config: 20
of 20 labelled symbols, all 10 planted issues found, nothing flagged outside the labels, for $1.05. Each fixture took 5
turns and no compaction: `orders-api` $0.31 in 43 seconds, `inventory-service` $0.39 in 55 seconds, and `shop-monorepo`
$0.35 in 49 seconds. `evals/results/inspection-findings.json` holds this run, with both aliases as its writer model ids.

## Kimi K3.1 Pro as the full read, an experiment on 2026-12-04

The owner asked for the findings eval with only the full read on Fireworks' Kimi K3.1 Pro
(`fireworks_ai/accounts/fireworks/models/kimi-k3p1-pro`) at `reasoning_effort: max` on `FIREWORKS_API_KEY`, with the
architecture read, the rechecks, and the script on their Anthropic aliases. The default did not change:
`litellm-config.yaml` keeps `health-inspection-performance-full` on Claude Fable 5.2. The experiment ran on a side proxy
of the same LiteLLM image with a copy of the config whose full read alias held Kimi's model and its serverless prices,
$2.00 a million input tokens, $0.20 cached, $10.00 output, and no cache write fee, so the pass's charges and its Budget
stop used Kimi's rates. The inspection estimate is a fixed rate in cents a megabyte in `INSPECTION_KINDS` and reads no
alias's prices.

Three settings made Kimi reachable on the Anthropic Messages route. Fireworks refused the call's top-level
`cache_control`, so the alias dropped it with `additional_drop_params`. LiteLLM's price table had no entry for the
model, so it would have dropped `reasoning_effort` as unsupported: the alias declared `supports_reasoning` and also sent
the effort in `extra_body`, and LiteLLM's debug log showed `reasoning_effort: max` and `max_tokens: 64000` in the
request to Fireworks. LiteLLM runs the pass's `compact_20260112` edit as its own polyfill for a model that is not
Anthropic's. No fixture reached the compaction trigger.

```yaml
  - model_name: health-inspection-performance-full
    litellm_params:
      model: fireworks_ai/accounts/fireworks/models/kimi-k3p1-pro
      api_key: os.environ/FIREWORKS_API_KEY
      reasoning_effort: max
      extra_body: {"reasoning_effort": "max"}
      additional_drop_params: ["cache_control", "tools[*].cache_control"]
      input_cost_per_token: 0.000002
      cache_read_input_token_cost: 0.0000002
      cache_creation_input_token_cost: 0.000002
      output_cost_per_token: 0.00001
    model_info:
      supports_reasoning: true
```

| Findings eval | Claude Fable 5.2 at `high` | Kimi K3.1 Pro at `max` |
|---|---|---|
| Score | 20 of 20, meets the bar | 16 of 20, below the bar |
| Planted issues found | 10 of 10 | 9 of 10, missed `hashSessionToken` in `shop-monorepo` |
| Clean symbols flagged | 0 | 3 |
| Findings outside the labels | 0 | 3 |
| Cost, the eval | $1.05 | $0.57 |
| Cost, the full read alone | $0.71 | $0.24 |
| Cost, the architecture read on Fable at `xhigh` | $0.33 | $0.33 |
| Duration | 147 seconds | 370 seconds |
| Turns | 15 | 19 |
| Compactions | 0 | 0 |
| Input tokens, uncached | 36 | 31,884 |
| Input tokens, cached | 55,389 read, 34,179 written | 76,116 read |
| Output tokens | 8,950 | 16,571 |

Kimi flagged `build_order_summary` in `app/reports.py`, `sync_supplier_catalogs` in `app/sync.py`, and
`loadWishlistLines` in `packages/cart/src/cartLines.ts`, all labelled clean. Its three findings outside the labels were
`refresh_all_warehouses` in `app/sync.py` as an unbounded query, and `loadCartLines` in `packages/cart/src/cartLines.ts`
as both an unbounded query and an unbounded fan-out. No one has labelled them. Because it scored below 20 of 20, the
full CarlNotes read on Kimi did not run, as the owner asked. An earlier try on Kimi K3 (`kimi-k3`) failed on the
`cache_control` refusal before it scored a fixture, and the owner moved the experiment to Kimi K3.1 Pro before it ran
again. `evals/results/inspection-findings.json` holds the Fable run.

The owner kept Claude Fable 5.2 for the full read on 2026-12-04 and did not rerun the Kimi eval. The next Kimi or GLM
release gets the same findings eval. Two things wait for that retest: the full read alias on Fireworks, set up as above
on a side proxy and never in `litellm-config.yaml`, and whether Fireworks' data terms allow a customer's repository to
be sent to it, which no one has checked.

## Task 13.2 on 2026-12-04

`bun run smoke:inspection` ran against `doubleoevan/carlnotes-inspection-fixture-orders-api`, the public copy of the
`orders-api` fixture. Every check passed: the inspection Topic, the Inspection, the findings against the fixture's
labels, chapter markers in the MP3 and in the MP4, and a planted finding for the Fix Prompt. The smoke ran again on
2026-12-04 after the account had credit, with LiteLLM restarted on the efforts the aliases set, and passed end to end.
Its cleanup deleted the smoke's Topic and account with no error. Its only other lines were the skipped edge purges,
because the dev environment sets no Cloudflare zone. The smoke's Fix Prompt check reads the planted finding's Fix Prompt
through `readFixPrompt` and passes if it holds `agentPrompt` and `githubIssue`. Knip finds the smoke through the root
script `smoke:inspection`, so `knip.jsonc` needs no entry for it.

## A Performance inspection in the app on 2026-12-04

`doubleoevan/inifinichat` was inspected from the web as `evan@`: Start inspection created a private Topic with "Every
30 days", and the Inspection reported 2 findings, `readAppointments` and `migrateAppointments`, recorded a podcast
episode of 8 minutes, and rendered its topic video. Inspect now on the unchanged repository read "Nothing changed on
GitHub since the last inspection, so there's nothing new to inspect." The podcast episode has 3 chapters and one
finding chapter, `migrateAppointments`, for 2 findings, though its title is about `readAppointments`. The script checks
drop a finding chapter if one of its three parts has no turns left after repair, which may be why. It was not traced.

The info card's "Cost this month" read $0.00, because it summed only Scans. The owner ruled that it counts the
Inspections too, as design.md's Apply decisions say under task 10.2.

## Checked in the browser on 2026-12-03

The dev stack ran from this worktree against the shared dev database, signed in as the seeded `healthcode@` and
`evan@` users, with an inspection Topic fixture inserted and removed by a scratch script.

- The inspection Topic page: the repository line with its commit link, Inspect now and Pick workspaces, the findings
  list with its counts line and filters, Fix prompt on the open and reopened rows, the Dismiss reasons and Restore (both
  200), the info card's "Every 30 days", and no Scan history. A row named its finding's whole range while its link
  opened the shown lines, so the row now names the shown lines (see design.md, task 10.2).
- The edit form opened at once with title, tags, visibility, and image, and saved a new title (`PATCH` 200).
- The delete confirm read "'carlnotes performance check' and its 3 findings and 1 inspection go with it."
- The plans page at 1280 wide showed four cards in one row, Enterprise after Premium, and at 375 one column with no
  horizontal scroll. Both of the docs page's plans screenshots were taken again, signed out in the light theme.
- The account page read "Plan Enterprise", "$104.12 of $115.00" with an Inspections row, the cutoffs in share order,
  and Create API key.
- The admin console set a seeded user from Free to Enterprise (200, budget "$115.00" after the console reloads) and
  back. Its Inspections section listed the weekly rows and the three model lines in position order. A saved model name
  showed a toast and "Saved by", and the Fix Prompt read returned the new name at once through the cache. Deleting the
  position 0 line asked first, and the read then left that line out. The line was added back.

## Checked in the simulator on 2026-12-03

The development build ran on an iPhone 17 simulator against the same dev stack, signed in as `healthcode@`, beside the
web app at 402 pixels wide. Each screen below matched the web's sections, copy, counts, and controls.

- The inspection Topic page: the Health Code Inspection line, Inspect now and Pick workspaces, the counts line, the five
  filters, the rows with Reopened and Not inspected, "lines 10 to 24", and Fix prompt, Mark fixed, and Dismiss. Fix
  prompt and the module picker open as sheets where the web opens dialogs, and the module picker showed the web's error.
- Topic actions listed the web's seven options. Edit topic opened the form at once with title, tags, visibility, Teams,
  followers, and image, and its save returned `PATCH` 200.
- The delete alert read "'carlnotes performance check' and its 3 findings and 1 inspection go with it.", and Keep it
  closed it.
- New Topic offered "Inspect a repository", which opened the Health Code Inspection sheet. A GitLab url kept Start
  inspection disabled and its preview showed the web's line. A GitHub url's preview showed "Carl couldn't start that
  inspection. Try again." on both, after the api's 503 with no `GITHUB_PUBLIC_TOKEN`. The over size limit and modules
  picked stories matched the web's stories line for line, with "52.0 MB of 40.0 MB", "About $18.63", and the same
  switches on.
- The keyboard covered the sheet's url field, because a plain text input does not lift a bottom sheet. The field is now
  the sheet's own text input through `useFieldTextInput`, the sheet keeps `keyboardBlurBehavior="restore"`, and the
  sheet rises above the keyboard and returns when it closes.
- The Plans screen showed the Enterprise card after Premium at $149 a month and $124.17 a month billed $1,490 yearly,
  with no purchase control at either interval and "Your plan is billed on the web." The web's Manage plan is left out
  in the app by the purchase path rule.
- The account screen read "Plan Enterprise", "$104.12 of $115.00" with an Inspections row, the cutoffs in share order,
  and Create API key. `packages/contracts/plans.test.ts` holds that an Enterprise user passes each gate Premium
  passes.
- The home's Your topics card shows the "Enterprise" badge on web and in the app.

Still open after the simulator: task 10.2's Team member, shared Team member, and visitor views, task 10.8's editor and
subscriber views and a start refused for an admin's pause, and task 10.4's read-only views signed out and as a shared
Team member, because the dev database holds no Team for the fixture.

## The gate on 2026-12-03

Every part of `bun run check` passed: Biome, the component conventions, the package boundaries, the dependency pins,
knip, both parity checks, the purchase paths, the contract freeze, `tsc -b`, the workflow bundles, `bun test` (6,922
pass, 0 fail), and `bun run smoke:mcp-views` (137 pass). The first full run failed tests that were each fixed and
recorded under design.md's Apply decisions where it changed a task: the pause readers, the Activity read's concurrent
queries, the profile's and the search's query matchers after a public Topic must be shown, migration 0200's lock
timeout, the contract test's unknown line kind after the freeze, and the entry limit's test.

## The gate on 2026-12-04

Every part of `bun run check` passed again after the dialog changes: Biome, the component conventions, the package
boundaries, the dependency pins, knip, both parity checks, the purchase paths, the contract freeze, `tsc -b`, the
workflow bundles (26), `bun test` (6,930 pass, 39 skip, 0 fail), and `bun run smoke:mcp-views` (137 pass).
`bun run smoke:mcp` passed in full against a fresh ui build.

## The docs page on 2026-12-03

`bun run build:docs` built 29 pages and `bun run docs:embed` embedded the page's 6 new sections. The page was read
against the code: the format labels, "checks again each day" for a scheduled inspection skipped for budget, Coffee
Break Cinema, the module picker that the owner and the team's members may reopen (`topic:edit`), and what counts toward
the size all match.

## The docs page on 2026-12-04

With `GITHUB_PUBLIC_TOKEN` set, the page's create steps were followed on the web as `evan@`: New Topic, "Inspect a
repository", Right Arrow on the empty field to fill in `https://github.com/`, `doubleoevan/carlnotes`, and Preview. The
dialog read "15.0 MB of 40.0 MB", "About $108.68", and "Nothing is charged until you start it." Pick workspaces listed
apps/api 3.0 MB, apps/docs 0.1 MB, apps/mobile 1.7 MB, apps/web 3.0 MB, apps/worker 0.7 MB, packages/client 0.2 MB,
packages/contracts 0.6 MB, packages/core 1.5 MB, packages/db 1.0 MB, packages/emails 0.1 MB, packages/models 0.2 MB,
packages/nightshift 0.1 MB, packages/pipeline 1.7 MB, packages/server 0.1 MB, and Everything else 1.2 MB, last. Picking
apps/api alone previewed again with "3.0 MB of 40.0 MB" and "About $24.89", so the estimate follows the pick as the page
says. Start inspection was not pressed then, because the key was invalid. `bun run build:docs` built 29 pages and
`bun run docs:embed` synced 189 sections, 17 embedded and 1 deleted. Start inspection and Inspect now were followed
once the key was valid, in the sections below.

## The new inspection dialog on 2026-12-04

Checked on the web at 1280 and 402 wide and in the iPhone 17 simulator, and checked off as task 8.8.

- New Topic lists "Inspect a repository" on its own row with the inspection icon, a lucide-style line icon in
  `packages/nightshift/inspectionIcon.ts` that both apps draw.
- The dialog reads "Carl audits the [Performance] for your GitHub repository." The kind is a dropdown of Performance,
  "Security (soon)", and "Upgrades (soon)", and the two to come cannot be picked.
- Right Arrow in the empty url field fills in `https://github.com/` on the web. In the app a swipe right on the empty
  field does the same. The swipe activates at 8 points, before the sheet's own pan at about 10, and fails once the
  finger moves 12 points up or down, so the sheet still drags and the field keeps its taps.
- The module picker says workspaces in its copy: "Pick workspaces", the "Workspaces" title, and "Everything else" for
  the root module `.`, which lists last. Code and contracts keep the word module.
- A user without Enterprise who picks "Inspect a repository" lands on the plans page with the toast "Inspections come
  with the Enterprise plan." The Enterprise card reads "Enterprise" and "Carl reads your code." with no subtitle.
  Both plans screenshots on the docs page were taken again with the new card, $124.17 a month billed $1,490 yearly.

## Task 8.9 on 2026-12-04

`apps/api/filmFixture.scratch.ts` wrote a 52 minute fixture from the 8 minute inifinichat inspection podcast episode:
its audio with the chapters' stretch repeated seven times, its 3 chapters as 21, and its script's segments and stored
visuals repeated with them. `renderFilmFiles` rendered it in the image's container with `--cpus=4 --memory=8192m`, as
`temporal-films` is, with storage, the hot takes, and the shown still read from the fixture folder and `TMPDIR` in a
folder whose disk use was read every 3 seconds.

| Measure | Limit | Measured |
| --- | --- | --- |
| Render time | 4 hours, `TOPIC_VIDEO_RENDER_TIMEOUT_MS` | 5 minutes 42 seconds for 52 minutes 5 seconds of film |
| Peak temp disk | 1 GiB, `TOPIC_VIDEO_DISK_LIMIT_MIB` | 168 MiB |
| Memory | 6 GiB, `TOPIC_VIDEO_MEMORY_LIMIT_MIB` | under 600 MiB when read |

The render generated no chapter image and called no model. Nothing is deleted before the render ends, so the folder's
size at the end, 172,204 KB, is the peak: the 50 MB audio, the 42 MB chapters part, the 82 MB film, and the shots. The
workflow follow-up renders the same fixture on `temporal-films` after the deploy.

## Measured: a full Performance inspection of CarlNotes

`apps/api/inspectCarlnotes.scratch.ts` ran the finding pass on this repository at `08dcada0` with the real tools,
compaction at 300,000 tokens, and a checkpoint in a scratch folder, on a budgeted test key, then the architecture read.
Steps 1 to 509 ran at `high`, the model's default before the efforts changed, and stopped when the Anthropic account ran
out of credit. After the owner added credit, raised `passCentLimit` to 50,000 cents, and LiteLLM restarted, the run
resumed from its checkpoint at step 510 on `health-inspection-performance` at `xhigh` and ran to its own end. The
podcast episode and topic video were not part of the run, and the recording stage holds up to 300 cents for them.

| Measure | Design basis | Measured |
| --- | --- | --- |
| Inspectable bytes | 14.8 MB | 14,941,148 in 3,843 files |
| Cost | about $105 ($80 to $140) | $180.98: the pass $178.64, the architecture read $2.34, the context $0.001 |
| Duration | about 3 hours | 3 hours 24 minutes of active time |
| Input tokens, uncached | small | 3,862 |
| Cache read tokens | about 90 million (500 turns of 180,000) | 95,582,574 |
| Cache write tokens | about 4.2 million | 13,046,992 |
| Output tokens | about 750,000 (1,500 a turn) | 725,672 (1,129 a turn) |
| Turns | about 500 | 643 |
| Compactions | about 15 | 22 |
| Findings reported | — | 137 |
| Stopped at its Budget | no | no: the pass finished with its final message |
| App's sum against the key's spend change | within 5% | $180.98 against $180.98, the same |

The cache writes are the cost: 13.0 million tokens at $10 a million is $130.47, 73% of the pass. The cache reads are
$19.12, the output $29.03, and the uncached input $0.03. The design basis counted 4.2 million cache write tokens. Each
compaction writes the new context to the cache again, and each turn writes its tool results. The pass cost 1,196 cents a
megabyte against the 700 that `INSPECTION_KINDS.performance` held, more than a fifth off, so it now holds 1,200:
CarlNotes estimates 400 + 1,200 × 14.94 = $183.29. The run took under 8 hours, so the finding activity's attempt keeps
its 8 hours.

| A turn of the pass | `high`, steps 1 to 509 | `xhigh`, steps 510 to 643 |
| --- | --- | --- |
| Cost | $0.298 | $0.200 |
| Active time | about 17 seconds | about 26 seconds |
| Cache write tokens | 22,130 | 13,303 |
| Cache read tokens | 145,824 | 159,389 |
| Output tokens | 1,197 | 868 |
| Turns between compactions | 23 to 47 | 31 to 38 |
| Findings added | 125 in 509 turns | 12 in 134 turns |

The two efforts read different parts of the repository, so the turns do not compare the efforts alone. The last turns
opened fewer new files, wrote less to the cache, and added fewer findings: the last compaction cycle cost $0.14 a turn.
Every cycle at `high` after the first 130 turns cost $0.25 to $0.39 a turn. The fixture evals, which read the same code
at both efforts, cost 20% more at `xhigh`. The finding pass now runs at `high` on `health-inspection-performance-full`.

## Estimates from the measured run

**A Performance inspection of CarlNotes**, with its full read at `high`: about $181, and up to $3 more for the podcast
episode and topic video. A Fix Prompt costs nothing, because code builds it from the finding's stored fields.

**A Security inspection on Claude Opus 5.5 with the same read.** At Opus 5.5's prices, half of Fable 5.2's on every
token but the cache reads, the measured tokens cost $65.23 for the cache writes, $19.12 for the cache reads, $14.51 for
the output, and $0.02 uncached. With the architecture read that is about $100, and about $120 at `xhigh` by the
fixtures' 20%.

**Four weekly Upgrades runs.** The change does not define what an Upgrades run reads, so two bounds:

- If a run reads the whole repository as a Performance inspection does, four runs cost about 4 × $184 = **$736 a
  month**.
- If a run reads only the manifests, the release notes, and the files that import an upgraded package, about a tenth of
  the inspectable bytes, the estimate of 400 cents and 1,200 cents a megabyte gives $21.93 a run, about **$88 a month**
  for four.

| A month on Enterprise, $299 with a $250 budget, one repository | Model cost | Fits the budget |
| --- | --- | --- |
| A monthly Performance inspection of a 2 MB repository | $28 | yes |
| A monthly Performance inspection of a 10 MB repository | $124 | yes |
| A monthly Performance inspection of CarlNotes, 14.9 MB | $184 | yes, 74% of it |
| The same with a monthly Security inspection on Opus 5.5 | $284 to $304 | no |
| The same with four manifest-only Upgrades runs | $272 | no |
| A monthly Performance inspection of a 20 MB repository | $244 | yes, with $6 left |
| A Performance inspection at the 40 MB size limit | $484 | no: the start gate refuses it |

Free, Plus, and Premium include no inspections. The budget limits what one Enterprise account's model calls can cost to
$250 a month, $49 under the price before Stripe's fee. A start reserves at most the owner's unreserved budget, so on a
whole $250 budget the pass's Budget is $237, which covers about 19.8 MB at the measured rate. A repository of more than
20.5 MB estimates more than the budget, and the start gate refuses it. A Topic's scheduled Inspection stays in the
cutoff reserve until it runs, so with CarlNotes scheduled, manual inspections pause at 27% of the month's budget until
that Inspection is under way.

## The CarlNotes podcast episode from the saved read, on 2026-12-04

The 137 findings and the architecture read of the measured run were saved in its checkpoint, so the read did not run
again. A scratch script created `doubleoevan/carlnotes Performance` on the owner's account as the create does, private,
with its Topic Repository at 14,941,148 bytes and its first Inspection pinned at `08dcada0` with the run's usage and its
$180.98 on the row. It stored the checkpoint at the key the pinned Inspection reads, reserved, and started the workflow.
The finding activity returned at once on the stored ending, and the comparison, the recording, the email, and the film
ran as they do for any first inspection. The Inspection ended `succeeded` with 137 new findings.

| Measure | Value |
| --- | --- |
| Podcast episode | "The admin console calls out once per user", 30 minutes 46 seconds, 10 chapters, 8 of them findings |
| Podcast episode cost | $3.39 |
| Topic video cost | $0.13, ready |
| The Inspection in all | $184.50: the read $180.98, the context $0.001, the podcast episode, and the topic video |

The chapters run back to back between the 6 second opening cue and the 8 second closing cue, with no cue between them.
The architecture and patterns chapters store an empty `source_url`, and on the podcast episode page their rows show no
link, while each finding chapter's row links its file and lines, such as `apps/api/adminConsole.ts, lines 85 to 99`.

The recording cost $0.11 a minute, more than the $0.048 a minute of the design basis, which allows $2.40 for a 50 minute
podcast episode and its topic video. The inifinichat podcast episode cost $0.04 a minute, and the difference was not
traced. The recording reserves 300 cents, so this Inspection spent $0.52 past its reservation, and a 50 minute podcast
episode of a repository this size would spend about $5.70, $2.70 past it. The reservation is a hold and not a limit, so
nothing was cut short. On Enterprise's $250 budget the whole Inspection is 74%.

## A first inspection's findings, unverified, measured on 2026-12-04

Nothing checks a first inspection's findings against the code before they reach the podcast episode and Fix Prompts.
`verifyInspectionFinding` checks in code that a report's fields fit their limits and that its file, line range, focus
line, and symbol are in the snapshot. It never reads the mechanism. `recheckInspectionFindings` reads a mechanism, but
only for a stored finding that the pass did not report again, so it never runs on a first inspection.

A prototype of a verification step ran from `apps/api/verifyFindings.scratch.ts`, now in the scratch folder. It made
one schema-locked call on `health-inspection-performance`, Claude Fable 5.2 at `xhigh`, for each finding. The call read
the finding's file at the commit with line numbers, whole up to 1,500 lines, and the first line in up to 6 other files
that names the symbol, with 6 lines around it. It returned `confirmed`, `refuted`, or `unclear` with a reason that names
the deciding lines.

The fixtures ran Fable's finding pass once for $1.10. Nine decoys were added, one false finding on each clean symbol in
a picked module, written as a careless pass would. Three of them are on the symbols Kimi K3.1 Pro flagged.
`listOrderAuthors` was left out, because it is a real N+1 query, labelled clean only because its module is not picked.

| Verified | Count | Confirmed | Refuted | Unclear | Cost |
| --- | --- | --- | --- | --- | --- |
| Planted findings the pass reported | 10 | 10 | 0 | 0 | $0.59, $0.023 to $0.138 each |
| Decoys on clean symbols | 9 | 0 | 9 | 0 | $0.19, $0.015 to $0.027 each |
| CarlNotes, every ninth of the 137 | 16 | 16 | 0 | 0 | $1.84, $0.060 to $0.196 each |

Each refusal named the deciding lines, such as the `selectinload` on line 24 of `build_order_summary` and the semaphore
on line 31 of `sync_supplier_catalogs`. At the CarlNotes sample's mean of $0.115 a finding, verifying all 137 would cost
about $16, 8.7% of the read, so the Inspection would total about $200 and fit Enterprise's budget at 80%. On a smaller
repository the share is larger: the fixtures' findings cost $0.059 each to verify against $0.11 each to find. Verifying
at about 105 cents a megabyte lowers the largest repository the start gate allows on a whole $250 budget from about 20.5
MB to about 19 MB. The sample confirmed every CarlNotes finding it read, so on this read the step would have dropped
little. Its value is against a finder that reports false findings, as Kimi did.

The proposed step, not built:

- A verify activity between the finding activity and the comparison. It verifies each report that matches no stored
  finding, which on a first inspection is every report, and drops a refuted one before the comparison writes it.
  Confirmed and unclear findings are kept.
- One call for each finding as the prototype makes it, a few at a time, with its prompt at
  `packages/models/prompts/inspection-finding-verify.md`. Each result is stored on the checkpoint, so a retry repeats no
  call, and it is charged under the limit that the architecture read and the rechecks share, raised to hold it.
- The estimate adds about 105 cents a megabyte, and the findings eval gains the nine decoys as units that pass only if
  the step refutes them.


## Carl's top 30, measured on 2026-12-04

`rankInspectionFindings` ranked the 137 open findings of the CarlNotes run in one call on
`health-inspection-performance`: 30 ranked, $0.60, 108 seconds. Its top five were the home feed loading every owned
and followed topic, the topic page loading its full scan history, every published podcast episode, and every post with
its reactions, and the film reel loading every chapter of every topic. The topic page then read 30 open findings with
no next cursor, five shown and "+ 25 more" under the card, and all 30 rows in the html.

At the $0.11 a minute measured above, a full 150 minute podcast episode records for about $16.50, past the 1,500 cents
the recording stage holds. The reservation is a hold and not a limit, so nothing is cut short.
