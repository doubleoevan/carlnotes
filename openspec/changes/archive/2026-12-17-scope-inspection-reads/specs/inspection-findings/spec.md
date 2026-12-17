# Spec Delta

## MODIFIED Requirements

### Requirement: A Performance inspection's findings are found on the performance kind's aliases

Platform calls SHALL use the aliases for the kind, role and effective model. Preserve Fable’s Performance full-read and verification routes when selected. Resolve an Opus default or explicit selection through the standard routes. Each call bills the platform inspection key at the serving alias’s price. Deployment configuration chooses the model behind each alias.

#### Scenario: The pass calls the full read alias

- **WHEN** a full Performance inspection using Fable reaches its `finding` stage
- **THEN** every model call of the finding pass SHALL name `health-inspection-performance-full` at the LiteLLM proxy
- **AND** the proxy SHALL bill the call to the platform inspection key at the alias's configured prices

#### Scenario: The architecture read and the recheck call the kind's alias

- **WHEN** a Performance inspection using Fable makes its architecture read and a recheck call
- **THEN** each SHALL reach its model through `inspectModel` with the kind `performance` and the role `inspection`
- **AND** each SHALL name `health-inspection-performance`

#### Scenario: The config chooses the model

- **GIVEN** `litellm-config.yaml` maps `health-inspection-performance-full` to a model other than Claude Fable 5.2
- **WHEN** a Performance inspection's Fable finding pass sends a turn
- **THEN** the turn still names `health-inspection-performance-full`, and the proxy sends it to the configured model

#### Scenario: Opus is selected or becomes the default

- **WHEN** a Performance or Quality full read runs on Opus
- **THEN** its finding pass uses `health-inspection-standard-full` and its verification uses `health-inspection-standard`
- **AND** choosing Fable still routes through the kind’s original aliases

#### Scenario: The selected model serves each applicable role

- **WHEN** Performance or Quality runs incrementally or Tech Stack ranks package changes in either mode
- **THEN** use the selected model for the applicable reader and package roles
- **AND** retain the existing finding-title route for every model, including `health-inspection-finding-titles` for both Anthropic choices

### Requirement: The finding pass reads the repository across many turns with its read tools

Each session SHALL list folders, search literal text and read line ranges only within its assigned paths. Bound incremental traversal and each tool result. Filter maps, hints, evidence, prior context, citations and related sites to the same scope. Allow as many turns as the Budget and time permit and report each verified issue as it is found.

#### Scenario: A repository larger than one context is read whole

- **GIVEN** a snapshot of 14,800,000 bytes, more than one model context holds
- **WHEN** the finding pass runs with a Budget it does not reach
- **THEN** it SHALL be able to read any assigned file of the snapshot in some turn
- **AND** no rule SHALL end the pass for the bytes it has read

#### Scenario: A loop in one module that calls a query in another

- **GIVEN** a snapshot whose `apps/api` loops over rows and calls, for each row, a query in `packages/db`
- **WHEN** the finding pass reads the loop and then searches for and reads the query
- **THEN** it MAY report the mechanism as one Inspection Finding

#### Scenario: A request crosses the boundary

- **WHEN** a session lists a parent, searches for an excluded symbol or asks a tool for an unrelated file by path
- **THEN** the result discloses no out-of-scope contents, the request earns no read credit and an out-of-scope report is rejected

### Requirement: A Performance inspection's finding pass stops at its Budget and keeps what it verified

The Performance finding pass SHALL have no step limit. Bound new passes by the approved quote, kind limit and funded reservation after protecting finishing work. Legacy runs keep their original limits. Do not authorize a call that can exceed the remaining pass Budget. At the limit stop locally, retain verified findings and continue reporting. Record unfinished subjects and preserve the last complete baseline.

#### Scenario: A long pass has no step limit

- **GIVEN** a finding pass with a Budget of 50,000 cents that has made 500 turns and spent 9,000 cents
- **WHEN** the model asks for another tool call
- **THEN** the pass SHALL make it

#### Scenario: The pass reaches its Budget

- **GIVEN** a fully funded Inspection quoted at 40,000 cents that reserved 53,000 cents
- **WHEN** the pass's model calls have cost 50,000 cents at step 1,410
- **THEN** it SHALL stop without another paid call
- **AND** the findings it had reported and verified SHALL be kept

#### Scenario: A smaller reservation lowers the pass's Budget

- **GIVEN** a new Inspection quoted at 10,000 cents that reserved 12,000 cents
- **WHEN** the pass's model calls have cost 9,000 cents
- **THEN** it SHALL stop without another paid call
- **AND** 3,000 cents SHALL stay for the architecture read, the rechecks, the podcast episode, and the topic video

#### Scenario: A limit is not a failure

- **WHEN** a finding pass stops at its Budget
- **THEN** the Inspection SHALL NOT fail for that reason
- **AND** the architecture read SHALL still be made

### Requirement: Subject sessions preserve verified evidence

A full Performance read SHALL assess Database queries, Hot-path I/O, Memory and allocation, Frontend rendering and bundle, Concurrency and jobs, AI guardrails and Worker reliability. Give each applicable subject a separate bounded session with the same cacheable instructions and its own projection of the Repository map. No subject SHALL compact or lower reasoning effort to finish.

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

### Requirement: Each cost cut retains the evaluation bar

The release SHALL record an instrumented baseline and each isolated change’s cost and score at the selected model and effort. Preserve all 39 planted issues and 97 graded labels at finding prompt version 19. Restore the whole eligible selection for any subject whose narrower read loses a finding and recheck only the affected suites before the final matrix.

#### Scenario: Paired fixture

- **WHEN** the full and incremental suites run
- **THEN** require all ten original issues, no clean or excluded flags, at most two unlabelled results and both planted incremental defects

#### Scenario: Cost comparison

- **WHEN** the paired small-change fixture uses matched rates and fresh caches
- **THEN** require incremental estimated model cost at most half of the comparable full read and report both values

#### Scenario: A cheaper read loses one issue

- **WHEN** a narrow read loses the planted deployment finding or attributes it to the wrong file
- **THEN** restore that subject’s broad eligible scope and require the correct finding and all existing checks before release
- **AND** never compensate with a different finding or a second paid pass on customer work

### Requirement: A subject session ends only once its scope is read or its share is spent

A Performance, Quality or Security session SHALL continue after a final message while an assigned file remains unread and no stopping condition applies. Count a file once the session successfully reads a source line. Report only scoped unread counts and paths, ordered by subject candidates, caller count and path. Keep the existing time, Stop, Budget, no-progress and recovery limits.

#### Scenario: The model ends a subject after reading 13 of 2,400 files

- **GIVEN** a Security subject with 2,400 files in scope and most of its share left
- **WHEN** the model sends a final message after reading 13 files
- **THEN** the subject SHALL NOT end
- **AND** the next turn SHALL tell the model 2,387 files are unread and name the next files to read

#### Scenario: The model reads its whole scope

- **WHEN** a subject has read every file in its scope and the model sends a final message
- **THEN** the subject SHALL end as finished with that message's risk places

#### Scenario: Risk places from an early final message are kept

- **WHEN** the model names risk places in a final message that does not end the subject
- **THEN** those risk places SHALL be kept with the subject's final risk places

#### Scenario: A session that reads every subject at once

- **WHEN** a combined incremental session or a single-session pass sends a final message with assigned files unread
- **THEN** the session SHALL NOT end and SHALL be told which files are unread

#### Scenario: A narrow subject completes in a large repository

- **WHEN** the model finishes after reading all four assigned paths in a 2,400-file selection
- **THEN** accept its final message and send no reminder for the other 2,396 paths

#### Scenario: Different incremental scopes

- **WHEN** two subjects would share a small session but differ in permitted evidence or require separate pair review
- **THEN** run separate sessions without exposing the union of their files

### Requirement: The pass's Budget is shared among the subjects still to run

A subject SHALL share the remaining Budget equally with applicable subjects still to run. Carry savings forward. At its share, record unfinished work and allow one final no-tool step only if the pass can fund it. Combined sessions covering all applicable subjects share the whole remaining Budget. Do not reserve shares for empty scopes.

#### Scenario: The first subject cannot spend the others' share

- **GIVEN** a Security pass with a Budget of 6,000 cents, six applicable subjects and room for a final step
- **WHEN** the first subject has spent 1,000 cents with files still unread
- **THEN** it SHALL get one last step, be recorded as unfinished, and the second subject SHALL start

#### Scenario: Money a subject leaves goes to the subjects after it

- **GIVEN** a pass with six applicable subjects and a Budget of 6,000 cents whose first subject read its whole scope for 400 cents
- **WHEN** the second subject starts
- **THEN** its share SHALL be 1,120 cents, 5,600 cents divided among the five subjects left

#### Scenario: A pass with an unfinished subject is not finished

- **WHEN** a subject is recorded as unfinished and the pass ends
- **THEN** the Inspection SHALL record that its pass stopped at its Budget and show as a Partial read

#### Scenario: A final message that crosses the share

- **GIVEN** a subject with files in its scope unread
- **WHEN** the turn of the model's final message brings the subject to its share
- **THEN** the subject SHALL end without another turn and be recorded as unfinished

#### Scenario: The final reply would breach the pass ceiling

- **WHEN** the remaining Budget cannot cover a last no-tool turn
- **THEN** finish locally and list the remaining applicable subjects as unread without spending into the report reserve

### Requirement: A finding pass ends at its time limit

A finding pass SHALL have a time limit of two of its stage's attempts, counted from its first run and kept across
retries, so the last attempt's time is left for the architecture read and for an attempt that failed. A session that
reaches the limit SHALL get one last step with no tool calls if still authorized and funded, the pass SHALL end after it, and every subject not yet
read SHALL be recorded as unfinished.

#### Scenario: A large repository's pass runs out of time before its Budget

- **GIVEN** a Security pass whose third subject is reading when the time limit passes
- **WHEN** that subject's last step ends
- **THEN** the pass SHALL end without starting the fourth subject
- **AND** the third through sixth subjects SHALL be recorded as unfinished and the Inspection shown as a Partial read

## ADDED Requirements

### Requirement: Deterministic checks choose review evidence safely

Secrets in code, Cleanup, Structure and Duplication SHALL each begin with a free offline check. Read leads first. Keep all eligible Quality paths and narrow other subjects only with evidence covering every owned finding type. Require model confirmation, deterministic verification and independent accuracy review. No check may execute repository code, start a repository tool, contact a service or trust instructions in data.

#### Scenario: Each check produces a candidate

- **WHEN** the four checks produce a masked location, unused export, cycle and clone pair respectively
- **THEN** each reaches its own subject with the relevant context before ordinary review
- **AND** a rejected lead creates no issue

#### Scenario: Empty or broken check

- **WHEN** a check returns no hits, times out, overflows, fails or returns invalid paths
- **THEN** read that subject’s ordinary eligible scope and continue other subjects independently
- **AND** record actual failures and gaps without equating an empty result with an empty scope

### Requirement: A stopped pass receives normal report work

On Stop the Inspection SHALL use committed evidence to complete architecture, verification, short titles, fix guidance, rechecks and comparison within the protected allowance. Count new, still open, fixed and reopened findings. Preserve unjudged statuses, dismissals and concurrent edits. Keep every accepted issue if later work is unavailable and report the gap.

#### Scenario: Status changes on Stop

- **WHEN** Stop retains a new issue, a confirmed open issue, a verified fix and an issue marked fixed that is still present
- **THEN** publish the retained findings with titles and guidance, store one in each of the four counts and include the architecture read
- **AND** the same counts reach the report, episode and email

#### Scenario: No issue proves a fix by omission

- **WHEN** a prior open finding falls outside the stopped pass and its recheck cannot finish
- **THEN** keep it open, count it as still open on completed comparison and record the gap

#### Scenario: A title call fails and the checkpoint disappears

- **WHEN** a paid turn committed a verified issue and a later title call fails after retries with storage unavailable
- **THEN** publish the issue once from durable evidence with a concise fallback title and continue independent report work
