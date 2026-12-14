# Tasks

## 1. One Worker module per queue group

- [x] 1.1 Split `apps/worker/temporalWorkers.ts` into `mainWorkers.ts`, `topicVideoWorkers.ts`, and
  `inspectionWorkers.ts`, with the shared `createWorker`, startup, and shutdown code in one module they import, and have
  `temporal.ts` load the group's module by `await import(...)` (all three for `all`). Verify `bun test apps/worker`
  passes with no behavior change and a dev worker with no queue group still polls every queue.
- [x] 1.2 Make `createWorker` take its workflow bundle URL from the caller, written at each call site as a literal
  `new URL("./workflows/<file>.ts", import.meta.url)`, and check that the child process scripts load by a literal
  `new URL`. Verify `bun scripts/check-workflow-bundles.ts` passes.
- [x] 1.3 Load `countTopicVideosLeft` in `workerGauges.ts` by `await import(...)`, so `temporal.ts` and the modules it
  imports statically reach no film activity. Verify the minute-line tests in `workerGauges.test.ts` pass.
- [x] 1.4 Update `apps/worker/AGENTS.md` for the new files and the dynamic group load. Verify `bunx knip` reports no
  unused file or export.

## 2. The `inspections` queue group

- [x] 2.1 Allow `inspections` in `readWorkerQueueGroup()`. Verify `workerQueueGroup.test.ts` covers `inspections`,
  `main`, `films`, unset (`all`), and a misspelled value that throws.
- [x] 2.2 Add the `INSPECTION_CONCURRENCY` setting to `packages/server/` with 2 as its default and use it for the
  `inspections` Worker's slots. Verify a test reads 2 with no value, 3 with `3`, and throws on `0` or text.
- [x] 2.3 Host the `inspections` Worker in the `inspections` and `all` groups alone, and keep `inspection-writes` and
  the podcast episode queues in `main`. Verify a test lists each group's task queues: `main` has `inspection-writes`
  and no `inspections`, and `inspections` has `inspections` alone.
- [x] 2.4 Size the inspection replica's pool to one share and run the personal sources email check in `main` and
  `all` alone. Raise `DEFAULT_POOL_COUNT` in `packages/db/index.ts` from 14 to 15 and update its share comment. Verify
  the startup line of `bun run temporal:inspections` reads 1 pool share.
- [x] 2.5 Add `temporal:inspections` to the root `package.json` as `doppler run -- env WORKER_QUEUE_GROUP=inspections
  bun apps/worker/temporal.ts`, and update the README's Development section. Verify the script starts a worker that
  logs the `inspections` group.

## 3. Demand, the minute line, and the sweep

- [x] 3.1 Add `carlnotes_inspection_demand` to `workerDemand.ts`, served by the `inspections` and `all` groups alone.
  Verify `workerDemand.test.ts`: 2 running activities and a backlog of 2 behind 1 poller serve 4, and a `main` worker
  serves no inspection demand.
- [x] 3.2 Add `inspectionQueue` to the minute line of the `inspections` and `all` groups, and an `inspection-backlog`
  crossing at one hour built like `TOPIC_VIDEO_BACKLOG_CROSSING`. Verify `workerGauges.test.ts` warns once at the
  hour and that a `main` line has no `inspectionQueue`.
- [x] 3.3 Report an `inspections` queue with no poller from the sweep in `scanQueue.ts`, beside
  `reportTopicVideoQueue`. Verify `scanQueueReads.test.ts` reports it with no poller and stays quiet with one.
- [x] 3.4 Update `apps/docs/deployment.md`'s What to watch and Deploy alerts sections for `inspectionQueue`,
  `inspection-backlog`, the sweep's report, and the new gauge. Verify the doc names each field the code logs.

## 4. The inspection worker hash

- [x] 4.1 Write `apps/worker/inspectionWorkerHash.ts`: walk from `temporal.ts` and `inspectionWorkers.ts` through static
  imports and literal `new URL` targets with `Bun.Transpiler.scanImports` and `Bun.resolveSync`, transpiling first where
  `scanImports` fails, and hash the sorted closure with `bun.lock`, `Dockerfile`, `.bun-version`, every workspace
  `package.json`, the patches, and `packages/db/migrations/meta/_journal.json`. Verify a test that the closure includes
  `runInspection.ts`, `recordInspectionPodcastEpisode.ts`, the three child scripts, and a prompt the finder imports, and
  excludes `runTopicScanActivities.ts` and `renderTopicVideoActivities.ts`.
- [x] 4.2 Verify in the same test that the hash changes when a closure file, `bun.lock`, or the journal changes, and
  stays when a web component changes, through a file reader that changes one file's bytes.
- [x] 4.3 Compute the hash at an inspection replica's startup, log it in the startup line, and serve it with
  `NF_DEPLOYMENT_SHA` at `/inspection-worker-hash` on the metrics port. Verify a test reads both from the endpoint
  and that a `main` worker answers 404 there.
- [x] 4.4 Hash the ids of the keys in `ENCRYPTION_KEYS`, never the keys, into the hash, so a key rotation deploys the
  inspection service. Verify that adding or removing a key changes the hash and new bytes under the same id do not.

## 5. The release job and the workflow

- [x] 5.1 Write the `inspections-release` job's entry under `apps/worker/` and add the root script
  `inspections:release` as `doppler run -- bun apps/worker/runMonitoredJob.ts inspections-release -- bun <entry>`. It
  compares the hashes, skips if equal, and otherwise deploys `NF_DEPLOYMENT_SHA` through the Northflank API and waits
  up to ten minutes for `COMPLETED` and the new commit at the endpoint. Verify tests with a stubbed `fetch`: equal
  hashes skip, different hashes deploy, an unreadable hash deploys, and a `FAILED` deployment or a timeout exits 1.
- [x] 5.2 Insert the JobRun `run-inspections-release` in `infra/northflank/release-main.json` after `run-edge-purge`
  and before `deploy-films`, on the release's build, and update the workflow's description. Verify the file parses
  and lists the steps in the order the deploy-mechanics spec gives.
- [x] 5.3 Update `apps/docs/deployment.md`: the Release jobs section, the Services table (`temporal-inspections` with
  its size, replicas, grace, disk, and port), the queue and slots table (`inspections` on `temporal-inspections` with
  `INSPECTION_CONCURRENCY`), the capacity runbook (the autoscaling target and disk follow `INSPECTION_CONCURRENCY`,
  the pool count of 29), the Job monitors, and the owner's Northflank steps for the service, the job, its API token,
  and the cutover order. Verify every Northflank value in the doc matches the design.
- [x] 5.4 Add the job's entry to `knip.jsonc` if knip does not reach it. Verify `bunx knip`, `bun test scripts`, and
  `scripts/check-structure.sh` pass with the new scripts.
- [x] 5.5 Give the job's deploy request and status reads a 30-second time limit, log a status read's HTTP error, and
  skip only if the last deployment completed. Verify that a matching hash after a failed deployment deploys again.

## 6. Sizing from measurement

- [x] 6.1 Measure the disk peak of the snapshot, static check, and reader child processes on the largest inspection
  eval fixture and on an archive built to `INSPECTION_ARCHIVE_LIMITS`, with two slots running. Record the numbers and
  the disk they give (`slots × (50 MB + 1 GiB + peak) × 1.5`, rounded up) in `apps/docs/deployment.md`. Verify the
  doc's disk value matches the formula and the measurement.

## 7. OpenAI long-context prices

- [x] 7.1 Add the four `_above_272k_tokens` long-context prices to every OpenAI inspection route in
  `litellm-config.yaml`, GPT-6.2 Astra and GPT-6.2 Sol alike, keeping their short-context prices. Verify that a proxy
  started from the file lists the long-context prices on all six OpenAI aliases in `/model/info`.
- [x] 7.2 Move `ModelTokenPrices` to `packages/contracts/inspectionModelCalls.ts` with an optional `longContext`, read
  it in `readLiteLLMModelPrices` from the `_above_<n>k_tokens` keys, and price `inspectModelCost`, `aliasModelCost`,
  `toTokenCostDollars`, and a customer call's pending cents through one `toCallTokenPrices(prices, promptTokens)`.
  Verify tests: a GPT-6.2 Astra call of 20,000 uncached, 280,000 cache read, and 2,000 output tokens costs $0.664, a
  272,000 token prompt keeps the short prices, and a Claude route charges one set of prices at any size.
- [x] 7.3 Give each inspection model a long-context estimate ratio in `packages/contracts/inspectionEstimates.ts`, 2 for
  GPT-6.2 Astra and 0.5 for GPT-6.2 Sol, applied to the inspectable bytes past 1,088,000. Verify a test that a 2,000,000
  byte Performance pick estimates 4,395 cents on GPT-6.2 Astra and 3,300 on Claude Fable 5.2, and a configuration test
  that every `openai/` inspection route names all four long-context prices at the same 272K the estimate uses.

## 8. Compare GPT-6.3 Astra with GPT-6.2 Astra

- [x] 8.1 Add `--inspection-model` to the inspection findings eval, binding its non-Security fixtures and the Tech Stack
  eval to that platform model, record each pass's ending in the result, and save a non-default model's result as
  `inspection-findings-openai-premium`. Document the option in `evals/README.md`. Verify a dry run lists the fixtures it
  binds.
- [x] 8.2 Run `bun run eval:inspection-findings -- --inspection-model openaiPremium` three times on a side proxy whose
  premium OpenAI routes name `gpt-6.3-astra` and once on one that names `gpt-6.2-astra`. Keep GPT-6.2 Astra on the
  routes, the picker label, and the Fix Prompt model recommendations unless GPT-6.3 Astra's average of Performance
  issues found is at or above GPT-6.2 Astra's. Verify every pass ended without a refusal and every call names the bound
  model, commit GPT-6.2 Astra's result and GPT-6.3 Astra's three under `evals/results/gpt-6-3-astra/`, and record every
  run in the design.
- [x] 8.3 Run `bun run eval:inspection-findings` on the default model and commit its score, as the routing table
  requires for a change to the model an inspection kind calls. Verify the default result's score is recorded.

## 9. Integration checks

- [x] 9.1 Run each queue group locally beside the running dev stack, without stopping it, each on its own
  `WORKER_METRICS_PORT`: `temporal:main`, `temporal:films`, `temporal:inspections`, and no group. Verify with
  `temporal task-queue describe` that `inspections` is polled only by the inspection and ungrouped workers, and that
  each worker's `/metrics` serves the gauges its group owns.
- [x] 9.2 Start a local Inspection on the premium OpenAI model with the inspection worker running, and verify it
  completes, its model calls name the route's model, and its email goes out from the main worker.
- [x] 9.3 Run the verification gate from CLAUDE.md and verify it passes: `bunx biome check .`,
  `bun run check:components`, `bun scripts/check-package-boundaries.ts`, `bun scripts/check-dependency-pins.ts`,
  `bunx knip`, `bun scripts/check-component-parity.ts`, `bun scripts/check-client-parity.ts`,
  `bun scripts/check-purchase-paths.ts`, `bun scripts/check-contract-freeze.ts`, `bunx tsc -b`,
  `bun scripts/check-workflow-bundles.ts`, `bun test`, and `bun run smoke:mcp-views`.
- [x] 9.4 Note Northflank's fixed five-minute scale-in window in the capacity runbook of `apps/docs/deployment.md`.
  Verify the runbook names it.
- [x] 9.5 Keep the inspection podcast chapter call's schema strict in
  `packages/pipeline/inspections/inspectionPodcastEpisodeScript.ts`: send each optional key, a turn's `style` among
  them, as required and nullable, and parse null as absent. Verify in its test that the sent schema is strict with
  every key required and that a null key parses as absent, then make one live chapter call on GPT-6.2 Astra.
- [x] 9.6 Mark a script call that the provider refuses with a 400 non-retryable in
  `apps/worker/nonRetryableScriptFailures.ts`, through `isInvalidModelRequest` in `packages/models/models.ts`. Verify
  that a 400 fails as `InvalidModelRequest` and a 429 or a 503 is thrown as it is in
  `apps/worker/nonRetryableScriptFailures.test.ts`, and that a refused chapter call is made once and fails the podcast
  episode once in `apps/worker/workflows/recordInspectionPodcastEpisode.test.ts`.
- [x] 9.7 Add the owner's step to `apps/docs/deployment.md`: after the deploy, list the recordings still running whose
  `writeInspectionPodcastEpisodeChapter` retries an invalid schema, and confirm each finishes and its Inspection
  succeeds.

## 10. Fix Prompt export

- [x] 10.1 Rewrite the untrusted data paragraph in `apps/api/inspection/assembleFixPrompt.ts` with the trust and
  no-open-decision rules, write every field unquoted, keep only the fix sketch quoted, and escape only `[`, `]`, `<`,
  and `>` in `toFixPromptFieldText`, with a leading block marker escaped in the GitHub issue's paragraphs. Verify a
  hostile finding adds no step, heading, or link, and `TOPIC_SCANS_PAGE_SIZE` stays as written.
- [x] 10.2 Rewrite `measureFirst`'s baseline step as a local fixture measurement and its change step for contract
  changes, and rewrite the permalink's line anchor to the code label's lines, dropping the Tech Stack read's own
  rewrite. Verify both by unit tests.
- [x] 10.3 Merge the export's findings that share a fix for `measureFirst`, `testFirst`, and `quality`, order the issues
  by file and line, tell the agent to keep a task list and work every issue to the end in one run, and end every
  shape's export with the status table line. Verify with a unit test per rule and an export snapshot of three
  findings where two share a fix.
- [x] 10.4 Extend the `inspection-fix-guidance.md` prompt fragment with these rules, splice it into
  `prepare-inspection-guidance.md`, `prepare-quality-guidance.md`, and `prepare-security-guidance.md` through
  `inspectionGuidance.ts`, and bump their versions. Verify the written guidance prompts hold the fragment's rules.
- [x] 10.5 Update the Fix Prompt dialog stories, `fixPromptRoute.test.ts`, `apps/api/AGENTS.md`, and the Health Code
  Inspections docs page to the new text. Verify the stories' texts match what the assembler builds.

## 11. The script's model

- [x] 11.1 Write a platform-paid script on `toDefaultInspectionModel(kind)` in `inspectionScriptModel`, keeping
  Security's bound-model assertion, the own-key dispatch, the call recording, and the zero charge on a customer key.
  Verify in `packages/models/models.inspectionScriptModel.test.ts` that a platform-paid Performance Inspection on
  GPT-6.2 Astra asks for `code-inspection-model` and its spend row holds that alias's prices, and that an own-key OpenAI
  Inspection sends its script to the customer's model at the grant's rates and charges nothing.
- [x] 11.2 Add `defaultEstimateScriptCents` to each inspection kind and price it at the default model's ratio in
  `toDefaultInspectionEstimateCents`. Verify that Performance on GPT-6.2 Sol estimates 1,200 cents for 1,000,000 bytes,
  Security 1,060, and Tech Stack on GPT-6.2 Sol 623.
- [x] 11.3 Update `packages/models/AGENTS.md`, `packages/pipeline/AGENTS.md`, `apps/docs/development-services.md`, and
  the Health Code Inspections docs page to say which model writes the script. Verify `bun run build:docs` succeeds.
- [x] 11.4 Verify in `packages/pipeline/inspections/writeInspectionPodcastEpisodeScript.test.ts` that the outline's
  prompt holds the repository Journal's Takeaway beside the field notes, on a platform-paid Inspection on GPT-6.2 Astra
  through `code-inspection-model` and on an own-key OpenAI Inspection through the customer's model.

## Workflow follow-up

- Before the push, the owner creates `temporal-inspections` and `inspections-release` in Northflank, sets Doppler
  prd's `DATABASE_POOL_COUNT` to 29, and applies `infra/northflank/release-main.json`, in the order the deployment
  guide gives.
- After the deploy, the owner confirms that the recordings that were retrying a refused chapter call finish, as the
  deployment guide says.
- Archive through `/ship` with `openspec archive inspections-service --yes`.
