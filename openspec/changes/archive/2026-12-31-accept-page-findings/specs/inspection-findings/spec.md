## MODIFIED Requirements

### Requirement: Finding types are a closed list for each inspection kind

Each inspection kind SHALL accept only its own closed list. Performance SHALL accept `nPlusOneQuery`, `unboundedQuery`,
`synchronousIoOnHotPath`, `unboundedFanOut`, `deepWatchOnGrowingData`, `sequentialPageRequests` and the six AI
guardrails and three Worker reliability types below. Quality keeps a type per numbered check with checks 17–23 sharing
one module type. Tech Stack keeps `adoptPackageFeature` and `replacePackage`. Refuse all cross-kind reports. Performance
SHALL accept its whole list in every project, because the file reader can name each of these types in every project.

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
- **AND** the finder prefers the specific type over `unboundedFanOut` and repeated reports use the existing fingerprint
  and comparison without an identity mapping
- **AND** retain `unboundedFanOut` for independent non-model work

#### Scenario: An existing repository has no components

- **WHEN** the selected snapshot holds no Vue or Svelte component
- **THEN** no model request changes, including its type list, schema and prompt text, unless it holds a lead of type
  `sequentialPageRequests` or `deepWatchOnGrowingData`
- **AND** a request with such a lead adds the rule for both types in front of the same instructions
- **AND** the rule is part of the id of each such lead, and the id of every other lead stays the same

#### Scenario: A React page has a real page problem

- **WHEN** a React page awaits two independent requests in order, or an effect sends a whole growing list after each
  edit
- **THEN** the report of that problem SHALL pass the same checks as in a project with components
- **AND** it SHALL be stored as `sequentialPageRequests` or `deepWatchOnGrowingData`

#### Scenario: A React page only looks like a page problem

- **WHEN** the second request needs data or a permission from the first, both requests have already started, or an
  effect saves a small settings object
- **THEN** the lead SHALL be rejected with cited lines

#### Scenario: A page lead was judged without its rule

- **WHEN** a saved pass of a project without components holds a page lead that was judged without the rule
- **THEN** the lead SHALL be judged from the beginning with the rule, whether it was rejected or its session was open
- **AND** no other lead that has a verdict SHALL be asked again, also in the same file
- **AND** no finding SHALL be stored twice

#### Scenario: A watcher visits every nested item repeatedly

- **WHEN** a deep Vue watcher sends or saves the entire growing list after each edit
- **THEN** the Performance finding type is `deepWatchOnGrowingData`
- **AND** a deep flag without evidence of growth and repeated work does not qualify

#### Scenario: Two reads delay one page

- **WHEN** a loader or async setup delays rendering by awaiting independent read requests in series and both
  can safely start together
- **THEN** the Performance finding type is `sequentialPageRequests`
- **AND** an asynchronous wait alone never qualifies as `synchronousIoOnHotPath`
