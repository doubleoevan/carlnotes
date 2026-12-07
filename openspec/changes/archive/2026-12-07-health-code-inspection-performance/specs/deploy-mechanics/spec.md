# Spec Delta

## ADDED Requirements

### Requirement: The main queue group hosts the two inspection queues

The `main` queue group SHALL host the Workers of the two inspection queues. `inspections`, with two slots, is for an
Inspection's workflow and its long activities, the finding pass and the rechecks among them. `inspection-writes` is for
the comparison that writes its Inspection Findings. The `films` queue group SHALL host none of them. No queue group and
no service SHALL be added, because the work waits on a model and storage.

#### Scenario: A main worker hosts the inspection queues

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `main`
- **THEN** it polls `inspections` and `inspection-writes`

#### Scenario: A worker of the films queue group polls no inspection queue

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `films`
- **THEN** it polls neither `inspections` nor `inspection-writes`

#### Scenario: A worker with no queue group hosts the inspection queues

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` unset
- **THEN** it polls `inspections` and `inspection-writes` beside every other queue, as it does in development

#### Scenario: The rechecks and the comparison run on their own queues

- **WHEN** an Inspection reaches its `comparing` stage
- **THEN** its recheck activity is polled from `inspections`, and its comparison is polled from `inspection-writes`

#### Scenario: The inspection queues add no service

- **WHEN** the release that adds the inspection queues is deployed
- **THEN** production runs the services it ran before, `DATABASE_POOL_COUNT` does not change, and the release runs the
  steps it ran before

### Requirement: An inspection podcast episode records in the main queue group and its topic video renders in films

The `main` queue group SHALL host every queue that `recordInspectionPodcastEpisodeWorkflow` uses, as the
`inspection-podcast-episodes` capability names them: `episode-recordings`, `episode-scheduled-chapters`, and
`episode-encodes`. An inspection podcast episode's topic video SHALL render in the `films` queue group, as a Scan's
does. No main worker SHALL render that topic video, and no worker of the `films` queue group SHALL record or encode
an inspection podcast episode.

#### Scenario: An inspection podcast episode records on a main worker

- **WHEN** a manual Inspection reaches the stage `recording`
- **THEN** its recording workflow and its chapters are polled from `episode-recordings` by a worker of the `main`
  queue group

#### Scenario: A scheduled Inspection's chapters record on a main worker

- **WHEN** a scheduled Inspection reaches the stage `recording`
- **THEN** its chapters are polled from `episode-scheduled-chapters` by a worker of the `main` queue group, and no
  worker of the `films` queue group polls that queue

#### Scenario: An inspection podcast episode encodes on the encode queue

- **WHEN** the chapters of an inspection podcast episode are recorded
- **THEN** its encode is polled from `episode-encodes` by a worker of the `main` queue group, and no encode is polled
  from `episode-recordings`

#### Scenario: An inspection's topic video renders in the films queue group

- **WHEN** an Inspection's podcast episode publishes
- **THEN** its topic video renders on a worker of the `films` queue group, and no main worker renders it

### Requirement: The LiteLLM service alone holds the code inspection key

`CODE_INSPECTION_API_KEY`, one dedicated Anthropic key, SHALL be set on the LiteLLM service alone: in
`docker-compose.yml`, which local development and CI both start, on the Northflank `litellm` service, and in Doppler
dev and prd. It SHALL be listed in `.env.example`. The app and the worker SHALL NOT read it and SHALL reach Claude only
through the proxy. The LiteLLM service SHALL take the key and the `health-inspection-*` aliases in the release that
adds inspections.

#### Scenario: The local proxy has the key

- **WHEN** `bun run carl-up` starts the local services
- **THEN** the LiteLLM container has `CODE_INSPECTION_API_KEY` in its environment

#### Scenario: The worker runs without the key

- **WHEN** the app and the worker start with no `CODE_INSPECTION_API_KEY` in their environment
- **THEN** they start normally, and an Inspection's finding pass still reaches `health-inspection-performance-full`
  through the proxy

### Requirement: Every inspection alias bills the code inspection key with no fallback key

Every `health-inspection-*` and `code-inspection-model*` alias in `litellm-config.yaml` SHALL set `api_key:
os.environ/CODE_INSPECTION_API_KEY`. `docker-compose.yml` and `infra/litellm/Dockerfile` SHALL start the proxy with
`ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` unset, so the proxy has no other Anthropic key to fall back to. A missing
or rejected key SHALL fail the call with a message that names `CODE_INSPECTION_API_KEY`.

#### Scenario: The proxy has no key to fall back to

- **WHEN** `bun run carl-up` starts the local services, or the `litellm` service starts in production
- **THEN** the proxy process has no `ANTHROPIC_API_KEY` and no `ANTHROPIC_AUTH_TOKEN`

#### Scenario: A missing key fails the call by name

- **GIVEN** a proxy started with no `CODE_INSPECTION_API_KEY`
- **WHEN** an Inspection's finding pass calls `health-inspection-performance-full`
- **THEN** the call fails with a message that names `CODE_INSPECTION_API_KEY`
- **AND** no other Anthropic key is billed

#### Scenario: A rejected key fails the call by name

- **GIVEN** a proxy whose `CODE_INSPECTION_API_KEY` Anthropic rejects
- **WHEN** an Inspection's architecture read calls `health-inspection-performance`
- **THEN** the call fails with a message that names `CODE_INSPECTION_API_KEY`

### Requirement: Each inspection alias sets its reasoning effort in the proxy's config

Each inspection alias SHALL set its reasoning effort in `litellm-config.yaml` as `reasoning_effort`, which the proxy
sends as `output_config.effort`. The full read aliases, `health-inspection-<kind>-full`, and the script aliases SHALL
run at `high`. The other `health-inspection-*` aliases SHALL run at `xhigh`, or `high` on a model without it. Every
`health-inspection-*` call SHALL ask for 64,000 output tokens. No inspection or script call SHALL send an effort.

#### Scenario: The full read runs at high with room to think

- **WHEN** an Inspection's finding pass calls `health-inspection-performance-full`
- **THEN** Anthropic receives `output_config.effort` of `high` and a `max_tokens` of 64,000

#### Scenario: The architecture read runs at xhigh

- **WHEN** an Inspection's architecture read calls `health-inspection-performance`
- **THEN** Anthropic receives `output_config.effort` of `xhigh` and a `max_tokens` of 64,000

#### Scenario: A call with an output format keeps the alias's effort

- **WHEN** a recheck calls `health-inspection-performance` with its output format
- **THEN** Anthropic receives an `output_config` that holds both the format and the effort `xhigh`

#### Scenario: The script runs at high and falls back to Claude Opus 5.5

- **GIVEN** a script call to `code-inspection-model` that Claude Fable 5.2 fails after its retries
- **WHEN** the router falls back
- **THEN** `code-inspection-model-fallback` serves it on Claude Opus 5.5 at `high`

#### Scenario: No inspection call sends an effort

- **WHEN** an inspection or a script call is sent
- **THEN** it holds no reasoning effort and no provider option that sets one

### Requirement: A model swap restarts the LiteLLM service with no app deploy

Swapping the model of a `health-inspection-*` alias SHALL be a change to `litellm-config.yaml` and a restart of the
proxy, with no app deploy. In development `bun run litellm:restart` SHALL recreate the proxy container. In production
the Northflank path rule on `litellm-config.yaml` and `infra/litellm/Dockerfile` SHALL rebuild and restart the
`litellm` service alone.

#### Scenario: A pushed config change restarts the proxy alone

- **WHEN** a push changes the model and the four prices of `health-inspection-performance` in `litellm-config.yaml`
- **THEN** the `litellm` service rebuilds and restarts with the new model
- **AND** no app or worker deploy is needed for the new model to take the alias's calls
