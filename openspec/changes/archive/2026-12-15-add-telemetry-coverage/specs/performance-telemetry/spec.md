# Spec Delta

## MODIFIED Requirements

### Requirement: A slow request shows its stages and its queries

A traced request SHALL include a span for each stage of the feed build and of the topic page load, and a span for every database query it sends. The feed build SHALL have a span for reading its sections, loading the batched feed data, assembling each feed, and reading favicon paths. The topic page load SHALL have a span for the visibility gate and for the page's parallel reads. A query span SHALL have `op` `db`, `db.system` `postgresql`, and a closed operation kind as its name, SHALL nest under the stage that sent it, and SHALL NOT include statement text or parameter values. A query sent inside a database transaction SHALL have its span too.

#### Scenario: The feed build shows where its time went

- **WHEN** a traced `GET /api/topic-feed` is slow
- **THEN** the transaction shows the feed build's stage spans, and under each stage, the queries that stage sent with their durations

#### Scenario: A query span names its statement and no value

- **WHEN** the topic page load reads a Topic by its id
- **THEN** the query span's name is a fixed operation such as `select`, and no attribute or data field includes the id

#### Scenario: A query inside a transaction is covered

- **WHEN** a traced request writes inside a database transaction
- **THEN** each statement in the transaction has its own query span, counted once

## ADDED Requirements

### Requirement: A production browser trace continues into the API

An enabled browser SHALL trace route changes and named actions at the configured rate. A trusted same-origin API request SHALL continue its sampled browser trace with one server transaction named by route pattern. No tracing headers SHALL be propagated to unrelated destinations. Existing health, asset, docs, root-file and badge-poll sampling rules SHALL remain effective.

#### Scenario: A browser operation calls the API

- **WHEN** a sampled web navigation requests data from the same-origin API
- **THEN** the browser operation and server transaction share a trace with the expected parent and the server retains its route and query timing
- **AND** a third-party resource request receives no trace context

#### Scenario: A request brings an invalid sampling instruction

- **WHEN** invalid headers or a forced sample accompany an excluded endpoint or reduced-rate badge poll
- **THEN** the API preserves local exclusions and rates and handles the request normally
- **AND** the browser submits no web vitals to Sentry

### Requirement: Each Temporal execution owns its trace

Each Temporal execution SHALL have an independent trace identity and sampling decision. Every Inspection SHALL be traced in configured production. Other workflows SHALL use the existing configured rate, 0.1 by default. A sampled trace SHALL show the workflow root, each reached stage, elapsed time, retries, waits and outcome across workers and queues. Child executions SHALL have separate correlated traces.

#### Scenario: An unsampled request starts an Inspection

- **WHEN** an unsampled request, creation or scheduled job starts an Inspection
- **THEN** its own trace is sampled and includes the reached stages and source reading measurements even if the read fails
- **AND** its podcast recording has an independent trace and sampling decision

#### Scenario: A workflow changes workers

- **WHEN** activities retry on different queues and the workflow resumes on a fresh worker
- **THEN** one trace shows the logical stages, activity attempts, waits and terminal result
- **AND** the workflow does not inherit an unrelated request or another concurrent workflow's context

#### Scenario: Steps overlap or end early

- **WHEN** a workflow records chapters in parallel, handles a stage failure or is cancelled
- **THEN** the stage duration measures elapsed time, parallel work is counted once per attempt and the trace shows the actual stage and termination outcomes

### Requirement: Workflow telemetry is safe across replay and continuation

Telemetry SHALL preserve existing Temporal histories, command order, encrypted payloads, timers, retry limits, results and Langfuse model traces. History replay SHALL send nothing. A continued execution SHALL link to its predecessor without completing the logical business action. Recovery SHALL retain known measurements and suppress duplicate outcomes.

#### Scenario: An existing history replays

- **WHEN** a worker replays a pre-change history or reconstructs work after eviction
- **THEN** the workflow matches the recorded commands, emits nothing from replay and reports subsequent live results once

#### Scenario: Work continues as a new execution

- **WHEN** a backfill or summary continues with outstanding work
- **THEN** the closed execution shows a continuation and the successor has its own correlated identity
- **AND** only the actual terminal result counts as the logical workflow outcome

#### Scenario: A hard termination bypasses normal cleanup

- **WHEN** a workflow closes without a final worker activation
- **THEN** recovery reports the available timing and termination reason once without reading customer payloads into telemetry

### Requirement: Metrics retain useful denominators

Counts by outcome and duration distributions SHALL be independent of trace sampling. Workflow metrics SHALL distinguish retries, queue waits and execution times. Delivery and search metrics SHALL distinguish failed delivery and empty results. Detailed operation timings, sizes and counts SHALL be measured on the corresponding spans. Metric dimensions SHALL have bounded cardinality.

#### Scenario: A search or delivery is unsampled

- **WHEN** a successful empty search and a failed delivery receive no sampled trace
- **THEN** their outcome totals, elapsed distributions and empty or failure counts still advance
- **AND** no metric dimensions include user IDs, repository IDs, URLs, hostnames or arbitrary messages

#### Scenario: An Inspection is traced

- **WHEN** a measured Inspection stage finishes
- **THEN** its span and stored measurement use the same numeric value and unit
- **AND** model calls and token accounting remain in their existing reporting path
