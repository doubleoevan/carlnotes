# Spec Delta

## MODIFIED Requirements

### Requirement: Finding types are a closed list for each inspection kind

Each inspection kind SHALL accept only its own closed list. Performance SHALL accept `nPlusOneQuery`, `unboundedQuery`, `synchronousIoOnHotPath`, `unboundedFanOut`, `deepWatchOnGrowingData`, `sequentialPageRequests` and the six AI guardrails and three Worker reliability types below. Quality keeps a type per numbered check with checks 17–23 sharing one module type. Tech Stack keeps `adoptPackageFeature` and `replacePackage`. Refuse all cross-kind reports.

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

#### Scenario: An existing repository has no components

- **WHEN** the selected snapshot holds no Vue or Svelte component
- **THEN** no model request changes, including its type list, schema and prompt text

#### Scenario: A watcher visits every nested item repeatedly

- **WHEN** a deep Vue watcher sends or saves the entire growing list after each edit
- **THEN** the Performance finding type is `deepWatchOnGrowingData`
- **AND** a deep flag without evidence of growth and repeated work does not qualify

#### Scenario: Two reads delay one page

- **WHEN** a loader or async setup delays rendering by awaiting independent read requests in series and both
  can safely start together
- **THEN** the Performance finding type is `sequentialPageRequests`
- **AND** an asynchronous wait alone never qualifies as `synchronousIoOnHotPath`

## ADDED Requirements

### Requirement: Component findings show the operation and its cost

A Performance finding SHALL verify the operation, caller, input growth or avoidable wait, and missing or
ineffective control in pinned source. Each verified mechanism SHALL count once, preserve related subjects,
keep its Fix Prompt and use the existing subject whose cost it explains.

#### Scenario: One request per row

- **WHEN** a template requests data for each row through a helper and one batch could serve the list
- **THEN** report `nPlusOneQuery` with the repeating expression and the request site
- **AND** a second subject that proves the same issue adds related evidence only

#### Scenario: Rendering the full collection

- **WHEN** the code reads and renders a growing list without a page size, upstream bound or visible window
- **THEN** report `unboundedQuery` for the growing list read and cite the rendering loop
- **AND** do not infer unlimited work from markup alone or from a bounded list of fixed options

#### Scenario: Work that has a reason to run in order

- **WHEN** one request supplies an ID, permission, token, condition or side effect required by another,
  or both promises have already started
- **THEN** no sequential page request finding is recorded

#### Scenario: A new type on an older client

- **WHEN** a report includes a new component finding type
- **THEN** the supported client can still read the report, issue, original evidence link and available Fix Prompt
- **AND** older findings keep their existing types, subjects and identities

### Requirement: Component verification uses the pinned component lines

Verification SHALL check each proposed range, focus line, symbol and supporting site against the visible
original component. Every excerpt, report link and Fix Prompt SHALL identify the pinned path and original
lines. A callback without a stable source name SHALL use its registration range and a real enclosing symbol
or the existing module identity.

#### Scenario: The second block contains the relevant method

- **WHEN** two scopes contain a method named `load` and the proposed site lies in the second one
- **THEN** use its actual container and range and reject evidence that only matches the other body
- **AND** a block-relative line number that lands in markup cannot pass verification

#### Scenario: An excerpt or correction

- **WHEN** a visible selection omits the first script or the submitted end exceeds the file by trailing lines
- **THEN** preserve original line numbers and visibility, apply the existing text-matching correction rule
  only at the true file end, and record any correction
- **AND** never reveal lines withheld from the subject

#### Scenario: A negative judgment

- **WHEN** guidance, verification or a recheck would remove a verified component finding
- **THEN** require the kind's finding model and a concrete contradiction at a matching pinned file and line
- **AND** keep the finding and record the doubt on an unsupported judgment or wrong model
- **AND** save the stage, location and short reason for any rejection, correction or removal

#### Scenario: An independent step cannot finish

- **WHEN** a component Inspection encounters an unrecoverable coverage gap after retries and recovery
- **THEN** finish independent work and publish verified findings, Fix Prompts, the report card, episode, film
  and one report email under the existing delivery policy
- **AND** give the gap its reason, grade only finished areas and show no numeric score if none finished
