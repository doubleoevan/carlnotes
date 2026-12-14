# Spec Delta

## MODIFIED Requirements

### Requirement: Finding types are a closed list for each inspection kind

Each inspection kind SHALL accept only its own closed list. Performance SHALL accept `nPlusOneQuery`, `unboundedQuery`, `synchronousIoOnHotPath`, `unboundedFanOut` and the six AI guardrails and three Worker reliability types below. Quality keeps a type per numbered check with checks 17–23 sharing one module type. Tech Stack keeps `adoptPackageFeature` and `replacePackage`. Refuse all cross-kind reports.

#### Scenario: A query for each row of a loop

- **WHEN** a function queries one customer for each order inside a loop
- **THEN** the finding's type SHALL be `nPlusOneQuery`

#### Scenario: A query with no limit

- **WHEN** a function selects every row of a table with no limit
- **THEN** the finding's type SHALL be `unboundedQuery`

#### Scenario: Blocking input or output on a request

- **WHEN** a request handler reads a template with `readFileSync` on every request
- **THEN** the finding's type SHALL be `synchronousIoOnHotPath`

#### Scenario: Concurrent calls with no limit

- **WHEN** a function starts one concurrent call for every warehouse with no limit on how many are in flight
- **THEN** the finding's type SHALL be `unboundedFanOut`

#### Scenario: A vague smell has no finding type

- **WHEN** the model reports that a function is hard to follow under a finding type that is not on the list
- **THEN** the report SHALL be refused
- **AND** no Inspection Finding SHALL be stored for it

#### Scenario: A specific model fan-out has one primary subject

- **WHEN** one uncapped fan-out launches concurrent model requests for a growing collection
- **THEN** report `unboundedModelConcurrency` under AI guardrails once
- **AND** the finder prefers the specific type over `unboundedFanOut` and repeated reports use the existing fingerprint and comparison without an identity mapping
- **AND** retain `unboundedFanOut` for independent non-model work

### Requirement: Subject sessions preserve verified evidence

A full Performance read SHALL cover Database queries, Hot-path I/O, Memory and allocation, Frontend rendering and bundle, Concurrency and jobs, AI guardrails and Worker reliability in separate bounded sessions. Sessions SHALL reuse an identical cacheable prefix with a snapshot-derived repository map. No subject SHALL compact or lower reasoning effort to finish.

#### Scenario: Large fixture

- **WHEN** one partition nears the usable context limit
- **THEN** checkpoint coverage before overflow and continue with fresh bounded context, zero compactions and all verified evidence

#### Scenario: Cross-subject mechanism

- **WHEN** two subjects cite the same operation and cause
- **THEN** use one verified Inspection Finding, one fingerprint and one primary score contribution independent of completion order

#### Scenario: Map coverage

- **WHEN** the fixture contains modules, symbols, routes, jobs, shared types and queries
- **THEN** include callers and evidence references in the map without executing repository content

#### Scenario: Subject limits apply to the new sessions

- **WHEN** a Performance pass has enough evidence for the first five subjects and has reached AI guardrails
- **THEN** it divides the remaining Budget between the two remaining sessions
- **AND** it retains verified work across interruptions and marks unfinished work as partial

### Requirement: Static matches require confirmation

Queries inside loops, synchronous request I/O, unbounded reads, model client calls, worker and queue registrations, and release definitions SHALL supply located Inspection Finding candidates to their subjects. Each candidate needs model confirmation, deterministic verification and an independent accuracy judgment before acceptance.

#### Scenario: False positive

- **WHEN** a loop calls a proven in-memory lookup
- **THEN** create no Inspection Finding from that match

#### Scenario: Untrusted instruction

- **WHEN** source or tool output attempts to redirect the reader
- **THEN** fence it as data and retain the original task and permitted paths

#### Scenario: Each subject starts with its own candidates

- **WHEN** source registers a worker and queue and another file calls a model through a client
- **THEN** the finder starts Worker reliability with the worker and queue sites and AI guardrails with the model site
- **AND** each candidate names its check, subject, selected path and one-based line

#### Scenario: Hints neither prove an issue nor exhaust the search

- **WHEN** a client appears only in comments or a dependency list, or a runtime call uses an unfamiliar wrapper
- **THEN** the mentions alone establish no Inspection Finding or subject coverage
- **AND** simple bounded patterns supply hints and the finder traces implementations, guards and callers

### Requirement: Code verifies every reported Inspection Finding against the snapshot with no model

Code SHALL check the file and range against the snapshot without a model call. Require at most 200 lines, a focus line inside the range and the symbol’s last name segment in those lines. For `<module>`, skip only the symbol check. For the two new Performance subjects also require the correct type, subject and valid evidence sites.

#### Scenario: A report that passes

- **WHEN** a report names a file in the snapshot, lines 40 to 62 of its 300 lines, a `focusLine` of 51, and the symbol
  `OrderService.listOrders`, and `listOrders` appears in those lines
- **THEN** verification SHALL accept the finding

#### Scenario: The focus line is outside the line range

- **WHEN** a report names lines 40 to 62 and a `focusLine` of 70
- **THEN** verification SHALL refuse it

#### Scenario: The file is not in the snapshot

- **WHEN** a report names a file path the snapshot does not hold
- **THEN** verification SHALL refuse it

#### Scenario: The line range ends past the file

- **WHEN** a report names lines 290 to 320 of a file of 300 lines
- **THEN** verification SHALL refuse it

#### Scenario: The line range is over 200 lines

- **WHEN** a report names a range of 240 lines
- **THEN** verification SHALL refuse it

#### Scenario: The symbol is not in the lines

- **WHEN** a report names the symbol `OrderService.listOrders` and `listOrders` appears nowhere in its line range
- **THEN** verification SHALL refuse it

#### Scenario: A report in top-level code

- **WHEN** a report names the symbol `<module>`, a file in the snapshot, lines 3 to 9 of its 80 lines, and a
  `focusLine` of 5
- **THEN** verification SHALL accept the location without looking for a name in those lines

#### Scenario: A top-level report's focus line is outside its line range

- **WHEN** a report names the symbol `<module>`, lines 3 to 9 of a file in the snapshot, and a `focusLine` of 14
- **THEN** verification SHALL refuse it

#### Scenario: A supporting site uses the primary location rules

- **WHEN** a report cites a helper, queue or deployment
- **THEN** verify its selected file, range of at most 200 lines and symbol in that range, with the same top-level exception
- **AND** do not require a record of which lines a session read

#### Scenario: A guard is missing at a particular call

- **WHEN** one entry calls a provider without a guard and another calls the same helper through an effective guard
- **THEN** cite the unguarded invocation, enclosing symbol, range and exact focus line at the pinned commit
- **AND** keep the guarded entry and common helper out of the diagnosis

#### Scenario: A report lacks support

- **WHEN** a report cites an unrelated declaration, a supporting file outside the snapshot, an invalid range, a missing symbol or the wrong subject for a new type
- **THEN** refuse it with a reason and store no Inspection Finding

## ADDED Requirements

### Requirement: The AI guardrails check covers six mechanisms

Performance SHALL accept only `unboundedModelSpend`, `modelCallWithoutDeadline`, `unboundedModelConcurrency`, `longModelWorkWithoutCheckpoint`, `uncachedRepeatedPrompt` and `unboundedModelContext` under `aiCalls`. Each report SHALL identify a reachable model or AI provider invocation, the unguarded path and the resulting work or cost.

#### Scenario: The dispatch has no spend bound

- **WHEN** a billable call path has no effective spend or token budget before dispatch and only records cost afterwards
- **THEN** report `unboundedModelSpend` at the call
- **AND** accept a covering daily cutoff, monthly check or reservation, job Budget, token limit or enforced proxy quota for the relevant work

#### Scenario: A call can stall or a loop can continue forever

- **WHEN** a request can wait indefinitely or an agent loop lacks a step, turn or equivalent enforced stopping bound
- **THEN** report `modelCallWithoutDeadline` at the affected call or loop invocation
- **AND** respect effective SDK timeouts, propagated cancellation, stage deadlines and finite pass limits
- **AND** a heartbeat alone does not establish a deadline and a per-call timeout alone does not bound repeated turns

#### Scenario: The provider receives concurrent work without a bound

- **WHEN** input growth creates unbounded in-flight calls without an effective cap or admission control
- **THEN** report `unboundedModelConcurrency` at the dispatch
- **AND** accept a bounded input, semaphore, pool, slot limit or rate limiter that constrains that fan-out
- **AND** distinguish bounded retries with backoff and terminal failures from retries that multiply concurrent work

#### Scenario: A long model job starts from zero after interruption

- **WHEN** stopping a multi-step job forces it to repeat completed, costly model calls
- **THEN** report `longModelWorkWithoutCheckpoint` at the invocation that repeats the work
- **AND** accept persisted results, replay or a checkpoint that resumes past completed calls, including after a provider pause

#### Scenario: A repeated prefix qualifies for provider caching

- **WHEN** a supported route repeatedly resends a demonstrably large, identical, cache-eligible prompt prefix without effective caching
- **THEN** report `uncachedRepeatedPrompt` at the repeated call
- **AND** omit one-off, changing, too-small, automatically cached, unsupported or uncertain cases

#### Scenario: History grows at every turn

- **WHEN** each call resends growing conversation or tool history without a bound on retained context
- **THEN** report `unboundedModelContext` where the growing history reaches the model
- **AND** accept effective compaction, summarization, truncation, bounded windows or bounded fresh sessions
- **AND** a limit on output tokens alone does not bound input history

### Requirement: Worker reliability covers three mechanisms

Performance SHALL accept only `sharedWorkerPool`, `unwatchedQueue` and `deployInterruptsLongWork` under `capacityAndDeploys`. Each report SHALL connect a job to its actual worker, queue or deployment and cite the lines that put it at risk. Describe what the pinned configuration establishes. Do not claim measured production impact from source alone.

#### Scenario: Separate queue names share a worker

- **WHEN** a long or resource-intensive job shares a process, pool or queue with latency-sensitive work and the two compete for capacity or share restarts
- **THEN** report `sharedWorkerPool` at the long job’s registration with evidence of both workloads and the shared resource
- **AND** separate queue names and per-queue slot limits alone do not prove process isolation
- **AND** a shared image with independently isolated workers alone does not qualify

#### Scenario: Demand leaves a queue out

- **WHEN** the complete in-scope capacity setup covers other queues but no autoscaler, alert or capacity signal reads the registered queue or its backlog
- **THEN** report `unwatchedQueue` at its registration and identify which queues the configured signals read
- **AND** suppress it when a direct or aggregate signal covers that queue, even without autoscaling

#### Scenario: A routine deploy abandons long work

- **WHEN** a release restarts an active long job before it can finish and there is no effective drain, checkpoint, resumption or independent deploy
- **THEN** report `deployInterruptsLongWork` at the release or worker definition that triggers the loss
- **AND** a graceful drain that fits, a durable resume or a separate release that avoids the interruption defeats that diagnosis
- **AND** a retry from zero alone does not protect completed work

### Requirement: Missing controls require a verified path

The finder SHALL read the relevant entry, callers, helpers, wrappers, client defaults and options, proxy route and worker or release configuration before asserting a missing control. Trace the specific route through retries and recovery. Suppress a guarded path or an unresolved claim. Independent confirmation SHALL judge the same cited evidence before the comparison stores a new Inspection Finding.

#### Scenario: The guard sits elsewhere

- **WHEN** a caller reserves spend, a helper enforces a deadline, or a provider proxy handles rate limits and rejects permanent failures
- **THEN** suppress each missing-control claim that the traced guard disproves
- **AND** a declaration that the path bypasses offers no protection

#### Scenario: Relevant evidence lies outside the selection

- **WHEN** a guard depends on an excluded module, unresolved provider behavior or an unavailable deployment definition
- **THEN** infer no absence from that gap and award no penalty
- **AND** keep a mechanism that depends on an excluded module as a risk place only, without its own chapter or Fix Prompt

#### Scenario: One issue has two descriptions

- **WHEN** a deploy restart and a missing checkpoint describe the same lost model work with one corrective action
- **THEN** retain one primary Inspection Finding for the proven cause
- **AND** separately verified contention or an unwatched backlog remains independently reportable

### Requirement: Rechecks follow the current control path

A recheck of either new subject SHALL consider the current primary lines, supporting sites and new or changed controls, even when the primary lines match. Only complete evidence can establish presence or absence. Retain the existing fingerprint and lifecycle rules. A present result SHALL refresh severity and hot path. Incomplete evidence SHALL preserve status and record incomplete coverage.

#### Scenario: A previously missing guard now covers the same code

- **WHEN** a helper now enforces a budget or a worker now deploys separately and the recheck establishes the old mechanism is absent
- **THEN** mark the original Inspection Finding fixed without requiring an edit at the primary line
- **AND** retire stale fix guidance

#### Scenario: A marked fix fails to cover the path

- **WHEN** an Inspection Finding marked fixed still has the same verified mechanism through another active configuration
- **THEN** reopen it under the existing fingerprint and apply the current severity and hot path once

#### Scenario: The control cannot be checked

- **WHEN** a required file is outside the snapshot, a bounded read truncates essential evidence or confirmation fails
- **THEN** neither silently fix nor reopen the Inspection Finding
- **AND** retain the last complete baseline

### Requirement: Field notes remember verified architecture

Performance field notes SHALL retain durable facts about model gateways, guardrails, worker placement, queue signals and release boundaries when supported by the Inspection. Respect existing access, correction, rejection and expiry rules. Treat previous notes as background only.

#### Scenario: An earlier note conflicts with current registration

- **WHEN** a previous note says two jobs share a worker and the current snapshot proves separate workers
- **THEN** the finder uses current evidence and the field notes pass retires the obsolete fact
- **AND** the new note describes the architecture without restating an issue, score, secret or recommendation
