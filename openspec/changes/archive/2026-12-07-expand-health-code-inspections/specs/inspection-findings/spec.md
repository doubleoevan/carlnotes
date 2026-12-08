## ADDED Requirements

### Requirement: Subject sessions preserve verified evidence

A full Performance read SHALL cover database queries, hot-path I/O, memory and allocation, frontend rendering and bundle, and concurrency and jobs in separate bounded sessions. They SHALL reuse an identical cacheable prefix with a snapshot-derived repository map. No subject SHALL compact or lower reasoning effort to finish.

#### Scenario: Large fixture

- **WHEN** one partition nears the usable context limit
- **THEN** checkpoint coverage before overflow and continue with fresh bounded context, zero compactions and all verified evidence

#### Scenario: Cross-subject mechanism

- **WHEN** two subjects cite the same operation and cause
- **THEN** use one verified Inspection Finding, one fingerprint and one primary score contribution independent of completion order

#### Scenario: Map coverage

- **WHEN** the fixture contains modules, symbols, routes, jobs, shared types and queries
- **THEN** include callers and evidence references in the map without executing repository content

### Requirement: Narrow reads show their limits

Tool limits SHALL be tunable by evaluation. A tool SHALL read a symbol or bounded range by default, page explicit whole-file requests, return bounded search snippets and point to an earlier visible turn for repeated unchanged ranges.

#### Scenario: Large output

- **WHEN** an ordinary read or search exceeds its allowance
- **THEN** start with 200 lines and 16 KiB per read or 20 hits of 200 characters and 8 KiB per search with a continuation. Raise limits that reduce evaluated accuracy

#### Scenario: Pointer survives only inside context

- **WHEN** a range is requested twice and then requested from another session
- **THEN** return a pointer only for the visible repeat and materialize evidence in the new session

### Requirement: Static matches require confirmation

Queries inside loops, synchronous request I/O and unbounded reads SHALL supply located candidates to the appropriate session. Each requires model confirmation, deterministic verification and an accuracy judgment before acceptance.

#### Scenario: False positive

- **WHEN** a loop calls a proven in-memory lookup
- **THEN** create no Inspection Finding from that match

#### Scenario: Untrusted instruction

- **WHEN** source or tool output attempts to redirect the reader
- **THEN** fence it as data and retain the original task and permitted paths

### Requirement: Incremental accuracy checks cover all outstanding work

Every incremental read SHALL recheck open, reopened and fixed-unverified findings, including unchanged modules. Scheduled accuracy and recheck calls SHALL use provider batches when available within the deadline and policy. Synchronous fallback SHALL preserve the chosen account and effort.

#### Scenario: Partial batch

- **WHEN** some items completed and others were never processed
- **THEN** deduplicate completed items and retry only confirmed unprocessed work

#### Scenario: Unavailable batch

- **WHEN** the selected customer or platform route lacks batch support or the read cannot wait
- **THEN** make normal calls using that same payer

#### Scenario: Incomplete evidence

- **WHEN** a limit prevents an essential judgment
- **THEN** leave status unchanged, report missing coverage and do not advance the incremental baseline

### Requirement: Each cost cut retains the evaluation bar

The release SHALL record a pre-cut instrumented baseline and each isolated change’s cost and score. Keep the selected model and effort. Revert changes below the current detection bar.

#### Scenario: Paired fixture

- **WHEN** the full and incremental suites run
- **THEN** require at least nine of ten original issues, no clean or excluded flags, at most two unlabelled results and both planted incremental defects

#### Scenario: Cost comparison

- **WHEN** the paired small-change fixture uses matched rates and fresh caches
- **THEN** require incremental estimated model cost at most half of the comparable full read and report both values

## MODIFIED Requirements

### Requirement: A Performance inspection's findings are found on the performance kind's aliases

For platform full reads, `inspectModel` in `packages/models/models.ts` SHALL choose the alias by kind and role from `INSPECTION_KIND_ALIASES`.
`performance` SHALL map `fullRead`, the finding pass's role, to `health-inspection-performance-full` and `inspection`,
the architecture read's and the recheck's, to `health-inspection-performance`. `litellm-config.yaml` maps each to a
model, Claude Fable 5.2 by default, and no model name SHALL be in code. Each call SHALL bill the platform inspection key.

#### Scenario: The pass calls the full read alias

- **WHEN** a full Performance inspection reaches its `finding` stage
- **THEN** every model call of the finding pass SHALL name `health-inspection-performance-full` at the LiteLLM proxy
- **AND** the proxy SHALL bill the call to the platform inspection key at the alias's configured prices

#### Scenario: The architecture read and the recheck call the kind's alias

- **WHEN** a Performance inspection makes its architecture read and a recheck call
- **THEN** each SHALL reach its model through `inspectModel` with the kind `performance` and the role `inspection`
- **AND** each SHALL name `health-inspection-performance`

#### Scenario: The config chooses the model

- **GIVEN** `litellm-config.yaml` maps `health-inspection-performance-full` to a model other than Claude Fable 5.2
- **WHEN** a Performance inspection's finding pass sends a turn
- **THEN** the turn still names `health-inspection-performance-full`, and the proxy sends it to the configured model

### Requirement: Every inspection alias call goes through the proxy's Anthropic Messages route

This applies to platform Anthropic Messages calls. Other supported provider routes still require LiteLLM. Every call to one of an inspection kind's aliases SHALL go through the LiteLLM proxy's Anthropic
Messages route, `/v1/messages`, which resolves the alias and sends Anthropic's own fields through. The client SHALL be
the official `@anthropic-ai/sdk` with its base url at the proxy and its fetch through the module's LiteLLM fetch. No
such call SHALL reach a provider around the proxy.

#### Scenario: The calls use the Anthropic Messages route

- **WHEN** the finding pass sends a turn
- **THEN** the request SHALL go to the proxy's `/v1/messages` route as an Anthropic Messages request
- **AND** it SHALL reach no OpenAI-compatible route

#### Scenario: A call that skips the proxy fails the tests

- **WHEN** a file outside `packages/models/models.ts` imports an Anthropic SDK or fetches `api.anthropic.com`
- **THEN** `scripts/litellmModelRequests.test.ts` SHALL fail and name that file

### Requirement: The finding pass reads the repository across many turns with its read tools

The finding pass SHALL read the repository as an agent reads a codebase: it lists folders, searches text, and reads
files with `listFolder`, `searchText`, and `readFile` across as many turns as its Budget allows, and reports each
Inspection Finding as it goes. The read plan SHALL bound incremental traversal and individual tool output. `searchText` SHALL be a literal substring search
with a result limit, and `readFile` SHALL take a line range.

#### Scenario: A repository larger than one context is read whole

- **GIVEN** a snapshot of 14,800,000 bytes, more than one model context holds
- **WHEN** the finding pass runs with a Budget it does not reach
- **THEN** it SHALL be able to read any file of the snapshot in some turn
- **AND** no rule SHALL end the pass for the bytes it has read

#### Scenario: A loop in one module that calls a query in another

- **GIVEN** a snapshot whose `apps/api` loops over rows and calls, for each row, a query in `packages/db`
- **WHEN** the finding pass reads the loop and then searches for and reads the query
- **THEN** it MAY report the mechanism as one Inspection Finding

### Requirement: The finding pass caches its prompt and conversation

On cache-capable routes the system prompt and the context SHALL carry an explicit cache breakpoint, and the pass SHALL ask for automatic caching
of the conversation. Use five minutes for calls within that window and one hour only to bridge a measured gap that would lose reuse.

#### Scenario: Every turn after the first reads the cache

- **WHEN** a finding pass makes its second and later turns
- **THEN** each turn's usage SHALL show cache read tokens above zero

### Requirement: A Performance inspection's finding pass stops at its Budget and keeps what it verified

This budget applies to legacy full reads. New reads use their approved per-mode budgets. A Performance inspection's finding pass SHALL have no step limit and SHALL stop at its Budget, its spend limit. Its
Budget SHALL be the lower of 50,000 cents and the amount the Inspection reserved at its start less 2,500 cents. At the
Budget the loop SHALL get one last step to stop. The Inspection Findings already reported and verified SHALL be kept,
and the Inspection SHALL go on to the comparison with them.

#### Scenario: A long pass has no step limit

- **GIVEN** a finding pass with a Budget of 50,000 cents that has made 500 turns and spent 9,000 cents
- **WHEN** the model asks for another tool call
- **THEN** the pass SHALL make it

#### Scenario: The pass reaches its Budget

- **GIVEN** an Inspection that reserved 52,500 cents at its start
- **WHEN** the pass's model calls have cost 50,000 cents at step 1,410
- **THEN** it SHALL get one last step and stop
- **AND** the findings it had reported and verified SHALL be kept

#### Scenario: A smaller reservation lowers the pass's Budget

- **GIVEN** an Inspection that reserved 11,500 cents at its start
- **WHEN** the pass's model calls have cost 9,000 cents
- **THEN** it SHALL get one last step and stop
- **AND** 2,500 cents SHALL stay for the architecture read, the rechecks, the podcast episode, and the topic video

#### Scenario: A limit is not a failure

- **WHEN** a finding pass stops at its Budget
- **THEN** the Inspection SHALL NOT fail for that reason
- **AND** the architecture read SHALL still be made

### Requirement: A Performance inspection's architecture read and recheck calls have their own limit, at most 1,000 cents

This limit applies to legacy full reads. Use the approved accuracy allowance for new modes. A Performance inspection's architecture read and recheck calls SHALL be charged to the Inspection under their own limit,
apart from the finding pass's Budget: the lower of 1,000 cents and what the reservation has left above 1,500 cents after
the pass. The cost of the finding pass SHALL NOT count against that limit, so a pass that stops at its Budget SHALL
still be followed by the architecture read and the rechecks.

#### Scenario: The pass spent its whole limit

- **GIVEN** a finding pass that stopped at 50,000 cents
- **WHEN** the Inspection makes its architecture read and rechecks 4 stored findings the pass did not report
- **THEN** those calls SHALL be made
- **AND** their cost SHALL count against the limit of 1,000 cents and not against the pass's 50,000 cents

#### Scenario: A smaller reservation lowers the limit

- **GIVEN** an Inspection that reserved 11,500 cents at its start and whose finding pass stopped at 9,600 cents, its
  last step past its Budget
- **WHEN** the Inspection makes its architecture read and its rechecks
- **THEN** their limit SHALL be 400 cents, so 1,500 cents stay for the podcast episode and the topic video

#### Scenario: A pass that cost less leaves the whole 1,000 cents

- **GIVEN** an Inspection that reserved 11,500 cents at its start and whose finding pass cost 9,000 cents
- **WHEN** the Inspection makes its architecture read and its rechecks
- **THEN** their limit SHALL be 1,000 cents

#### Scenario: The calls are part of the Inspection's cost

- **WHEN** a finding pass costs 9,800 cents and the architecture read and the rechecks cost 500 cents
- **THEN** the Inspection's cost SHALL include both

### Requirement: The architecture read comes before the rechecks and a recheck not made waits for the next Inspection

Preserve this deferral for legacy reads. For incremental work, checkpoint deferred judgments before advancing a baseline. The architecture read SHALL be made before the recheck calls, and the rechecks SHALL go `fixedUnverified` findings
first. If their limit is reached, no further recheck call SHALL be made. Each Inspection Finding not yet
rechecked SHALL keep its status, and the next Inspection SHALL recheck it. Reaching the limit SHALL NOT fail the
Inspection. A finding whose file or symbol is gone needs no call, so the limit SHALL NOT hold it back from `fixed`.

#### Scenario: The architecture read comes first

- **WHEN** an Inspection's finding pass ends with 6 stored findings that it did not report
- **THEN** the architecture read's call SHALL be made before the first recheck call

#### Scenario: Findings marked fixed are rechecked first

- **GIVEN** 8 stored `open` findings and 2 `fixedUnverified` findings that the pass did not report
- **WHEN** the rechecks start
- **THEN** the 2 `fixedUnverified` findings SHALL be rechecked before any of the 8 `open` ones

#### Scenario: The limit is reached with open findings not yet rechecked

- **GIVEN** 40 stored `open` findings that the pass did not report
- **WHEN** the limit of 1,000 cents is reached after the recheck of the 25th
- **THEN** no further recheck call SHALL be made and the Inspection SHALL NOT fail for that reason
- **AND** the other 15 SHALL stay `open` and count as still open
- **AND** the next Inspection SHALL recheck each of them that it does not report

#### Scenario: The limit is reached before a finding marked fixed is rechecked

- **WHEN** the limit of 1,000 cents is reached before the recheck of a `fixedUnverified` finding that the pass did not
  report
- **THEN** the finding SHALL stay `fixedUnverified` and be in none of the Inspection's counts
- **AND** the next Inspection SHALL recheck it before any `open` finding

#### Scenario: A file that is gone needs no call

- **GIVEN** an Inspection whose architecture read and rechecks have reached the limit of 1,000 cents
- **WHEN** a stored `open` finding that was not yet rechecked names a file the commit's tree listing does not hold
- **THEN** its status SHALL be `fixed`

## REMOVED Requirements

### Requirement: The finding pass compacts its context at 300,000 input tokens and loses no finding

**Reason**: Automatic compaction rewrites the cached prefix.

**Migration**: Continue bounded subject partitions and retain counts for historical inspections.
