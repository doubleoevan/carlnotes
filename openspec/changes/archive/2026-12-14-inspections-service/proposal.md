# Proposal

## Why

Inspections share `temporal-worker` with every Scan. Each replica runs two finding passes that hold a slot for up to
eight hours, starts snapshot, static check, and reader child processes beside the Scans, and never scales on
inspection work, because `carlnotes_scan_demand` counts the scan queues alone. Every push to `main` restarts those
replicas, and each cut pass resumes from its checkpoint by sending its whole conversation to the model again. In the
last 300 commits on `main`, 178 changed no file that the inspection code imports and added no migration, so most of
those restarts bought nothing.

OpenAI released GPT-6.3 Astra (`gpt-6.3-astra`) on 2026-12-11 as the successor to GPT-6.2 Astra, at the same prices. In
three runs of the inspection findings eval it found 8, 9, and 9 of the 10 planted Performance issues, an average of 8.7,
where GPT-6.2 Astra found 9 on the same fixtures, so the platform's premium OpenAI choice stays on GPT-6.2 Astra. Trying
it turned up two faults that GPT-6.2 Astra has too: OpenAI charges every token of a call past 272K input tokens at
long-context prices that the app never charged, and OpenAI refused every podcast episode chapter call on an OpenAI
route.

A Fix all export of 32 Performance issues left about 20 open. The export quoted the fix and test guidance and then
called every quoted block untrusted. It asked for production numbers an agent cannot get, told the agent to keep
behavior the same when the fix needed a contract change, left choices open, listed issues that share a fix apart,
asked for no final status, and named one line range in the code label and another in its link.

## What Changes

- Add the `inspections` queue group. `WORKER_QUEUE_GROUP=inspections`, started by the new root script
  `temporal:inspections`, polls the `inspections` task queue alone: the Inspection workflow, its long steps, and the
  recording child workflow that runs on that queue. **BREAKING** for deploys: the `main` queue group stops polling
  `inspections`. It keeps `inspection-writes` and every podcast episode queue the recording uses. A worker with no
  queue group still polls every queue, as development does.
- Run the group as a new Northflank service, `temporal-inspections`: 4 vCPU and 8 GB, one replica always running,
  autoscaled from 1 to 4 on a new `carlnotes_inspection_demand` gauge at a target of 2, one pool share a replica, a
  disk sized from the archive limits and the measured peak of the child processes, and a 150 second termination grace.
- Serve `carlnotes_inspection_demand` from inspection replicas: the inspection activities in progress on the replica
  plus its share of the `inspections` backlog. A main worker never serves it.
- Make the slots a replica gives `inspections` the setting `INSPECTION_CONCURRENCY`, 2 by default.
- Add `inspectionQueue` to the worker's minute line with an `inspection-backlog` warning after an hour's wait, as
  `topic-video-backlog` works for films. The sweep reports an `inspections` queue that no Worker polls, as it does for
  the film queue.
- Deploy `temporal-inspections` before `temporal-worker` in `release-main`, so `inspections` always has a poller
  during the cutover. A new release job, `inspections-release`, compares a hash of the inspection worker's import
  closure, worked out from its entry, with the hash the running replicas serve. It deploys the new build only if
  the hashes differ, so a push that changes no inspection code and adds no migration leaves running passes alone.
- Keep the `openaiPremium` platform model on GPT-6.2 Astra. Each eval run's result is saved: GPT-6.2 Astra's as
  `evals/results/inspection-findings-openai-premium.json` and GPT-6.3 Astra's three under
  `evals/results/gpt-6-3-astra/`.
- Charge OpenAI's long-context prices. Past 272,000 input tokens OpenAI charges every token of a call at $16, $0.80,
  $20, and $60 a million for GPT-6.2 Astra and $4, $0.20, $5, and $15 for GPT-6.2 Sol. Every OpenAI inspection route
  in `litellm-config.yaml` names them, and the app prices a call's recorded cost, its pass's spend and session limits,
  and its owner's monthly spend at them. The default estimate prices the bytes past 272,000 tokens at the long-context
  ratio. A finding pass on OpenAI never compacts, so a whole-repository read passes 272K often.
- Write the podcast episode script of every Inspection that CarlNotes pays for on the kind's default model from
  `toDefaultInspectionModel`, whatever model the Topic chose, so Carl and Vienna sound the same on every Inspection. The
  script reads only stored data: the architecture read, the planned Inspection Findings, the field notes, and the
  Takeaways from the repository Journal, so a fixed model loses nothing. An owner's own key still writes it on the
  owner's provider and model. The default estimate prices the script at the model that writes it.
- Rework the Fix Prompt export and the guidance that feeds it. Only the fix sketch stays quoted, and the opening says
  the code and quoted blocks are untrusted, each issue's fix and test are the plan to check against the code, and no
  decision stays open. Performance measures on a local fixture and carries a contract change through every caller.
  Findings that share a fix become one issue, the issues follow file order, the agent keeps a task list, and the
  export ends with a status table. The code label and the link name one line range. The three guidance prompts
  splice one fragment that names one default fix and writes measurements as local ones.
- Confirm that Performance, Quality, and Tech Stack, the kinds that offer GPT-6.2 Astra, complete on it. Security
  never offers an OpenAI model.
  An Inspection's podcast episode chapter call sends each optional key as required and nullable, because OpenAI's
  strict structured outputs refuse an optional key, and parses null as absent. Until now every chapter call on an
  OpenAI route was refused, retried for an hour, and failed the Inspection. A script call that the provider refuses
  with a 400 now fails for good on its first attempt, and the deployment guide has the owner confirm that the
  recordings caught retrying finish.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `deploy-mechanics`: the worker gains the `inspections` queue group and its service. The `main` group stops hosting
  `inspections`. The service scales on its own gauge. `release-main` deploys it before the worker, or skips it when
  its import closure and the migrations are unchanged. The recording child's workflow runs in the inspections group.
- `performance-telemetry`: the `inspections` queue is described beside its pollers, the sweep reports it unpolled,
  the minute line warns on an hour's backlog, and inspection replicas serve inspection demand.
- `workspace-structure`: the root scripts `temporal:inspections` and `inspections:release` start the new service and
  the new release job.
- `inspection-model-access`: every kind that offers GPT-6.2 Astra completes on it, OpenAI calls are charged at the
  long-context prices past 272K input tokens, and an OpenAI model's estimate prices the bytes past them.
- `fix-prompts`: the opening paragraph, the unquoted fields, the line range, the measure-first steps, the export's
  grouping, order, and status table, and the guidance rules change.
- `inspection-report-cards`: each kind's ranking picks the issues that fill Fix all's limit, and the prompt lists them
  by file.
- `mcp-server`: the Quality sort scenario says Fix all picks its issues in severity order.
- `monthly-budget-cutoffs`: the default estimate's living numbers match the code's 900 fixed cents, with the script
  priced at its writer.
- `inspection-podcast-episodes`: a platform-paid script is written by the kind's default model, an own key writes it
  on the customer's model, and the default estimate prices it at the model that writes it.
- `podcast-episode-rendering`: a script call that the provider refuses with a 400 fails the Podcast Episode with no
  retry, as a spent budget does.

## Impact

- Worker: `apps/worker/temporal.ts`, `temporalWorkers.ts` split into `mainWorkers.ts`, `topicVideoWorkers.ts`, and
  `inspectionWorkers.ts`, `workerQueueGroup.ts`, `workerDemand.ts`, `workerGauges.ts`, `scanQueue.ts`, the new
  `inspectionWorkerHash.ts` and `inspectionsRelease.ts`, `packages/server/inspectionSettings.ts`, and their tests.
  `packages/db/index.ts` gains a pool share in its default count.
- Deploys: `infra/northflank/release-main.json`, a new `temporal-inspections` service and `inspections-release` job in
  Northflank, `DATABASE_POOL_COUNT` in Doppler prd from 25 to 29, and a Northflank API token on the job alone.
- Models: the long-context prices in `litellm-config.yaml`, the token prices in
  `packages/contracts/inspectionModelCalls.ts`, `packages/models/litellmProxy.ts`, `budget.ts`,
  `inspectionModelCallUsage.ts`, `inspectionModelAliases.ts`, and `modelPriceTestFixtures.ts`, the estimate in
  `packages/contracts/inspectionEstimates.ts`, the strict chapter schema in
  `packages/pipeline/inspections/inspectionPodcastEpisodeScript.ts` with its prompts in
  `inspectionPodcastEpisodePrompts.ts`, the invalid request check in `packages/models/models.ts` and
  `apps/worker/nonRetryableScriptFailures.ts`, and the inspection findings eval's model option with its saved results.
- Fix Prompts: `apps/api/inspection/assembleFixPrompt.ts`, `assembleFixPromptExport.ts`, and their tests with an export
  snapshot, `apps/api/inspection/fixPromptRead.ts`, the three guidance prompts and the `inspection-fix-guidance.md`
  fragment with their builder in `packages/pipeline/inspections/inspectionGuidance.ts`, and the Fix Prompt dialog
  stories.
- Docs: `apps/docs/deployment.md`, `apps/docs/development-services.md`, the Health Code Inspections docs page, the root,
  worker, api, contracts, models, pipeline, and server AGENTS.md files, `evals/README.md`, the domain-model skill,
  `audit-structure.md`, and the README's Development section for the new scripts.
- No api route, contract, or mobile change. The frozen api contracts do not change. A Fix Prompt's text changes, and its
  response's shape does not.
