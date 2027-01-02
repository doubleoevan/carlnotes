# inspection-findings Specification

## Purpose
Define what an Inspection Finding names, how the finding pass and the architecture read are made, how code verifies and
identifies a finding, how its status changes across Inspections and by a member's action, and how web, mobile, and MCP
read it.

## Requirements

### Requirement: An Inspection Finding names a file, a symbol, and one mechanism

An Inspection Finding SHALL hold a `filePath`, a `symbolName`, a `findingType`, a `startLine` and an `endLine` at the
Inspection's commit SHA, a `focusLine`, a one-sentence `mechanism`, a `fix` of a few sentences, and an `impact` of
`high`, `medium`, or `low`. The `symbolName` SHALL be the enclosing function or method as written, or `<module>` for
top-level code. A report that lacks any of these fields SHALL be refused.

#### Scenario: A finding inside a method

- **WHEN** the finding pass reports a query inside a loop in the method `listOrders` of the class `OrderService`
- **THEN** the Inspection Finding's `symbolName` SHALL be `OrderService.listOrders`
- **AND** it SHALL hold the file path, the line range at the Inspection's commit SHA, the focus line, one sentence of
  mechanism, the fix, and an impact

#### Scenario: A finding in top-level code

- **WHEN** the finding pass reports a blocking file read that no function encloses
- **THEN** the Inspection Finding's `symbolName` SHALL be `<module>`

#### Scenario: A report names no symbol

- **WHEN** a report holds a file path and a mechanism and no symbol name
- **THEN** the report SHALL be refused
- **AND** no Inspection Finding SHALL be stored for it

### Requirement: An Inspection Finding's report judges how much work its fix takes

Each report SHALL hold a `fixEffort`: `small` if the fix changes a few lines in one place, `medium` if it changes one
function or file and keeps behavior a test should check, and `large` if it changes several files or code that other
callers share, or must keep an order, a lock, or what happens when one item of many fails. A report without it SHALL
be refused. A later report SHALL rewrite it with the fix. Only a Fix Prompt's model lines SHALL read it.

#### Scenario: A report's fix effort is stored

- **WHEN** a report of a query in a loop holds the `fixEffort` `small`
- **THEN** the Inspection Finding SHALL be stored with `small`

#### Scenario: A report with no fix effort is refused

- **WHEN** a report holds every other field and no `fixEffort`
- **THEN** the report SHALL be refused
- **AND** no Inspection Finding SHALL be stored for it

#### Scenario: A later report rewrites the fix effort

- **GIVEN** an Inspection Finding stored with the `fixEffort` `small`
- **WHEN** a later Inspection reports it with a fix that changes three files and the `fixEffort` `large`
- **THEN** the Inspection Finding SHALL hold that fix and `large`

### Requirement: An Inspection Finding names its focus line and may hold a fix sketch

An Inspection Finding's `focusLine` SHALL be the line inside its line range where the mechanism is. A finding MAY hold
a `fixSketch`: at most 15 lines of replacement code that the model writes. A report whose `fixSketch` holds over 15
lines SHALL be refused, and the model MAY correct it. Only the Inspection's topic video, labelled "Sketch", and the
finding's Fix Prompt, quoted last, SHALL show a `fixSketch`. No findings read and no email SHALL show it.

#### Scenario: The focus line of a query in a loop

- **WHEN** the finding pass reports a query inside a loop at lines 40 to 62 and the query is on line 51
- **THEN** the Inspection Finding's `focusLine` SHALL be 51

#### Scenario: A finding with a fix sketch

- **WHEN** a report holds a `fixSketch` of 9 lines of replacement code
- **THEN** the Inspection Finding SHALL be stored with that `fixSketch`

#### Scenario: A finding with no fix sketch

- **WHEN** a report holds every other field and no `fixSketch`
- **THEN** the report SHALL NOT be refused for that reason
- **AND** the Inspection Finding SHALL hold no `fixSketch`

#### Scenario: A fix sketch over 15 lines

- **WHEN** a report holds a `fixSketch` of 22 lines
- **THEN** the report SHALL be refused and the refusal SHALL be returned to the model
- **AND** the same report sent again with a `fixSketch` of 12 lines SHALL NOT be refused for its sketch

#### Scenario: The findings list shows no fix sketch

- **WHEN** a finding that holds a `fixSketch` is read on the web, in the mobile app, or through
  `read_inspection_findings`
- **THEN** the read SHALL return the finding without its `fixSketch`
- **AND** it SHALL return the finding's `focusLine` with its other fields

### Requirement: A report with a mechanism or a fix over its length limit is refused

An Inspection Finding's `mechanism` SHALL hold at most 300 characters and its `fix` at most 1,000. A report with either
field over its limit SHALL be refused, and the model MAY correct it. A status note SHALL hold at most 200 characters.

#### Scenario: A mechanism over 300 characters

- **WHEN** a report holds a `mechanism` of 340 characters
- **THEN** the report SHALL be refused and the refusal SHALL be returned to the model
- **AND** the same report sent again with a `mechanism` of 180 characters SHALL NOT be refused for its length

#### Scenario: A fix over 1,000 characters

- **WHEN** a report holds a `fix` of 1,400 characters
- **THEN** the report SHALL be refused
- **AND** no Inspection Finding SHALL be stored for it unless the model corrects it

#### Scenario: A reopened finding's note

- **WHEN** the comparison writes the note of a finding it sets to `reopened`
- **THEN** the note SHALL hold at most 200 characters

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
- **THEN** its finding pass uses `health-inspection-standard-full` and its architecture read uses `health-inspection-standard`
- **AND** Fable 5.2 still handles platform guidance and rechecks
- **AND** choosing Fable still routes through the kind’s original aliases

#### Scenario: The selected model serves each applicable role

- **WHEN** Performance or Quality runs incrementally or Tech Stack ranks package changes in either mode
- **THEN** use the selected model for the applicable reader and package roles
- **AND** retain the existing finding-title route for existing models, including `health-inspection-finding-titles` for both Anthropic choices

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

### Requirement: Each inspection alias sets its four prices in the config

Each `health-inspection-*` alias SHALL set four per-token prices in `litellm-config.yaml`: `input_cost_per_token`,
`cache_read_input_token_cost`, `cache_creation_input_token_cost`, and `output_cost_per_token`. The config SHALL be
their one copy, and no price SHALL be a constant in code. `inspectModelCost(usage, prices)` and
`aliasModelCost(usage, prices)` in `packages/models/budget.ts` SHALL price a call at those prices, so the app prices
each call as the proxy bills it.

#### Scenario: A turn that reads cached input

- **WHEN** a turn of the finding pass reads 400,000 cached input tokens and 2,000 new input tokens
- **THEN** the app SHALL price the cached tokens at the cache read price and the new ones at the input price

#### Scenario: A turn that writes the cache

- **WHEN** a turn of the finding pass writes a file it read to the cache
- **THEN** the app SHALL price those tokens at the cache write price

### Requirement: The app reads an inspection alias's prices from the proxy

The app SHALL read an alias's four prices from the proxy's `/model/info` with the master key through
`readLiteLLMModelPrices` in `packages/models/litellmProxy.ts`. A read SHALL be kept 5 minutes, and a failed read SHALL
NOT be kept. An alias missing any of the four prices SHALL be refused by name before any call.

#### Scenario: An alias missing a price is refused before its call

- **GIVEN** `litellm-config.yaml` sets no `cache_read_input_token_cost` for `health-inspection-performance-full`
- **WHEN** a Performance inspection reads the alias's prices before its finding pass
- **THEN** the read SHALL fail with an error that names `health-inspection-performance-full`
- **AND** no call SHALL be sent to the alias

#### Scenario: A failed price read is not kept

- **GIVEN** the proxy's `/model/info` failed on the last read
- **WHEN** the next call reads the alias's prices
- **THEN** the app SHALL ask the proxy again

### Requirement: A model swap reaches the app's prices with no app deploy

A model swap SHALL change the alias's model and its four prices together in `litellm-config.yaml` and restart the
proxy. The app SHALL price the alias's calls at the new prices within 5 minutes of the restart, with no app deploy.

#### Scenario: A model swap reaches the app's prices with no deploy

- **GIVEN** `health-inspection-performance` points at a new model with new prices, and the proxy has restarted
- **WHEN** more than 5 minutes have passed after the app last read the prices
- **THEN** the app SHALL price the alias's next call at the new prices with no app deploy

### Requirement: The inspection aliases' client has its own request timeout

The Anthropic client that calls an inspection kind's aliases SHALL have its own request timeout, apart from the one
other aliases share.

#### Scenario: The client's request timeout

- **WHEN** the client of an inspection alias is built
- **THEN** its request timeout SHALL be the inspection aliases' own and not the one other aliases share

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

### Requirement: The finding pass caches its prompt and conversation

On cache-capable routes the system prompt and the context SHALL carry an explicit cache breakpoint, and the pass SHALL ask for automatic caching
of the conversation. Use five minutes for calls within that window and one hour only to bridge a measured gap that would lose reuse.

#### Scenario: Every turn after the first reads the cache

- **WHEN** a finding pass makes its second and later turns
- **THEN** each turn's usage SHALL show cache read tokens above zero

### Requirement: The finding pass adds an Inspection Finding only through a verified report

The finding pass SHALL read a repository's files from the Inspection's stored snapshot alone. An Inspection Finding
SHALL enter the Inspection's result only through `reportInspectionFinding` and only once verification accepts it. Text
that the model writes outside a report SHALL become no finding. The rules that bind the pass's tools, fence each tool
result, and restate the task after it are in `injection-defense`.

#### Scenario: The model describes a problem and never reports it

- **WHEN** the model writes about a slow query in its own text and makes no report for it
- **THEN** the Inspection SHALL hold no Inspection Finding for that query

#### Scenario: A finding in a repository module the module paths leave out

- **GIVEN** an Inspection Repository whose module paths hold two of a repository's three repository modules
- **WHEN** the model reports a finding in a file of the third
- **THEN** the report SHALL be refused, because the file is not in the snapshot

### Requirement: The finding pass's read tools look a path up in the snapshot's files held in memory

The finding pass SHALL hold the snapshot's files in memory as a map from path to text, and its read tools SHALL look
each path up in that map. The pass SHALL unpack no file to a temp folder. So no path that the model writes reaches a
disk, and nothing outside the snapshot can be named.

#### Scenario: A path that leaves the snapshot

- **WHEN** the model calls `readFile` with the path `../../proc/self/environ`
- **THEN** the tool SHALL return that the snapshot holds no such file
- **AND** no file on the worker's disk SHALL be read

#### Scenario: A file of the snapshot

- **WHEN** the model calls `readFile` with a path the snapshot holds
- **THEN** the tool SHALL return that file's text from the map
- **AND** the pass SHALL have written no file of the repository to a temp folder

### Requirement: A mechanism that depends on code outside the module paths is a risk place and no Inspection Finding

A mechanism that depends on code in a repository module the module paths leave out SHALL NOT be reported as an
Inspection Finding. The tool loop's final message SHALL have an optional `riskPlaces` field for it, and each risk place
SHALL go to the architecture read, with no chapter of its own and no Fix Prompt button. The podcast episode reads it
as background, by the rules in `inspection-podcast-episodes`.

#### Scenario: A loop in a picked module calls a query in a module left out

- **GIVEN** an Inspection Repository whose module paths hold two of a repository's three repository modules
- **WHEN** a loop in a picked module calls, for each row, a function of the third that the snapshot does not hold
- **THEN** no Inspection Finding SHALL be stored for that loop
- **AND** the loop's final message SHALL name it in `riskPlaces`, and the architecture read SHALL hold it as a risk
  place

#### Scenario: A risk place is not in the findings read

- **WHEN** the findings of a Topic whose architecture read holds a risk place are read
- **THEN** the read SHALL return no Inspection Finding for the risk place
- **AND** no Fix Prompt SHALL be offered for it

### Requirement: A Performance inspection's finding pass stops at its Budget and keeps what it verified

The Performance finding pass SHALL have no step limit. Bound new passes by twice the confirmed estimate and the funded reservation after protecting finishing work. Legacy runs keep their original limits. Do not authorize a call that can exceed the remaining pass Budget. At the limit stop locally, retain verified findings and continue reporting. Record unfinished subjects and preserve the last complete baseline.

#### Scenario: A long pass has no step limit

- **GIVEN** a finding pass with a Budget of 103,000 cents that has made 500 turns and spent 9,000 cents
- **WHEN** the model asks for another tool call
- **THEN** the pass SHALL make it

#### Scenario: The pass reaches its Budget

- **GIVEN** a fully funded Inspection quoted at 51,500 cents that reserved 106,000 cents
- **WHEN** the pass's model calls have cost 103,000 cents at step 1,410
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

#### Scenario: A worker resumes beyond $500
- **WHEN** a fully funded $515 read resumes after spending $600 on finding issues
- **THEN** carry forward that spend and let the pass finish inside its $1,030 allowance
- **AND** after reaching that allowance, run no more finding calls and keep the verified work

### Requirement: An Inspection records that its finding pass stopped at its Budget

An Inspection SHALL record whether its finding pass stopped at its Budget. A manual Inspection of the commit of an
Inspection that recorded it SHALL NOT be refused as unchanged, as `repository-inspections` rules, because it reads what
the stopped pass did not reach. The row's `finding_usage` SHALL also record the pass's turns, compactions, and input,
cache read, cache write, and output tokens, so the estimate's cents a megabyte can be checked against real reads.

#### Scenario: A pass that stopped at its Budget is recorded

- **WHEN** a finding pass stops at its Budget and its Inspection succeeds
- **THEN** the Inspection's row SHALL record that the pass stopped at its Budget

#### Scenario: A pass that ended on its own records no stop

- **WHEN** a finding pass ends at step 380 with 8,900 cents of its Budget spent
- **THEN** the Inspection's row SHALL record no stop at the Budget, and its `finding_usage` SHALL hold 380 turns, its
  compactions, and its tokens

### Requirement: A refused, failed, or truncated turn restarts its subject

A refused turn, a request that fails after its retries, a truncated turn whose retry is also truncated, and a final
message with no text while files in scope are unread SHALL NOT by itself end the subject while retries remain.

#### Scenario: Resume a subject after an interrupted response

- **WHEN** a subject still has retries after an incomplete turn
- **THEN** The subject SHALL start again in a
  fresh conversation that keeps its record of the files read and its verified findings, as a continuation that the
  no-progress rule counts.
- **AND** The inspection SHALL retain a partial result when any subject was left unfinished.
- **AND** A refusal
  alone SHALL NOT mark any issue fixed.

#### Scenario: The model refuses mid-pass

- **GIVEN** a subject has produced three verified findings
- **WHEN** the model refuses its next turn
- **THEN** keep the three findings and start the subject again in a fresh conversation with its record of files read

#### Scenario: A stored finding the pass had not reached

- **WHEN** a refused session leaves an existing issue unreported
- **THEN** recheck it and keep its status unless the recheck verifies a change

#### Scenario: A subject repeatedly returns a truncated response

- **WHEN** the retry of a truncated response also ends early
- **THEN** start the subject again in a fresh conversation with its record of files read and its share left

#### Scenario: The model ends a session with no text

- **GIVEN** a subject with files in its scope unread
- **WHEN** the model's final message holds no text
- **THEN** start the subject again in a fresh conversation instead of answering that message with the files left

### Requirement: A stopped worker resumes the finding pass at its stored step

The pass SHALL commit the active conversation, including compaction blocks, in the encrypted private cursor with its step charge before queuing the checkpoint with the exact messages, step number and Budget. Loss of the object SHALL NOT repeat a committed tool turn. Only the step number goes in heartbeat details. A worker retry SHALL restore compatible saved progress and reconcile newer receipts before continuing. A reaper with publishable evidence SHALL finalize it.
A worker told to stop SHALL send no new request of the pass and SHALL save the open ones within its shutdown grace. The
checkpoint SHALL hold the conversation of every file that is still open. A pass SHALL resume from a checkpoint of the
previous release.

#### Scenario: A deploy stops the worker mid-pass

- **GIVEN** a finding pass whose checkpoint object holds step 230 and a Budget with 4,200 cents spent
- **WHEN** a deploy stops the worker and the activity is tried again
- **THEN** the pass SHALL resume at step 230 from the stored messages
- **AND** the findings reported and verified before the stop SHALL be kept
- **AND** the Budget SHALL start at 4,200 cents spent

#### Scenario: The reaper starts the Inspection again

- **WHEN** a workflow has no usable work or spend yet and qualifies for its first restart
- **THEN** reuse the pinned commit and uncharged preparation steps without creating a second row

#### Scenario: The reaper finds an interrupted Inspection

- **WHEN** a lost workflow left usable reports at step 31 with 1900 cents spent
- **THEN** publish them once as partial with the recorded spend

#### Scenario: Heartbeat details hold the step number alone

- **WHEN** the finding pass finishes a step and sends its heartbeat
- **THEN** the heartbeat details SHALL hold the step number
- **AND** they SHALL hold no messages and no Budget

#### Scenario: An assistant message is stored as returned

- **WHEN** the finding pass writes a step whose assistant message holds a tool call
- **THEN** the checkpoint object SHALL hold that message exactly as the model returned it
- **AND** a resumed pass SHALL send it back unchanged

#### Scenario: A pass resumed after a compaction

- **GIVEN** a checkpoint object whose latest assistant message holds a compaction block
- **WHEN** the pass resumes from it
- **THEN** it SHALL send the compaction block back as returned, and the model SHALL accept the turn

#### Scenario: A resumed pass keeps the same limits

- **GIVEN** a finding pass with a Budget of 10,200 cents that resumed with 10,000 cents spent
- **WHEN** its calls after the resume cost 200 cents more
- **THEN** it SHALL stop as a pass that reached its Budget does

#### Scenario: A lagging upload

- **WHEN** a worker dies with step 30 saved but 31 and 32 already charged
- **THEN** recover accepted results through 32, count each step once and resume remaining work without redispatching
  either completed step

#### Scenario: A deploy stops the worker with several requests open

- **WHEN** a deploy stops the worker while eight file requests are open
- **THEN** send no new request, save each answer that arrives within the shutdown grace and schedule the pass again without spending an attempt
- **AND** each open file SHALL go on from its own saved conversation

#### Scenario: A pass that started before the deploy

- **GIVEN** a checkpoint of the previous release that stopped in the file read or in the middle of a judgment
- **WHEN** the new release resumes it
- **THEN** go on from the saved step within the original time limit and pay for no saved answer again

### Requirement: The checkpoint object is keyed by the Topic, the commit SHA, and the module paths

Scope each checkpoint to the Topic, kind, commit and normalized module selection with its file policy. A compatible
scheduled retry SHALL reuse prior progress in that Topic only. Skip completed work. Reject a changed selection or
unproven provenance.

#### Scenario: The next day's retry at the same commit

- **GIVEN** a scheduled Inspection that failed with its checkpoint object at step 44 and 2300 cents spent
- **WHEN** its Topic is scheduled again a day later and the Inspection pins the same commit SHA with the same module
  paths
- **THEN** the pass SHALL resume at step 44 with nothing spent, and the new row SHALL record the 2300 cents

#### Scenario: A retry at a newer commit

- **GIVEN** a scheduled Inspection that failed with its checkpoint object at step 44
- **WHEN** its Topic is scheduled again a day later and the Inspection pins another commit SHA
- **THEN** the pass SHALL start at its first step under a new checkpoint key

#### Scenario: Two owners inspect one repository at one commit

- **GIVEN** two owners' inspection Topics on one repository, the first with a checkpoint object at step 30 of commit
  `abc1234`
- **WHEN** the second Topic's Inspection pins `abc1234` with the same module paths
- **THEN** its pass SHALL start at its first step under its own Topic's key
- **AND** it SHALL read none of the first Topic's messages

#### Scenario: The activity is tried again after the pass ended

- **GIVEN** a finding pass that its checkpoint object marks complete
- **WHEN** the activity is tried again
- **THEN** the finder SHALL make no model call
- **AND** the verified reports SHALL include saved reports and newer committed results

### Requirement: A checkpoint is deleted with its Topic and 90 days after it was written

Deleting an inspection Topic SHALL delete its checkpoint objects. The sweep SHALL delete a checkpoint object 90 days
after it was written, by the object's own last modified time, as it deletes a snapshot.

#### Scenario: A Topic is deleted

- **GIVEN** an inspection Topic with a checkpoint object
- **WHEN** the Topic is deleted
- **THEN** the checkpoint object SHALL be deleted

#### Scenario: A checkpoint written 91 days ago

- **GIVEN** a checkpoint object that was last modified 91 days ago
- **WHEN** the sweep deletes old snapshots
- **THEN** it SHALL delete the checkpoint object too

### Requirement: The finder writes a checkpoint only if its caller passes a checkpoint store

The finder SHALL take its checkpoint store from its caller. The Inspection's activity SHALL pass one. The evaluation
scripts SHALL pass none, so an evaluation SHALL start each pass at its first step and SHALL write no checkpoint object.

#### Scenario: The finding evaluation starts a pass

- **WHEN** `bun run eval:inspection-findings` starts the finding pass on a fixture
- **THEN** the pass SHALL start at its first step
- **AND** it SHALL read and write no checkpoint object

#### Scenario: An Inspection's pass

- **WHEN** `findInspectionFindings` calls the finder
- **THEN** it SHALL pass the checkpoint store, and the pass SHALL offer each step for coalesced saving

### Requirement: The finding activity has 8 hours an attempt and 3 attempts

`findInspectionFindings` SHALL have 8 hours an attempt and 3 attempts. An attempt that a worker shutdown cuts SHALL be
scheduled again without counting against the 3, as the topic video's render is.

#### Scenario: A deploy cuts an attempt

- **WHEN** a worker shutdown cuts the activity's first attempt
- **THEN** the activity SHALL be scheduled again
- **AND** it SHALL still have 3 attempts

#### Scenario: An attempt that reaches 8 hours

- **WHEN** an attempt of the activity reaches 8 hours
- **THEN** that attempt SHALL end and count as one of the 3
- **AND** a remaining attempt SHALL resume from reconciled progress

#### Scenario: Attempts exhausted

- **WHEN** the third attempt fails with a verified result
- **THEN** finish the pass as partial and publish that result with the failure reason

### Requirement: The finding activity calls the inspection kind's finder and then the architecture read

The finding activity SHALL run the selected kind’s finder on the snapshot and context and pass verified results to the architecture read during finding. Performance uses the tool loop. Attempt architecture only where possible. A skipped or failed read leaves verified results available.

#### Scenario: A Performance inspection's finder

- **WHEN** a Performance inspection reaches its `finding` stage
- **THEN** the activity SHALL call Performance's finder, which is the tool loop
- **AND** it SHALL then call `readInspectionArchitecture` with the stage still `finding`

#### Scenario: The finder returns verified reports alone

- **WHEN** Performance's finder ends with 6 reports that verification accepted and 2 that it refused
- **THEN** the finder SHALL return the 6

### Requirement: Code verifies every reported Inspection Finding against the snapshot with no model

Code SHALL check the file and range against the snapshot without a model call. Require at most 200 lines and a focus
line inside the range. If a fully supported language's map entry holds the reported name, require that symbol's mapped
range to enclose the reported lines. Otherwise require the symbol’s last name segment in those lines. For `<module>`
skip only the symbol check. For the two new Performance subjects also require the correct type, subject and valid
evidence sites.

#### Scenario: A report that passes

- **WHEN** a report names a file with read-only support in the snapshot, lines 40 to 62 of its 300 lines, a `focusLine`
  of 51 and the symbol `OrderService.listOrders`, and `listOrders` appears in those lines
- **THEN** verification SHALL accept the finding

#### Scenario: The mapped symbol encloses the lines

- **WHEN** a report names `OrderService.listOrders` and lines 50 to 60 of a TypeScript file whose map entry lists
  `listOrders` from line 38 to line 64
- **THEN** verification SHALL accept the location, even though the name appears on none of lines 50 to 60

#### Scenario: The lines leave the mapped symbol

- **WHEN** a report names `OrderService.listOrders` and lines 60 to 70 of that file
- **THEN** verification SHALL refuse it with a reason that gives the symbol's lines 38 to 64

#### Scenario: The map does not hold the name

- **WHEN** a report names a callback that the map entry of a TypeScript file does not list
- **THEN** verification SHALL require the name's last segment in the reported lines

#### Scenario: A package change report names an imported package

- **WHEN** a Tech Stack report built by code names an imported package in a TypeScript file
- **THEN** verification SHALL require the name in the reported lines and apply no symbol range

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

- **WHEN** a report in a file with read-only support names the symbol `OrderService.listOrders` and `listOrders`
  appears nowhere in its line range
- **THEN** verification SHALL refuse it

#### Scenario: A report in top-level code

- **WHEN** a report names the symbol `<module>`, a file in the snapshot, lines 3 to 9 of its 80 lines and a
  `focusLine` of 5
- **THEN** verification SHALL accept the location without looking for a name in those lines

#### Scenario: A top-level report's focus line is outside its line range

- **WHEN** a report names the symbol `<module>`, lines 3 to 9 of a file in the snapshot and a `focusLine` of 14
- **THEN** verification SHALL refuse it

#### Scenario: A supporting site uses the primary location rules

- **WHEN** a report cites a helper, queue or deployment
- **THEN** verify its selected file, range of at most 200 lines and symbol in that range, with the same top-level
  exception
- **AND** do not require a record of which lines a session read

#### Scenario: A guard is missing at a particular call

- **WHEN** one entry calls a provider without a guard and another calls the same helper through an effective guard
- **THEN** cite the unguarded invocation, enclosing symbol, range and exact focus line at the pinned commit
- **AND** keep the guarded entry and common helper out of the diagnosis

#### Scenario: A report lacks support

- **WHEN** a report cites an unrelated declaration, a supporting file outside the snapshot, an invalid range, a missing
  symbol or the wrong subject for a new type
- **THEN** refuse it with a reason and store no Inspection Finding

### Requirement: A repeat report of a fingerprint replaces the first report's fields

When a fingerprint repeats, the ordinary pass SHALL replace its earlier verified report fields. A Skill report may only add verified evidence, strengthen a fix or raise severity. In either order, keep the independent finding, its evidence and at least its severity. Neither pass SHALL duplicate an Inspection Finding. Each file and finding type shares one `<module>` fingerprint. The model widens that finding by reporting a wider line range.

#### Scenario: A second top-level report in one file

- **GIVEN** a verified `<module>` finding of the type `synchronousIoOnHotPath` at lines 3 to 9 of `src/boot.ts`
- **WHEN** the ordinary pass reports a `<module>` finding of that type at lines 3 to 34 of `src/boot.ts` and verification
  accepts it
- **THEN** the pass SHALL hold one `<module>` finding of that type for `src/boot.ts`
- **AND** its line range SHALL be 3 to 34

#### Scenario: Another finding type in the same file

- **GIVEN** a verified `<module>` finding of the type `synchronousIoOnHotPath` in `src/boot.ts`
- **WHEN** the model reports a `<module>` finding of the type `unboundedFanOut` in `src/boot.ts`
- **THEN** the pass SHALL hold both findings

#### Scenario: A symbol reported twice under one name

- **GIVEN** a verified finding of the type `nPlusOneQuery` in the symbol `OrderService.listOrders` of `src/orders.ts`
- **WHEN** the ordinary pass reports a finding of that type in the symbol `OrderService.listOrders` of `src/orders.ts` again
  and verification accepts it
- **THEN** the pass SHALL hold one finding for it, with the second report's fields

#### Scenario: A repeat report that verification refuses

- **WHEN** a repeat report of a fingerprint is refused by verification
- **THEN** the first report's fields SHALL stay

#### Scenario: A weaker repeat from an entry
- **WHEN** an entry leads to a lower severity, a rejection, a narrower citation or a conflicting fix for the same repair
- **THEN** retain the independently verified issue and its severity, preserve its citations and accept only compatible improvements
- **AND** reach the same result after a retry or publication recovery

### Requirement: A refused report returns its reason and an Inspection Finding that still fails is dropped

`reportInspectionFinding` SHALL return verification's refusal to the model, so the model can correct the report and
send it again. An Inspection Finding that still fails verification after the model's corrections SHALL be dropped: it
is not stored, not compared, and not narrated.

#### Scenario: The model corrects a line range

- **WHEN** a report is refused because its line range ends past the file and the model reports it again with a range
  inside the file that holds the symbol
- **THEN** verification SHALL accept the corrected finding

#### Scenario: A finding never passes

- **WHEN** a finding's every report is refused and the pass ends
- **THEN** no Inspection Finding SHALL be stored for it
- **AND** the Inspection's podcast episode SHALL have no chapter for it

### Requirement: A fingerprint identifies an Inspection Finding across Inspections

An Inspection Finding's fingerprint SHALL be the sha256 of its inspection kind, its file path, its full symbol name as
reported, and its finding type, joined by newlines. No line number and no text of the mechanism SHALL be part of it. A
renamed symbol and a moved file SHALL each be one finding `fixed` and one new, and no rule SHALL move a stored finding
to another file path.

#### Scenario: A finding that moved ten lines is the same finding

- **GIVEN** a stored finding at lines 40 to 62 of a file
- **WHEN** a later Inspection reports the same finding type in the same symbol of the same file at lines 50 to 72
- **THEN** the two SHALL have one fingerprint
- **AND** the later report SHALL be the stored finding reported again

#### Scenario: Two classes' methods of one name

- **WHEN** one file holds a finding of one type in `OrderViewSet.get_queryset` and one in
  `CustomerViewSet.get_queryset`
- **THEN** the two findings SHALL have two fingerprints

#### Scenario: Two finding types in one symbol

- **WHEN** one function holds a query in a loop and a query with no limit
- **THEN** the two findings SHALL have two fingerprints

#### Scenario: A reworded mechanism

- **WHEN** a later Inspection reports a stored finding with its mechanism in other words
- **THEN** its fingerprint SHALL NOT change

#### Scenario: A renamed symbol

- **GIVEN** a stored `open` finding in the symbol `listOrders`, which a later commit renames to `fetchOrders` and
  leaves the old name nowhere in the file
- **WHEN** a later Inspection reports the problem under the new name
- **THEN** the report SHALL have a new fingerprint and be stored as a new finding
- **AND** the stored finding SHALL become `fixed`, because the last segment of its symbol name is no longer in the
  file

#### Scenario: A moved file

- **GIVEN** a stored `open` finding in `src/orders.ts`
- **WHEN** an Inspection whose commit's tree holds no `src/orders.ts` reports the same symbol name and finding type in
  `src/orders/list.ts`
- **THEN** the report SHALL be inserted as `open` and counted new
- **AND** the stored row SHALL keep its file path and become `fixed`, because its file is gone

#### Scenario: A dismissed finding's file moves

- **GIVEN** a `dismissed` finding in `src/orders.ts`
- **WHEN** an Inspection reports the same symbol name and finding type in `src/orders/list.ts`
- **THEN** the report SHALL be inserted as `open` and counted new
- **AND** the stored row SHALL stay `dismissed` at `src/orders.ts`

### Requirement: A Topic holds one Inspection Finding row for each fingerprint

`inspection_findings` SHALL hold one row for each Topic and fingerprint, under a unique index on the two. Each row
SHALL keep a hash of the symbol's lines as the latest Inspection that saw the finding read them.

#### Scenario: Two Inspections report one finding

- **WHEN** a Topic's second Inspection reports a fingerprint its first Inspection stored
- **THEN** the Topic SHALL still hold one row for that fingerprint
- **AND** the row's last seen values and the hash of the symbol's lines SHALL be the second Inspection's

#### Scenario: Two Topics inspect one repository

- **WHEN** two owners' inspection Topics on one repository each store a finding with the same fingerprint
- **THEN** each Topic SHALL hold its own row with its own status

### Requirement: A report under a longer or shorter name of one stored symbol is the stored Inspection Finding

Before the comparison inserts a report as new, it SHALL treat the report as a stored row if exactly one stored row and
exactly one report in that file and finding type share the last segment of the symbol name, and one name is the end of
the other. The stored row SHALL keep its fingerprint. Any other report with no stored fingerprint SHALL be inserted as
new.

#### Scenario: A method named with and without its class

- **GIVEN** a stored finding whose symbol name is `OrderService.listOrders`, the one stored row of its file and
  finding type whose name ends in `listOrders`
- **WHEN** a later Inspection's one report of that file and finding type whose name ends in `listOrders` names the
  symbol `listOrders`
- **THEN** the report SHALL be the stored finding reported again
- **AND** the Topic SHALL hold one row for them, with the stored fingerprint

#### Scenario: Two classes' methods of one name are two findings

- **GIVEN** a stored finding whose symbol name is `OrderViewSet.get_queryset`
- **WHEN** a later Inspection reports the same finding type in the same file under `CustomerViewSet.get_queryset`
- **THEN** the report SHALL be inserted as `open` and counted new, because neither name is the end of the other

#### Scenario: Two stored rows share the last segment

- **GIVEN** stored findings of one file and finding type in `OrderViewSet.get_queryset` and
  `CustomerViewSet.get_queryset`
- **WHEN** a later Inspection reports that finding type in that file under `get_queryset`
- **THEN** the report SHALL be inserted as new, because two stored rows share the last segment

### Requirement: The symbol's lines are the whole file up to 600 lines, or 100 lines around each line with the name

The symbol's lines SHALL be the whole file in the Inspection's snapshot if it holds at most 600 lines. Otherwise they
SHALL be 100 lines around each line that holds the last segment of the symbol name as a whole word, up to 600 lines.
The hash of the symbol's lines and the recheck call SHALL both read that text. A `<module>` finding's lines are its
reported line range, by its own requirement.

#### Scenario: A file of 300 lines

- **GIVEN** a file of 300 lines
- **WHEN** the comparison hashes the symbol's lines of a finding whose symbol name is `OrderService.listOrders`
- **THEN** the hash SHALL be of the whole file

#### Scenario: A long file with the name on two lines

- **GIVEN** a file of 2,000 lines that holds `listOrders` as a whole word on lines 400 and 1500 alone
- **WHEN** the symbol's lines are read
- **THEN** they SHALL be 100 lines around line 400 and 100 lines around line 1500, 200 lines in all

#### Scenario: A longer name is no whole word

- **GIVEN** a file of 2,000 lines that holds `listOrders` on line 400 and `listOrdersByDay` on line 900
- **WHEN** the symbol's lines of a finding in `listOrders` are read
- **THEN** line 900 SHALL add no lines

#### Scenario: A read cut at 600 lines

- **GIVEN** a file of 5,000 lines that holds `get` as a whole word on 40 lines far apart
- **WHEN** the symbol's lines of a finding in `OrderCache.get` are read
- **THEN** they SHALL hold 600 lines, and the read SHALL be marked as cut

#### Scenario: The recheck reads the same lines

- **GIVEN** a stored `open` finding in the symbol `OrderService.listOrders` that the pass did not report, in a file of
  300 lines
- **WHEN** the finding is rechecked
- **THEN** the model call SHALL read the whole file, the text the stored hash is of

### Requirement: An Inspection Finding has one of five statuses

An Inspection Finding's status SHALL be one of `open`, `fixedUnverified`, `fixed`, `dismissed`, and `reopened`. A
dismissed finding SHALL hold a dismissal reason of `wontFix` or `falsePositive`. Customer copy SHALL read Open, Marked
fixed, Fixed, Dismissed, and Reopened, with Won't fix and False positive for the reasons. New SHALL be derived and
never stored: a finding that the latest Inspection first reported.

#### Scenario: A status reads in customer copy

- **WHEN** a page shows a finding whose status is `fixedUnverified`
- **THEN** it SHALL read "Marked fixed"

#### Scenario: New is derived

- **GIVEN** a finding that a Topic's latest Inspection first reported
- **WHEN** the findings are read
- **THEN** its status SHALL be `open` and it SHALL count as new
- **AND** after the next Inspection reports it again it SHALL count as still open and no longer as new

### Requirement: Inspection Findings are stored in their own tables and never as Topic Memories

An inspection Topic SHALL keep its Inspection Findings in `inspection_findings` and every change of status in
`inspection_finding_events`. An Inspection SHALL write no `topic_memories` row, and no row limit or read-time merge
SHALL retire or combine Inspection Findings. An inspection Topic SHALL have no Journal, and its page SHALL hide the
Journal button.

#### Scenario: An Inspection finishes

- **WHEN** an Inspection succeeds with 6 verified findings
- **THEN** `inspection_findings` SHALL hold them
- **AND** `topic_memories` SHALL hold no row for the Topic

#### Scenario: A Topic with many findings keeps every one

- **WHEN** a Topic holds 140 Inspection Findings
- **THEN** none SHALL be retired to make room and no two SHALL be read as one

#### Scenario: An inspection Topic's page has no Journal

- **WHEN** a user opens an inspection Topic's page on web or mobile
- **THEN** the page SHALL show no Journal button

### Requirement: An Inspection Finding reported for the first time is stored as open and counted new

The comparison SHALL insert a verified Inspection Finding whose fingerprint the Topic has no row for as `open` and
SHALL count it new. A fingerprint that is neither stored nor reported SHALL write nothing.

#### Scenario: A Topic's first Inspection

- **WHEN** a Topic's first Inspection verifies 5 findings
- **THEN** 5 rows SHALL be inserted as `open`
- **AND** the Inspection's counts SHALL be 5 new and no fixed, still open, or reopened

#### Scenario: A later Inspection finds something new

- **WHEN** a later Inspection verifies a finding whose fingerprint the Topic has no row for
- **THEN** it SHALL be inserted as `open` and counted new

### Requirement: An Inspection Finding reported again stays or reopens by its stored status

If a stored Inspection Finding is reported again, the comparison SHALL act by its stored status. An `open` or `reopened`
finding stays and its last seen values are updated. A `fixedUnverified` finding becomes `reopened` with a note that
names the date it was marked fixed and the commit SHA it is still present at. A `fixed` finding becomes `reopened` with
a note that names the commit SHA it was fixed at and the commit SHA it is back at.

#### Scenario: A finding is still open

- **WHEN** an Inspection reports a finding stored as `open`
- **THEN** it SHALL stay `open`, its last seen values SHALL be updated, and it SHALL count as still open

#### Scenario: A reopened finding is reported again

- **WHEN** an Inspection reports a finding stored as `reopened`
- **THEN** it SHALL stay `reopened` and count as still open

#### Scenario: A finding marked fixed is still there

- **GIVEN** a finding a member marked fixed on 2026-12-03
- **WHEN** the next Inspection, at commit `abc1234`, reports it again
- **THEN** its status SHALL be `reopened`
- **AND** its note SHALL read "marked fixed on 2026-12-03, still present at abc1234"

#### Scenario: A fixed finding comes back

- **GIVEN** a finding an Inspection set to `fixed` at commit `abc1234`
- **WHEN** an Inspection at commit `def5678` reports it again
- **THEN** its status SHALL be `reopened`
- **AND** its note SHALL read "fixed at abc1234, back at def5678"

### Requirement: A dismissed Inspection Finding stays dismissed

A `dismissed` Inspection Finding SHALL stay `dismissed` whether or not a later Inspection reports it, and no Inspection
SHALL recheck it. If it is reported again and the hash of the symbol's lines differs from the stored one, the
comparison SHALL mark it for one line of mention in the sign-off of that Inspection's podcast episode. Each
change of the symbol's lines SHALL get one mention.

#### Scenario: A dismissed finding is reported again with the same lines

- **WHEN** an Inspection reports a `dismissed` finding and the hash of the symbol's lines equals the stored one
- **THEN** it SHALL stay `dismissed` with no mention
- **AND** it SHALL be in none of the Inspection's counts

#### Scenario: The code around a dismissed finding changed

- **WHEN** an Inspection reports a `dismissed` finding and the hash of the symbol's lines differs from the stored one
- **THEN** it SHALL stay `dismissed`
- **AND** it SHALL be marked for one line of mention in the sign-off of that Inspection's podcast episode
- **AND** the stored hash SHALL become the hash of the lines as that Inspection read them

#### Scenario: The next Inspection after a mention

- **GIVEN** a `dismissed` finding that the last Inspection mentioned
- **WHEN** the next Inspection reports it and the symbol's lines have not changed again
- **THEN** it SHALL get no mention

#### Scenario: The lines change a second time

- **GIVEN** a `dismissed` finding that an earlier Inspection mentioned
- **WHEN** a later Inspection reports it and the symbol's lines have changed again
- **THEN** it SHALL be marked for one more line of mention in the sign-off

#### Scenario: A dismissed finding is not reported

- **WHEN** an Inspection does not report a `dismissed` finding
- **THEN** it SHALL stay `dismissed` and no recheck SHALL read its lines

### Requirement: A stored Inspection Finding the pass did not report is rechecked and never assumed fixed

An `open`, `reopened`, or `fixedUnverified` Inspection Finding that the pass did not report SHALL NOT be assumed fixed.
If its file is gone or no longer holds the last segment of its symbol name, the result SHALL be absent with no model
call. Otherwise one schema-locked model call with no tools SHALL read the symbol's lines and return whether the
mechanism is there. Absent SHALL set `fixed`, except after a cut read or in an unfinished subject, which their own
requirements rule. Present SHALL keep an `open` or `reopened` finding's status and SHALL reopen a `fixedUnverified` one.

#### Scenario: The file is gone

- **WHEN** a stored `open` finding's file is not in the commit's tree listing
- **THEN** its status SHALL be `fixed` with no model call

#### Scenario: The symbol is gone

- **WHEN** a stored `open` finding's file is in the snapshot and the last segment of its symbol name is no longer in
  the file
- **THEN** its status SHALL be `fixed` with no model call

#### Scenario: The pass stopped at a limit before it reached a stored finding

- **GIVEN** a finding pass that stopped at its Budget and did not report a stored `open` finding
- **WHEN** the recheck reads the symbol's lines and returns that the mechanism is present
- **THEN** the finding SHALL stay `open` and count as still open

#### Scenario: The mechanism is gone

- **WHEN** the recheck of a stored `reopened` finding returns that the mechanism is absent
- **THEN** its status SHALL be `fixed`

#### Scenario: An Inspection confirms a finding marked fixed

- **WHEN** the pass does not report a `fixedUnverified` finding and its recheck returns absent
- **THEN** its status SHALL be `fixed`

#### Scenario: A reopened finding is not reported and its mechanism is present

- **WHEN** the pass does not report a `reopened` finding and its recheck returns present
- **THEN** it SHALL stay `reopened` and count as still open

#### Scenario: A fixed finding is not reported

- **WHEN** an Inspection does not report a finding stored as `fixed`
- **THEN** it SHALL stay `fixed` and no recheck SHALL read its lines

### Requirement: A file is gone only if the commit's tree listing does not hold it

A stored Inspection Finding's file SHALL be gone only if the commit's tree listing does not hold it. A stored finding
whose file is in the tree and not in the snapshot SHALL NOT be rechecked. It SHALL keep its status, be in none of the
Inspection's counts, and be marked not inspected, and the findings list SHALL show "Not inspected" on its row. A module
dropped from the module paths and a file grown past 200,000 bytes both leave a file out of the snapshot.

#### Scenario: A module is dropped from the module paths

- **GIVEN** a stored `open` finding in `packages/billing/src/invoices.ts`
- **WHEN** an Inspection whose module paths no longer hold `packages/billing` compares its findings, and the commit's
  tree still holds the file
- **THEN** the finding SHALL stay `open` and no recheck SHALL read it
- **AND** it SHALL be in none of the Inspection's counts, and its row SHALL show "Not inspected"

#### Scenario: A file grew past the size limit

- **GIVEN** a stored `reopened` finding in a file that has grown to 240,000 bytes
- **WHEN** the next Inspection compares its findings
- **THEN** the finding SHALL stay `reopened`, in no count, and its row SHALL show "Not inspected"

#### Scenario: A deleted file

- **WHEN** a stored `open` finding's file is in neither the snapshot nor the commit's tree listing
- **THEN** its status SHALL be `fixed`

#### Scenario: The file is inspected again

- **GIVEN** a finding that the last Inspection marked not inspected
- **WHEN** the next Inspection's snapshot holds its file
- **THEN** the finding SHALL be reported or rechecked as any stored finding is
- **AND** its row SHALL no longer show "Not inspected"

### Requirement: An absent result from a read cut at 600 lines never sets fixed

If the symbol's lines were cut at 600 lines and the recheck returns absent, the Inspection Finding SHALL keep its
status and SHALL NOT be set to `fixed`. An `open` or `reopened` one SHALL count as still open, and a `fixedUnverified`
one SHALL be in no count. A present result from such a read SHALL act as any present result does.

#### Scenario: Absent from a cut read

- **GIVEN** a stored `open` finding whose symbol's lines were cut at 600 lines
- **WHEN** its recheck returns absent
- **THEN** the finding SHALL stay `open` and count as still open

#### Scenario: A finding marked fixed and a cut read

- **GIVEN** a `fixedUnverified` finding whose symbol's lines were cut at 600 lines
- **WHEN** its recheck returns absent
- **THEN** the finding SHALL stay `fixedUnverified` and be in none of the Inspection's counts

#### Scenario: Present from a cut read

- **GIVEN** a `fixedUnverified` finding whose symbol's lines were cut at 600 lines
- **WHEN** its recheck returns present
- **THEN** its status SHALL be `reopened`

### Requirement: The rechecks are made by their own activity before the comparison and each result is stored

Recheck after finding and before comparison in a separate activity on the inspections queue. Persist each judgment and spend independently of cache uploads. A retry SHALL skip completed judgments. Retry transient failures, keep the pass reports on failure, continue remaining checks and record missed rechecks.
The activity SHALL make the rechecks and then the second checks, at most eight at once. Each SHALL hold its highest
price in the limit before it is sent. An attempt that ran out of time, was stopped or lost a response SHALL NOT keep
the next one from making the checks that remain.

#### Scenario: The rechecks come before the comparison

- **WHEN** an Inspection's finding activity ends with 6 stored findings that the pass did not report
- **THEN** `recheckInspectionFindings` SHALL end before the comparison starts
- **AND** the Inspection's stage SHALL be `comparing` while it makes its calls

#### Scenario: A retry skips the stored results

- **GIVEN** a recheck activity that stored the results of 9 of 14 findings with 120 cents of its Budget spent and was
  then stopped
- **WHEN** the activity is tried again
- **THEN** it SHALL make a call for each of the other 5 alone
- **AND** its Budget SHALL start at 120 cents spent

#### Scenario: No row lock is held across a recheck call

- **WHEN** `recheckInspectionFindings` makes a model call
- **THEN** the comparison's transaction SHALL NOT be open and the Topic's row lock SHALL NOT be held

#### Scenario: An entire recheck activity fails

- **WHEN** no recheck can finish after retries
- **THEN** retain every verified report, mark unrechecked issues and preserve prior statuses

#### Scenario: The second checks run out of time

- **GIVEN** 20 findings to check and an attempt whose time ends with 4 of them checked and 8 requests open
- **WHEN** the activity is tried again
- **THEN** it SHALL keep the 4 results and make the second checks of the other 16
- **AND** the report SHALL name no gap for its checks

#### Scenario: An attempt gets its answers after its time ended

- **GIVEN** an attempt past its time whose open requests are answered while the next attempt runs
- **WHEN** the answers arrive
- **THEN** it SHALL save none of them and send no other request

### Requirement: The next Inspection confirms or reopens an Inspection Finding marked fixed

The next Inspection that reports or rechecks a `fixedUnverified` Inspection Finding SHALL set it to `fixed` or to
`reopened`. Reported again, or rechecked as present, it SHALL become `reopened` with the note "marked fixed on <date>,
still present at <sha>". With its file or its symbol gone, or rechecked as absent, it SHALL become `fixed`. A mark made
during the Inspection, a read cut at 600 lines and an unfinished subject are ruled by their own requirements.

#### Scenario: A finding marked fixed is not reported and its mechanism is present

- **GIVEN** a finding a member marked fixed on 2026-12-03
- **WHEN** the next Inspection, at commit `abc1234`, does not report it and its recheck returns present
- **THEN** its status SHALL be `reopened`
- **AND** its note SHALL read "marked fixed on 2026-12-03, still present at abc1234"
- **AND** it SHALL count as reopened and not as still open

#### Scenario: A finding marked fixed is not reported and its mechanism is gone

- **WHEN** the next Inspection does not report a `fixedUnverified` finding and its recheck returns absent
- **THEN** its status SHALL be `fixed` and it SHALL count as fixed

#### Scenario: Three findings marked fixed are each confirmed or reopened

- **GIVEN** a Topic with three `fixedUnverified` findings
- **WHEN** the next Inspection reports the first again, does not report the second and its recheck returns absent, and
  does not report the third and its recheck returns present
- **THEN** the first and the third SHALL be `reopened` and the second SHALL be `fixed`
- **AND** none of the three SHALL be `fixedUnverified`

### Requirement: An Inspection Finding marked fixed during an Inspection is judged by the next Inspection

An Inspection Finding whose latest `markedFixed` event is later than the Inspection's start SHALL stay
`fixedUnverified` through that Inspection's comparison, whether or not the pass reported it and whatever its recheck
returned. It SHALL be in none of that Inspection's counts, and the next Inspection SHALL confirm or reopen it. For an
Inspection that continues others the start of the first one SHALL count, because that one pinned the commit.

#### Scenario: A member marks a finding fixed while the pass reads the code

- **GIVEN** an Inspection that started at 10:00 and pinned its commit
- **WHEN** a member marks an `open` finding fixed at 10:20 and the pass then reports the finding
- **THEN** the comparison SHALL leave the finding `fixedUnverified`
- **AND** it SHALL be in none of the Inspection's counts

#### Scenario: The next Inspection judges it

- **GIVEN** a finding that was marked fixed during the last Inspection and stayed `fixedUnverified`
- **WHEN** the next Inspection does not report it and its recheck returns absent
- **THEN** its status SHALL be `fixed`

#### Scenario: A finding marked fixed before the Inspection started

- **GIVEN** a finding that a member marked fixed a day before the Inspection started
- **WHEN** the Inspection reports it again
- **THEN** its status SHALL be `reopened`, as any finding marked fixed that is still present

#### Scenario: A member marks a finding fixed before a read goes on

- **GIVEN** an Inspection that pinned `abc1234` at 10:00, and a finding that a member marked fixed at 12:00
- **WHEN** the owner starts an Inspection at 14:00 that continues the first one on `abc1234` and has the finding in its
  report
- **THEN** the finding SHALL stay `fixedUnverified` and SHALL be in none of the counts

### Requirement: A top-level Inspection Finding is rechecked by the model call over its reported line range

An Inspection Finding whose symbol name is `<module>` has no symbol to look for. Its lines SHALL be its reported line
range, for the hash of its lines and for its recheck. If the pass did not report it and its file is gone, it SHALL
become `fixed`. If its file is in the snapshot, its recheck SHALL always go to the model call, and the missing symbol
rule SHALL NOT set it to `fixed`. A stored range that ends past the file's end SHALL be clipped to the file for that
call.

#### Scenario: A top-level finding's file is still there

- **WHEN** a stored `open` finding whose symbol name is `<module>` was not reported and its file is in the snapshot
- **THEN** the missing symbol rule SHALL NOT set it to `fixed`
- **AND** the one model call SHALL decide whether the mechanism is present

#### Scenario: The recheck reads the reported line range

- **GIVEN** a stored `open` finding whose symbol name is `<module>` and whose reported line range is 3 to 9
- **WHEN** the pass does not report it and it is rechecked
- **THEN** the model call SHALL read lines 3 to 9 of the file in the Inspection's snapshot

#### Scenario: A top-level finding's file is gone

- **WHEN** a stored `open` finding whose symbol name is `<module>` was not reported and its file is not in the commit's
  tree listing
- **THEN** its status SHALL be `fixed` with no model call

#### Scenario: The stored range ends past the end of a shorter file

- **GIVEN** a stored `open` finding whose symbol name is `<module>` and whose line range is 70 to 90
- **WHEN** the pass does not report it and its file in the Inspection's snapshot now holds 80 lines
- **THEN** the model call SHALL read lines 70 to 80

### Requirement: The comparison is written once

A successful comparison SHALL apply the pass's reports and the stored recheck results in one transaction under the Topic's row
lock, taken `for no key update`. It SHALL read each stored status again under the lock before it applies them. It SHALL
write its rows and its Inspection Finding Events and set `inspections.findings_written_at` in that transaction, the new
findings in batches of 500. A retry that finds the mark set SHALL write nothing.

#### Scenario: The activity is tried again after its write

- **GIVEN** an Inspection whose comparison committed and whose activity then failed
- **WHEN** the activity is tried again
- **THEN** it SHALL insert no row, change no status, and write no event

#### Scenario: A failure before the commit

- **WHEN** the comparison fails before its transaction commits
- **THEN** no row, no status, and no event of that comparison SHALL be stored
- **AND** `inspections.findings_written_at` SHALL stay unset, so the retry writes the whole comparison

#### Scenario: The comparison makes no model call

- **WHEN** the comparison's transaction is open
- **THEN** it SHALL apply the recheck results that `recheckInspectionFindings` stored
- **AND** it SHALL make no model call

#### Scenario: A report has more new findings than one statement holds

- **WHEN** a read reports 3,200 new findings
- **THEN** the comparison SHALL store every one of them, and the report card SHALL count them all

### Requirement: A member's action during an Inspection is never overwritten

Mark fixed, dismiss, and restore SHALL each take the Topic's row lock that the comparison takes, `for no key update`.
So a member's action and the comparison SHALL never write one Inspection Finding at once. The comparison SHALL act by
the status it reads under the lock, and not by the status the finding had when the pass or the recheck read it.

#### Scenario: A member dismisses a finding while its Inspection rechecks

- **GIVEN** a stored `open` finding that the pass did not report and whose stored recheck result is present
- **WHEN** a member dismisses it before the comparison and the comparison then reads its status under the lock
- **THEN** the finding SHALL stay `dismissed`
- **AND** it SHALL be in none of the Inspection's counts

#### Scenario: A member acts while the comparison holds the lock

- **WHEN** a member dismisses a finding while the comparison's transaction holds the Topic's row lock
- **THEN** the dismissal SHALL wait for the comparison to commit
- **AND** it SHALL then act on the status the comparison wrote

### Requirement: The comparison counts what changed in each Inspection

A completed comparison SHALL give the Inspection four counts. New counts the Inspection Findings this Inspection first
reported. Fixed counts the findings it set to `fixed`. Reopened counts the findings it set to `reopened`. Still open
counts the findings that stay `open` or `reopened`: reported again, found present by a recheck, or not yet rechecked
at the recheck limit. A dismissed finding, a finding that stays `fixed` or `fixedUnverified`, and a finding that repeats
another one's query SHALL be in no count.

#### Scenario: A later Inspection's counts

- **GIVEN** a Topic with 5 open findings and 1 dismissed finding
- **WHEN** the next Inspection reports 2 of the open findings again, reports 1 finding for the first time, and the
  recheck sets the other 3 open findings to `fixed`
- **THEN** the counts SHALL be 3 fixed, 1 new, 2 still open, and 0 reopened

#### Scenario: A finding marked fixed that is still present counts as reopened

- **GIVEN** a Topic with 2 open findings and 1 finding marked fixed
- **WHEN** the next Inspection reports the 2 open findings again and the recheck of the finding marked fixed returns
  present
- **THEN** the counts SHALL be 0 fixed, 0 new, 2 still open, and 1 reopened

#### Scenario: One set of counts everywhere

- **WHEN** an Inspection's counts are shown by the findings read, said in its podcast episode's opening, and sent in
  the inspection email
- **THEN** all three SHALL be the counts the comparison wrote

### Requirement: Every change of status writes an Inspection Finding Event

Every change of an Inspection Finding's status SHALL write one Inspection Finding Event of the kind `reported`,
`markedFixed`, `confirmedFixed`, `reopened`, `dismissed`, or `restored`. The event SHALL hold the user or the
Inspection that caused it, the commit SHA, and the reason. An Inspection's event SHALL hold its own commit SHA. A
user's event SHALL hold the commit SHA of the Topic's latest succeeded Inspection. An Inspection that sets a finding
to `fixed` SHALL write `confirmedFixed`.

#### Scenario: An Inspection reports a new finding

- **WHEN** the comparison inserts a finding
- **THEN** one `reported` event SHALL name the Inspection and its commit SHA

#### Scenario: A member dismisses a finding

- **WHEN** a member dismisses a finding as a false positive
- **THEN** one `dismissed` event SHALL name that user and the reason `falsePositive`
- **AND** the event SHALL hold the commit SHA of the Topic's latest succeeded Inspection

#### Scenario: A member acts while a later Inspection is under way

- **GIVEN** a Topic whose latest succeeded Inspection is at commit `abc1234` and whose next Inspection is under way at
  commit `def5678`
- **WHEN** a member marks a finding fixed or restores one
- **THEN** the `markedFixed` or `restored` event SHALL hold `abc1234`

#### Scenario: An Inspection reopens a finding

- **WHEN** the comparison sets a finding to `reopened`
- **THEN** one `reopened` event SHALL name the Inspection and its commit SHA
- **AND** the event's reason SHALL be the finding's note

#### Scenario: An Inspection confirms a fix

- **WHEN** the comparison sets a finding to `fixed`
- **THEN** one `confirmedFixed` event SHALL name the Inspection and its commit SHA

#### Scenario: The events tell a finding's history

- **GIVEN** a finding that was reported, marked fixed, reopened, and then dismissed
- **WHEN** its events are read in order
- **THEN** they SHALL be `reported`, `markedFixed`, `reopened`, and `dismissed`, each with the user or the Inspection
  that caused it

### Requirement: A member marks an Inspection Finding fixed

Whoever passes `inspectionFinding:update` SHALL be able to mark an Inspection Finding fixed, which sets
`fixedUnverified` from `open` or `reopened`. From `fixed` or `dismissed` the action SHALL be refused. The finding
stays `fixedUnverified` until an Inspection's comparison sets it to `fixed` or `reopened`, or a user restores or
dismisses it.

#### Scenario: A member marks an open finding fixed

- **WHEN** a member marks an `open` finding fixed
- **THEN** its status SHALL be `fixedUnverified`
- **AND** one `markedFixed` event SHALL name that user

#### Scenario: A member marks a reopened finding fixed

- **WHEN** a member marks a `reopened` finding fixed
- **THEN** its status SHALL be `fixedUnverified`

#### Scenario: A dismissed finding cannot be marked fixed

- **WHEN** a member marks a `dismissed` finding fixed
- **THEN** the action SHALL be refused and the status SHALL stay `dismissed`

#### Scenario: The same finding is marked fixed twice

- **WHEN** a member marks fixed a finding that is already `fixedUnverified`
- **THEN** the finding SHALL be returned as it is
- **AND** no second event SHALL be written

#### Scenario: Mark fixed through MCP

- **WHEN** an AI Agent calls `mark_inspection_finding_fixed` for a user who passes `inspectionFinding:update`
- **THEN** the finding SHALL change as it does from the web, through the same function

### Requirement: A member dismisses an Inspection Finding with a dismissal reason

Whoever passes `inspectionFinding:update` SHALL be able to dismiss an Inspection Finding from any status but
`fixed`, with a dismissal reason of `wontFix` or `falsePositive`. A dismissal with no reason or with any other reason
SHALL be refused.

#### Scenario: A member dismisses a false positive

- **WHEN** a member dismisses an `open` finding with the reason `falsePositive`
- **THEN** its status SHALL be `dismissed` and its dismissal reason SHALL be `falsePositive`

#### Scenario: A member dismisses a finding marked fixed

- **WHEN** a member dismisses a `fixedUnverified` finding with the reason `wontFix`
- **THEN** its status SHALL be `dismissed` and its dismissal reason SHALL be `wontFix`

#### Scenario: A dismissal with no reason

- **WHEN** a dismissal names no dismissal reason
- **THEN** it SHALL be refused and the status SHALL NOT change

#### Scenario: A fixed finding cannot be dismissed

- **WHEN** a member dismisses a `fixed` finding
- **THEN** the action SHALL be refused and the status SHALL stay `fixed`

#### Scenario: The same finding is dismissed twice with one reason

- **WHEN** a member dismisses with the reason `wontFix` a finding that is already `dismissed` as `wontFix`
- **THEN** the finding SHALL be returned as it is
- **AND** no second event SHALL be written

#### Scenario: Dismiss through MCP

- **WHEN** an AI Agent calls `dismiss_inspection_finding` with `falsePositive` for a user who passes
  `inspectionFinding:update`
- **THEN** the finding SHALL change as it does from the web, through the same function

### Requirement: A member restores a dismissed or fixed unverified Inspection Finding to open

Whoever passes `inspectionFinding:update` SHALL be able to restore a `dismissed` or `fixedUnverified` Inspection
Finding to `open`, so a wrong click is never permanent. From any other status the action SHALL be refused. Web and
mobile SHALL offer restore, and no MCP tool SHALL.

#### Scenario: A member restores a dismissed finding

- **WHEN** a member restores a `dismissed` finding
- **THEN** its status SHALL be `open`
- **AND** one `restored` event SHALL name that user

#### Scenario: A member restores a finding marked fixed by mistake

- **WHEN** a member restores a `fixedUnverified` finding
- **THEN** its status SHALL be `open`

#### Scenario: A fixed finding cannot be restored

- **WHEN** a member restores a `fixed` finding
- **THEN** the action SHALL be refused and the status SHALL stay `fixed`

### Requirement: An update that the gate rejects changes no Inspection Finding

Mark fixed, dismiss, and restore SHALL each ask the gate for `inspectionFinding:update` on every request and every MCP
call, by the rules in `authorization`. A rejected update SHALL change no status and write no Inspection Finding Event.
It SHALL return 403 for a Topic the user may view and 404 for a Topic the user may not view.

#### Scenario: A user who may view the Topic does not pass

- **WHEN** a user who may view a public inspection Topic and does not pass `inspectionFinding:update` dismisses a
  finding
- **THEN** the request SHALL return 403
- **AND** the finding's status SHALL NOT change and no event SHALL be written

#### Scenario: A user who may not view the Topic

- **WHEN** a non-member sends a mark fixed request for a finding of a private inspection Topic
- **THEN** the request SHALL return 404

#### Scenario: A member of a Team the Topic is only shared into

- **GIVEN** a public inspection Topic that a user shared into a Team of their own, which is not the Topic's owning Team
- **WHEN** a member of that Team dismisses a finding
- **THEN** the request SHALL return 403
- **AND** the finding's status SHALL NOT change and no event SHALL be written

#### Scenario: A page loaded before the user stopped passing

- **GIVEN** a user who marked a finding fixed and no longer passes `inspectionFinding:update`
- **WHEN** that user sends another update from a page loaded before the change
- **THEN** the gate SHALL be asked again and the update SHALL be rejected

### Requirement: A change of status clears the Topic's shared page copies

Every change of an Inspection Finding's status, by a member's action or by an Inspection's comparison, SHALL clear the
Topic's shared page copies. So no visitor's shared copy SHALL show a finding with a status it no longer has, or show
as actionable the chapter of a finding that is no longer `open` or `reopened`.

#### Scenario: A member marks a finding fixed

- **GIVEN** a public inspection Topic whose podcast episode page has a shared copy that shows a finding's chapter as
  actionable
- **WHEN** a member marks that finding fixed
- **THEN** the Topic's shared page copies SHALL be cleared
- **AND** the next visitor's read SHALL show the finding as Marked fixed and its chapter as not actionable

#### Scenario: The comparison changes statuses

- **WHEN** an Inspection's comparison commits with 3 findings set to `fixed`
- **THEN** the Topic's shared page copies SHALL be cleared

#### Scenario: A refused action clears nothing

- **WHEN** a mark fixed request is refused and no status changes
- **THEN** no shared page copy SHALL be cleared for it

### Requirement: The architecture read returns components, edges, ordered groups, and risk places that code checks

`readInspectionArchitecture` SHALL make one schema-locked model call with no tools that returns the architecture read:
the components, which are the diagram's nodes, the edges between them, an ordered list of groups, and the risk places,
the places this inspection kind's risk lives. Each component SHALL name file paths, and code SHALL check each against
the snapshot. A component SHALL lose a file path that is not in the snapshot, and a component with no file path left
SHALL be dropped.

#### Scenario: The architecture read of a Performance inspection

- **WHEN** a Performance inspection's tool loop ends
- **THEN** one call with no tools SHALL return the components, the edges between them, the ordered groups, and the
  places performance risk lives
- **AND** the Inspection's diagrams and its podcast episode's cold open and background SHALL be built from it

#### Scenario: The groups keep their order

- **WHEN** the architecture read's call returns four groups
- **THEN** the stored architecture read SHALL hold them in the order the call returned them

#### Scenario: A component names a file that is not in the snapshot

- **WHEN** the architecture read's call returns a component with a file path the snapshot does not hold
- **THEN** the stored architecture read SHALL NOT hold that file path
- **AND** the component SHALL stay with its other file paths

#### Scenario: A component with no file path in the snapshot

- **WHEN** the architecture read's call returns a component whose every file path the snapshot does not hold
- **THEN** the stored architecture read SHALL NOT hold that component

#### Scenario: An Inspection with no finding

- **WHEN** a finding pass verifies no finding
- **THEN** the Inspection SHALL still store an architecture read

### Requirement: The architecture read is given the tree, the manifests, the READMEs, the findings, and the risk places

The architecture read's one call SHALL be given the commit's tree listing with sizes, the manifests and READMEs, the
verified Inspection Findings, and a fenced list of the risk places from the `riskPlaces` field of the tool loop's final
message. Code SHALL check that each risk place's path is in the commit's tree and SHALL drop one whose path is not.

#### Scenario: A cross-module mechanism reaches the architecture read

- **GIVEN** a tool loop whose final message names, in `riskPlaces`, a loop in a picked module that calls a query in a
  module the module paths leave out
- **WHEN** the architecture read is made
- **THEN** its call SHALL be given that risk place in the fenced list

#### Scenario: A risk place whose path is not in the tree

- **WHEN** the loop's final message names a risk place with a path the commit's tree does not hold
- **THEN** that risk place SHALL be dropped before the architecture read's call

#### Scenario: A final message with no risk places

- **WHEN** the loop's final message holds no `riskPlaces` field
- **THEN** the architecture read SHALL be made with the tree listing, the manifests and READMEs, and the verified
  findings alone

#### Scenario: The call binds no tools

- **WHEN** the architecture read is made
- **THEN** its call SHALL read no file through a tool, and what it knows of the code SHALL be what it was given

### Requirement: The architecture read and the checks share a limit that grows with the findings

The architecture read, the rechecks of stored findings and the second checks SHALL share one limit, separate from the
finding pass. The limit SHALL be 1,500 cents and 15 more for each finding to check, the new ones and the stored ones
that the pass did not report. Tech Stack SHALL add nothing for a finding. The limit SHALL never exceed what the
reservation has left above the recording's 1,500 cents. The architecture read SHALL use at most a third of the 1,500
cents, however many findings there are. A step that starts later or again SHALL raise a saved limit to this amount and
SHALL lower it only if the reservation has less left. The Inspection SHALL make these calls even if the finding pass
spent its whole Budget.

#### Scenario: The pass spent its whole limit

- **GIVEN** a finding pass that stopped at 50,000 cents
- **WHEN** the Inspection makes its architecture read and rechecks 4 stored findings the pass did not report
- **THEN** those calls SHALL be made
- **AND** their cost SHALL count against their own limit and not against the pass's 50,000 cents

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

#### Scenario: A full read reports 300 findings

- **GIVEN** an Inspection that reserved 100,000 cents and whose finding pass reported 300 findings
- **WHEN** the pass ends
- **THEN** the limit SHALL be 6,000 cents and each of the 300 findings SHALL get its second check
- **AND** the report SHALL name no gap for its checks

#### Scenario: The reservation ends before the findings do

- **GIVEN** an Inspection with 300 findings to check, whose reservation has 1,000 cents left above the recording's
- **WHEN** its checks reach that limit
- **THEN** the findings without a second check SHALL stay in the report, and the report SHALL be partial
- **AND** no critical finding SHALL be among them while a less severe one got its check

#### Scenario: An Inspection saved the limit of 1,500 cents before this rule

- **GIVEN** a running Inspection whose checkpoint holds the limit of 1,500 cents, with 255 findings to check
- **WHEN** its finding step ends, starts again or is followed by its recheck step
- **THEN** the limit SHALL be 5,325 cents if the reservation has them left

#### Scenario: A stopped recheck step starts again

- **GIVEN** a recheck step that stopped after 49 of 120 second checks
- **WHEN** it starts again
- **THEN** the limit SHALL stay the same and none of the 49 checks SHALL be made or charged again

### Requirement: The architecture read comes before the rechecks and a recheck not made waits for the next Inspection

The Inspection SHALL read the architecture first, then recheck stored findings, and then make the second checks of new
and stored findings in one queue. The rechecks SHALL take `fixedUnverified` findings before all others, critical ones
included. Otherwise both steps SHALL take critical findings first, then the ones that an earlier Inspection left without
a second check, then high, medium and low severity. The rechecks SHALL give the findings that the baseline's Inspection
left unverified the same place as the ones without a second check. The queue SHALL take a new finding before a stored
one of the same place, and the stored finding of a rejected report right after that report. The queue SHALL place a
rechecked finding by the severity that its recheck found. The rechecks SHALL leave half of the remaining limit to the
second checks for Security, and for every other kind if one of the findings to check is critical. At the limit the
Inspection SHALL stop making these calls without failing or reporting an error, and the later steps SHALL go on. Keep
each deferred finding's status and retry it in the next Inspection. The results of the baseline's Inspection SHALL say
which findings it deferred. Confirmed removals can become `fixed` without a call, even at the limit. A possible move
alone does not prove removal.

#### Scenario: The architecture read comes first

- **WHEN** an Inspection's finding pass ends with 6 stored findings that it did not report
- **THEN** the architecture read's call SHALL be made before the first recheck call

#### Scenario: Findings marked fixed are rechecked first

- **GIVEN** 8 stored `open` findings and 2 `fixedUnverified` findings that the pass did not report
- **WHEN** the rechecks start
- **THEN** the 2 `fixedUnverified` findings SHALL be rechecked before any of the 8 `open` ones

#### Scenario: The limit is reached with open findings not yet rechecked

- **GIVEN** 40 stored `open` findings that the pass did not report
- **WHEN** the limit is reached after the recheck of the 25th
- **THEN** no further recheck call SHALL be made and the Inspection SHALL NOT fail for that reason
- **AND** the other 15 SHALL stay `open` and count as still open
- **AND** the next Inspection SHALL recheck each of them that it does not report

#### Scenario: The limit is reached before a finding marked fixed is rechecked

- **WHEN** the limit is reached before the recheck of a `fixedUnverified` finding that the pass did not report
- **THEN** the finding SHALL stay `fixedUnverified` and be in none of the Inspection's counts
- **AND** the next Inspection SHALL recheck it before any `open` finding

#### Scenario: A file that is gone needs no call

- **GIVEN** an Inspection whose architecture read and rechecks have reached their limit
- **WHEN** a stored `open` finding that was not yet rechecked names a file the commit's tree listing does not hold
- **THEN** its status SHALL be `fixed`

#### Scenario: An earlier Inspection left findings unchecked

- **GIVEN** a stored `open` finding of low severity without a second check, in a file that did not change
- **WHEN** the next Inspection makes its checks
- **THEN** only `fixedUnverified`, critical and other unchecked findings SHALL be rechecked before it
- **AND** only critical and other unchecked findings SHALL get their second check before it

#### Scenario: A stored critical finding waits beside many new ones

- **GIVEN** a stored critical finding whose cited code changed, and 60 new findings of high severity
- **WHEN** the limit pays for fewer second checks than there are findings
- **THEN** the stored critical finding SHALL get its second check before every new one

#### Scenario: A new critical finding waits beside many stored ones

- **GIVEN** a limit with 1,200 cents left, 400 stored findings to recheck and one new critical finding
- **WHEN** the rechecks start
- **THEN** they SHALL spend at most 600 cents, and the critical finding SHALL get its second check

#### Scenario: The highest price of a check no longer fits

- **WHEN** the highest price of a check is more than the limit has left
- **THEN** the check SHALL not be sent, its finding SHALL stay as it was and the report SHALL be partial
- **AND** the next Inspection SHALL make the check

#### Scenario: A second check rejects the report of a stored finding

- **GIVEN** a rechecked critical finding that a shared read reported again, and 20 new findings of high severity
- **WHEN** the second check rejects that report
- **THEN** the stored finding SHALL get its own second check next, before the new ones that still wait

#### Scenario: A small limit reaches every finding after a few Inspections

- **GIVEN** 40 stored findings of high severity to recheck and a limit that pays for half of them
- **WHEN** two Inspections in a row make their rechecks
- **THEN** the second one SHALL start with the findings that the first one left unverified

### Requirement: Inspection Findings are returned only through the Topic's access check

Every route and tool that returns an Inspection Finding SHALL load its Topic through `loadViewableTopic` first and
SHALL return nothing of a Topic the caller may not view. A user or visitor who may view the Topic SHALL read its
findings and their statuses, with or without a role. The findings SHALL stay readable after the owner leaves the
Enterprise plan.

#### Scenario: A visitor reads a public inspection Topic's findings

- **WHEN** a visitor reads the findings of a public inspection Topic
- **THEN** the read SHALL return the findings with their statuses

#### Scenario: A non-member asks for a private Topic's findings

- **WHEN** a non-member reads the findings of a private inspection Topic by its id
- **THEN** the read SHALL return 404, as it does for a Topic id that matches nothing
- **AND** it SHALL return no finding and no count

#### Scenario: The owner leaves the Enterprise plan

- **WHEN** an inspection Topic's owner leaves the Enterprise plan
- **THEN** whoever may view the Topic SHALL still read its findings and their statuses

### Requirement: The Inspection Findings read returns each one's status, takes a status filter, and returns counts

The Inspection Findings read SHALL return the Topic's stored Inspection Findings, each with every field but its
`fixSketch`, its status, its dismissal reason, and a reopened finding's note, none left out for lacking a chapter. It
SHALL take a filter of statuses and a cursor or a page number, and SHALL return how many findings the filter matches and
the latest Inspection's counts. It SHALL leave out a finding that the last report merged into another one. The web list,
the mobile list, and `read_inspection_findings` SHALL call one function.

#### Scenario: A read with a status filter

- **WHEN** the read asks for the status `dismissed`
- **THEN** it SHALL return the Topic's dismissed findings alone, each with its dismissal reason

#### Scenario: A read with two statuses

- **WHEN** the read asks for the statuses `open` and `reopened`
- **THEN** it SHALL return the Topic's `open` and `reopened` findings alone

#### Scenario: A reopened finding's note

- **WHEN** the read returns a finding an Inspection reopened
- **THEN** it SHALL return the note that names the date or the commit SHAs

#### Scenario: A finding marked not inspected

- **WHEN** the read returns a finding that the latest Inspection marked not inspected
- **THEN** it SHALL return that mark with the finding's stored status

#### Scenario: The latest Inspection's counts

- **GIVEN** a Topic whose latest Inspection's comparison wrote 3 fixed, 1 new, 2 still open, and 0 reopened
- **WHEN** the findings are read
- **THEN** the read SHALL return those four counts

#### Scenario: A finding the podcast episode left out

- **WHEN** an Inspection verified 15 findings and its podcast episode has chapters for 10 of them
- **THEN** the read SHALL return all 15, over as many pages as they fill

#### Scenario: The web, the app, and MCP read one function

- **WHEN** a user reads a Topic's findings on the web, in the mobile app, and through `read_inspection_findings`
- **THEN** all three SHALL return the same findings, statuses, and counts

#### Scenario: A finding that repeats another one's query

- **GIVEN** a published report that merged one `open` finding into the finding at its query
- **WHEN** the read asks for the status `open`
- **THEN** it SHALL return the finding at the query without the merged one, and its count SHALL match

### Requirement: The Inspection Findings read returns each finding's GitHub permalink of its shown lines

The Inspection Findings read SHALL return, with each Inspection Finding, the GitHub permalink of its shown lines: the
lines its code still shows, at most 15 around its `focusLine`, by the rule in `inspection-topic-videos`. The permalink
SHALL name the commit SHA of the Inspection that last saw the finding, which is the commit its line range is at. A
finding chapter's permalink in `inspection-podcast-episodes` follows the same rule.

#### Scenario: A finding with a long line range

- **GIVEN** a finding at lines 120 to 180 of `src/orders.ts` with a `focusLine` of 150, last seen at commit `abc1234`
- **WHEN** the findings are read
- **THEN** its permalink SHALL link lines 143 to 157 of `src/orders.ts` at `abc1234`

#### Scenario: A finding with a short line range

- **GIVEN** a finding at lines 40 to 48 with a `focusLine` of 44
- **WHEN** the findings are read
- **THEN** its permalink SHALL link lines 40 to 48

#### Scenario: A finding with no chapter

- **WHEN** an Inspection verified 15 findings and its podcast episode has chapters for 10 of them
- **THEN** the read SHALL return a permalink with each of the 15

### Requirement: The Inspection Findings read is paged with a cursor

The Inspection Findings read SHALL return one page of at most 50 findings and a next cursor if more remain. A read
with that cursor SHALL return the findings after that page, so following the cursors returns each matching finding
once. The status filter SHALL hold across the pages. The web list and the mobile list SHALL follow the cursor to load
more findings. `read_inspection_findings` SHALL take the same cursor, and its page MAY hold fewer than 50 by the rule
in `mcp-server`.

#### Scenario: A long list is read in pages

- **GIVEN** a Topic with 120 Inspection Findings, 20 of them `open` and 100 `fixed` or `dismissed`
- **WHEN** the findings are read with no cursor
- **THEN** the read SHALL return 50 findings and a next cursor
- **AND** following each next cursor SHALL return 50 more and then the last 20, each finding once

#### Scenario: A short list has no next cursor

- **WHEN** a Topic holds 50 Inspection Findings or fewer
- **THEN** the read SHALL return them all and no next cursor

#### Scenario: A status filter with a cursor

- **GIVEN** a Topic with 70 dismissed findings
- **WHEN** a read asks for the status `dismissed` and follows the next cursor
- **THEN** every page SHALL hold dismissed findings alone

#### Scenario: The counts are the same on every page

- **WHEN** a read follows a cursor to a Topic's second page of findings
- **THEN** the counts SHALL be the latest Inspection's four counts, as on the first page

#### Scenario: The list loads more findings

- **WHEN** a user reaches the end of the loaded findings on the web or in the mobile app and more remain
- **THEN** the list SHALL read the next page with the cursor and add its findings below the loaded ones

### Requirement: The Inspection Findings read orders by status, then Carl's rank, then impact, then last seen

The read SHALL return every finding across pages. Group `open` and `reopened` first, then `fixedUnverified`, `fixed` and `dismissed`. Within each group sort ranked findings first by severity rank, then by impact from high to low, then newest last-seen time first. Quality defaults to the full severity ranking for open and reopened issues. Web, mobile and `read_inspection_findings` SHALL agree.

#### Scenario: Open and reopened findings come first

- **GIVEN** a Topic with one `dismissed`, one `fixed`, one `fixedUnverified`, one `open`, and one `reopened` finding,
  none ranked
- **WHEN** the findings are read
- **THEN** the `open` and `reopened` ones SHALL come first by impact, then `fixedUnverified`, `fixed`, and `dismissed`

#### Scenario: Carl's rank comes before impact

- **WHEN** Carl ranked a `low` finding 1 and a `high` finding 2
- **THEN** the read SHALL return the `low` one first

#### Scenario: Impact orders the unranked findings of one status

- **WHEN** a Topic's unranked `open` findings have the impacts `low`, `high`, and `medium`
- **THEN** the read SHALL return the `high` one, then the `medium` one, then the `low` one

#### Scenario: Every finding shows, Carl's ranks first

- **GIVEN** a Topic with 40 `open` findings, 30 of them ranked, and 5 `fixed` findings
- **WHEN** the findings are read
- **THEN** the read SHALL return the 30 ranked findings in rank order, then the 10 unranked `open` ones, then the 5
  `fixed` ones

#### Scenario: Last seen orders the findings of one status and impact

- **WHEN** two `open` findings of `high` impact were last seen by two Inspections
- **THEN** the one that the later Inspection saw SHALL come first

#### Scenario: The order holds across the pages

- **GIVEN** a Topic with 20 `open` findings, 10 `reopened` findings, and 40 `fixed` findings
- **WHEN** the findings are read over two pages
- **THEN** the first page SHALL hold the 30 `open` and `reopened` findings and then 20 `fixed` ones
- **AND** the second page SHALL hold the other 20 `fixed` findings

### Requirement: Carl ranks a Topic's open and reopened findings by severity after each Inspection

After titles are saved, Quality SHALL rank all open and reopened issues by its evidence rubric. For Performance, one schema-locked `inspection` model call SHALL take up to 400 open and reopened findings, high impact and most recently seen first, and return the 30 most severe IDs. Keep each supplied ID at most once. Replace ranks in one transaction. Report an empty result and leave all findings unranked without failing the Inspection.

#### Scenario: Carl ranks 30 of 137 open findings

- **GIVEN** an Inspection whose Topic holds 137 `open` findings
- **WHEN** its finding ranks step runs
- **THEN** 30 findings get the ranks 1 to 30, the other 107 have none, and the Topic's page lists the 30 in that order

#### Scenario: An id Carl was not given is dropped

- **WHEN** the call returns an id twice and an id that names no finding it was given
- **THEN** the first id is ranked once, and the unknown id is dropped

#### Scenario: A call with no result leaves the findings unranked

- **WHEN** the call is refused or its result does not parse
- **THEN** the error is reported, no finding has a rank, the list orders them by impact, and the Inspection goes on

#### Scenario: The next Inspection replaces the ranks

- **GIVEN** a Topic whose findings Carl ranked last month
- **WHEN** this month's Inspection ranks them again
- **THEN** last month's ranks are cleared and the new ones saved in one transaction

### Requirement: The findings list shows ten rows to a numbered page

On web and mobile the findings list SHALL read one page of ten findings at a time and SHALL show the page numbers under
its card on the inspection Topic's page, as the Inspection log does.

#### Scenario: Navigate Inspection results on the Topics page

- **WHEN** a reader opens or filters the list of findings
- **THEN** In an inspection Topic's row on the Topics page,
  the page numbers SHALL sit inside the card under its last row, so they never stack with the section's page numbers.
- **AND** Each row SHALL keep its number across the pages.
- **AND** A checked or unchecked status filter SHALL open the first page, and
  the page shown SHALL stay until the next one loads.

#### Scenario: 137 findings show on fourteen pages

- **WHEN** a user opens an inspection Topic with 137 `open` findings
- **THEN** the list shows rows 1 to 10 and the page numbers 1 to 14 under its card, and page 14 shows rows 131 to 137

#### Scenario: A filter opens the first page

- **WHEN** a user on page 3 checks "Dismissed" in the status menu
- **THEN** the list shows the first page of the checked statuses

#### Scenario: The app matches the web

- **WHEN** the same Topic is opened in the mobile app
- **THEN** it shows the same ten rows and the same page numbers under the card

#### Scenario: A Topics feed row keeps its issue pages inside the card

- **GIVEN** an inspection Topic with more than one page of issues, in the last row of a Topics page section that has
  more than one page
- **WHEN** a reader scrolls to that row on web or mobile
- **THEN** the issue page numbers sit inside the issue card under its last issue, and the section's page numbers sit
  under the card

### Requirement: Inspection copy calls an Inspection Finding an issue

The web and app pages, popups, emails, docs, and chapter titles that show Inspection Findings SHALL call each one an
issue, as "Issues", "Dismiss issue", and "No open issues.". A finding's popup SHALL be headed with its inspection
kind's name and "issue" on web and mobile. Code, routes, MCP tools, prompts, and the domain term keep Inspection
Finding.

#### Scenario: Reading an inspection Topic's list

- **WHEN** a user opens a Performance inspection Topic's page on web or mobile
- **THEN** the list's title reads "Issues", and a row's popup is headed "Performance issue"

### Requirement: A signed-in viewer rates an Inspection Finding with a note beside the thumbs

An Inspection Finding's popup SHALL show the field "Feedback for Carl" beside the thumbs under its heading, with no
"Rate this finding" title, in both apps, for any signed-in user who may view the Topic. A thumb SHALL save
the rating with the note, up to 2,000 characters, on that reader's own rating row, and the finding read SHALL return
it. A thumb sent without a note SHALL keep the saved one. Clearing the vote SHALL clear the note.

#### Scenario: A reader rates a finding with a note

- **WHEN** a member writes "The batch read already exists." and presses thumbs down
- **THEN** the finding reads down with that note for that member alone, and the popup shows it when it opens again

#### Scenario: A thumb sent without a note keeps the note

- **GIVEN** a finding a member rated down with a note
- **WHEN** a thumbs up for it is sent with no note
- **THEN** the finding reads up and keeps the note

#### Scenario: A cleared vote clears the note

- **WHEN** a member presses their selected thumb again with the note unchanged
- **THEN** the rating and the note are both gone

### Requirement: Web and mobile show an inspection Topic's Inspection Findings with their statuses

The topic page of an inspection Topic SHALL list the Topic's Inspection Findings on web and mobile. Each row SHALL show
the finding's file path, symbol name, and mechanism and its status in customer copy. The list's status filter SHALL be a
multiselect of Open, Marked fixed, Verified fixed, and Dismissed, opening on Open, and clearing every status SHALL
select them all. A finding the latest Inspection marked not inspected SHALL show "Not inspected". Both apps SHALL match.

#### Scenario: A user opens an inspection Topic's page

- **WHEN** a user who may view an inspection Topic opens its page
- **THEN** the page SHALL list the Topic's Inspection Findings, each with its status as Open, Marked fixed, Verified
  fixed, Dismissed, or Reopened

#### Scenario: A user filters the list by status

- **WHEN** a user picks Dismissed in the status filter and clears Open
- **THEN** the list SHALL show the dismissed findings alone, each with Won't fix or False positive

#### Scenario: A user picks two statuses

- **WHEN** a user picks Marked fixed beside Open in the status filter
- **THEN** the filter reads "Open, Marked fixed", and the list SHALL show the findings of both statuses
- **AND** clearing both SHALL select every status, and the filter reads "All"

#### Scenario: A finding whose file the latest Inspection left out

- **GIVEN** an `open` finding that the latest Inspection marked not inspected
- **WHEN** a user opens the Topic's page on web or mobile
- **THEN** its row SHALL read Open and "Not inspected"

#### Scenario: The list on a phone

- **WHEN** the same Topic is opened in the mobile app and on the web at phone width
- **THEN** both SHALL show the same findings, statuses, and filter

### Requirement: Web and mobile offer mark fixed, dismiss with a reason, and restore to whoever may update

On web and mobile a finding's popup SHALL offer Dismiss with a choice of Won't fix or False positive, Mark fixed, and
Restore, each only from a status its action allows and only to whoever passes
`inspectionFinding:update`. Whether the user passes SHALL come in the page read that is built for a signed-in user,
never in a visitor's shared copy. Anyone else SHALL see no action.

#### Scenario: A member marks a finding fixed on a phone

- **WHEN** a member taps Mark fixed on an Open finding in the mobile app
- **THEN** the row SHALL read "Marked fixed"

#### Scenario: Dismiss asks for the reason

- **WHEN** a member picks Dismiss on a finding
- **THEN** the app SHALL ask for Won't fix or False positive before it sends the dismissal

#### Scenario: A dismissed row offers restore

- **WHEN** a member opens a Dismissed finding's popup
- **THEN** the popup SHALL offer Restore and SHALL NOT offer Mark fixed

#### Scenario: A visitor sees no action

- **WHEN** a visitor opens a public inspection Topic's page
- **THEN** the findings list SHALL show each finding and its status with no Mark fixed, Dismiss, or Restore
- **AND** the visitor's shared copy of the read SHALL hold nothing about who passes `inspectionFinding:update`

### Requirement: A finding's popup shows The issue, The code, The fix, and The prompt in that order

On web and mobile a finding's popup, from its row or the podcast chapter that narrates it, SHALL show its sections in
this order: The issue, The code, The fix, a reopened finding's Note, and The prompt, with a dashed divider between each
two. The code SHALL be one link to the finding's lines, reading its symbol name, or its file and lines for top-level
code. A finding with no written title SHALL show no The issue. Both apps SHALL match.

#### Scenario: A reopened finding's popup

- **GIVEN** a `reopened` finding with a written title, and a member who passes `fixPrompt:read`
- **WHEN** the member opens its popup
- **THEN** it shows The issue, The code, The fix, Note, and The prompt in that order, with a dashed divider between each
  two

#### Scenario: A finding with no written title

- **WHEN** a member opens the popup of a finding whose title is not written yet
- **THEN** its title reads the mechanism, and its first section is The code

#### Scenario: The code links the symbol

- **GIVEN** a finding in `OrderService.listOrders` of `src/orders.ts`, lines 12 to 30
- **WHEN** a member opens its popup
- **THEN** The code reads `OrderService.listOrders` as one link to those lines on GitHub, with no file line under it

### Requirement: A finding's row and its chapter's row name the finding's file

The line under a finding's title in the findings list SHALL read the GitHub icon, then the finding's file name without
its folders, its status, and New for a new finding. The row of the podcast episode chapter that narrates the finding
SHALL read the same file name before the chapter's times. The popup shows the host's icon by its title instead of the
host's name. Both apps SHALL match.

#### Scenario: A finding in a nested file

- **GIVEN** a new open finding in `apps/api/team/membersRoute.ts` whose chapter runs from 16:11 to 19:19
- **WHEN** a user reads the findings list and the podcast episode's chapters
- **THEN** the finding's row reads "membersRoute.ts · Open · New"
- **AND** its chapter's row reads "membersRoute.ts · 16:11 to 19:19"

### Requirement: A finding's metadata line reads its impact without the word impact

The popup SHALL show the host's icon left of the title and the metadata line right after it, under it at the left if
the row runs out. The line SHALL read the status, New if new, and the impact without "impact", dot-separated, then "at"
and the last-seen commit at 7 characters, linked on GitHub. A popup opened from a podcast chapter SHALL show the
chapter's pills right after the commit on the same line. The email SHALL still read "Medium impact".

#### Scenario: A new medium finding's metadata line

- **GIVEN** a new `open` finding of `medium` impact last seen at `abc1234fff`, whose permalink is on github.com
- **WHEN** a member opens its popup
- **THEN** the GitHub icon sits left of the title, the metadata line right after the title reads
  "Open · New · Medium at abc1234", and the commit links that commit

#### Scenario: A narrow screen wraps the metadata line

- **WHEN** a member opens the same popup on a phone, where the title fills its row
- **THEN** the metadata line sits under the title at the left

#### Scenario: A popup opened from a podcast chapter

- **WHEN** a member opens a finding's popup from the chapter that narrates it
- **THEN** the chapter's film and audio pills sit right after the commit on the metadata line

#### Scenario: The email keeps the word

- **WHEN** the inspection email lists the same finding
- **THEN** it reads "Medium impact"

### Requirement: A finding's update buttons sit in The prompt, or in a row of their own without a Fix Prompt

The popup's update buttons SHALL read Dismiss, then Mark fixed, or Reopen for a finding marked fixed and Restore for a
dismissed one. If The prompt shows, they SHALL sit at its bottom right, while the Fix Prompt is read, after a failed
read, and once it shows. A popup with no Fix Prompt SHALL show them in a row of their own at the right. They SHALL be
full size like Copy and SHALL wrap on a narrow popup.

#### Scenario: While the Fix Prompt is read

- **GIVEN** an `open` finding, and a member who passes `fixPrompt:read` and `inspectionFinding:update`
- **WHEN** the member opens its popup
- **THEN** Dismiss and Mark fixed sit at the bottom right of The prompt, under "Reading this issue's fix prompt…"

#### Scenario: A Fix Prompt that shows

- **WHEN** the same member's popup shows the finding's Fix Prompt
- **THEN** Dismiss and Mark fixed sit at the bottom right of The prompt, after the model table

#### Scenario: A reader who may not read a Fix Prompt

- **GIVEN** a member who passes `inspectionFinding:update` and not `fixPrompt:read`
- **WHEN** the member opens an `open` finding's popup
- **THEN** Dismiss and Mark fixed form a row of their own at the right

#### Scenario: A finding marked fixed or dismissed

- **WHEN** a member who passes `inspectionFinding:update` opens the popup of a finding marked fixed, then of a
  dismissed one
- **THEN** the first shows Reopen and the second Restore, each in a row of its own at the right with no Fix Prompt

#### Scenario: A narrow popup

- **WHEN** the popup is narrower than Dismiss and Mark fixed side by side
- **THEN** the buttons wrap onto the next line at full size

### Requirement: Each open or reopened finding's popup shows its Fix Prompt to whoever may read one

On web and mobile the popup of a finding that is `open` or `reopened` SHALL show its Fix Prompt under The prompt to
whoever passes `fixPrompt:read`, from its row in the findings list or from the chapter that narrates it. A popup of any
other status SHALL show no The prompt, and anyone else SHALL see none. Whether the user passes SHALL come in the topic
page's read built for a signed-in user. Fix Prompt visibility follows `fix-prompts`.

#### Scenario: An open finding's popup

- **WHEN** a user who passes `fixPrompt:read` opens the popup of an `open` or a `reopened` finding
- **THEN** the popup SHALL show The prompt with the finding's Fix Prompt

#### Scenario: A finding the podcast episode has no chapter for

- **GIVEN** a Topic with 31 `open` findings whose podcast episode has chapters for the top 30
- **WHEN** a user who passes `fixPrompt:read` opens the popup of the 31st finding from the findings list
- **THEN** the popup SHALL show The prompt too

#### Scenario: A finding marked fixed shows no Fix Prompt

- **WHEN** a member marks an `open` finding fixed and opens its popup again
- **THEN** the popup SHALL show no The prompt

#### Scenario: A visitor sees no Fix Prompt

- **WHEN** a visitor opens a finding's popup on a public inspection Topic's page
- **THEN** the popup SHALL show no The prompt
- **AND** the visitor's shared copy of the read SHALL hold nothing about who passes `fixPrompt:read`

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

### Requirement: Narrow reads show their limits

Tool limits SHALL be tunable by evaluation. A tool SHALL read a symbol or bounded range by default, page explicit whole-file requests, return bounded search snippets and point to an earlier visible turn for repeated unchanged ranges.

#### Scenario: Large output

- **WHEN** an ordinary read or search exceeds its allowance
- **THEN** start with 200 lines and 16 KiB per read or 20 hits of 200 characters and 8 KiB per search with a continuation. Raise limits that reduce evaluated accuracy

#### Scenario: Pointer survives only inside context

- **WHEN** a range is requested twice and then requested from another session
- **THEN** return a pointer only for the visible repeat and materialize evidence in the new session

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
- **THEN** leave status unchanged and report missing coverage
- **AND** make the judgment in the next Inspection, even if a finished read became the baseline

#### Scenario: Only the caller of an issue changed

- **GIVEN** an issue whose caller changed, and an Inspection whose recheck of the issue got no usable answer
- **WHEN** the next Inspection finds the issue's file, its evidence and the caller unchanged since that read
- **THEN** it SHALL still recheck the issue with a model call that shows the caller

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

### Requirement: Quality verifies the whole mechanism

The finder SHALL cover all seven subjects on full reads and reassess affected checks on incremental reads. A static check SHALL produce only an Inspection Finding candidate. Carl SHALL verify it before reporting an issue. Verify real pinned paths, line ranges, symbols, related sites and rule scope, then require accuracy confirmation. Never infer resolution or absence from incomplete evidence.

#### Scenario: A missing guide

- **WHEN** a complete selected tree lacks a required guide
- **THEN** cite an existing module entry point and record the missing path only as the proposed target

#### Scenario: A changed rule

- **WHEN** an incremental change permits a previously reported pattern
- **THEN** recheck the affected issues against the new rule even when their code did not change

### Requirement: Module evidence forms one Naming and comments issue

Quality SHALL use one Inspection Finding per repository module for Naming and comments. Require three distinct ordinary occurrences, two breaches of an explicit naming or documentation rule, or one confirmed contradiction or unexplained non-obvious choice. Store counts, affected locations, relevant rules and examples together. Recheck the aggregate before changing its status.

#### Scenario: One module changes

- **WHEN** one of nine missing required comments is fixed
- **THEN** keep one issue for the remaining eight and update both prompts

#### Scenario: Weak evidence

- **WHEN** one vague local name has no demonstrated cost
- **THEN** report nothing

### Requirement: Carl ranks the entire Quality list

Carl SHALL order open Quality and reopened issues by capped severity, number of affected modules, number of independently evidenced sites, reopened first and stable fingerprint. Use descending counts and ascending fingerprint. Persist a consistent order for the full set. Show the first 30 first, across pages. Keep status and subject filters on both apps. The Sort menu SHALL mark the current choice, Severe (`rank`) or Recent (`recent`).

#### Scenario: Beyond the previous ranking window

- **WHEN** the highest severity issue occurs after 400 lower ones
- **THEN** rank it first and keep every issue reachable through filters and pagination

#### Scenario: Stable ties

- **WHEN** two issues have identical evidence counts, severity and status
- **THEN** their fingerprints break the tie consistently across lists, chapters and exports

### Requirement: Tech Stack actions retain verified evidence and status

Tech Stack SHALL use adopt and replace as its closed finding types. Preserve the existing fingerprint, status, verified anchor and event history. Keep release news without a verified action informational. Rank package actions by Most impact independently of the standard severity ranking.

#### Scenario: Multiple features

- **WHEN** two adoptions share one symbol and finding type
- **THEN** show two rows with separate evidence and Fix Prompts while sharing the underlying status history

#### Scenario: Incomplete upstream read

- **WHEN** a previously verified change disappears only because release data is unavailable
- **THEN** preserve its prior status and identify stale evidence

### Requirement: Inspections share their issue controls

Performance, Code Quality, Tech Stack and Security SHALL show Filter and Sort. Group status checkboxes and Issue type
checkboxes in Filter with a divider. Show counts across all pages beside each option, including zero. Changing one group
SHALL update counts in the other group. Sort SHALL use the up and down arrows. Offer Impact with 🚀 by default and Newest
with the clock icon.

#### Scenario: Combine filters

- **WHEN** a reader selects Open with two issue types
- **THEN** show open or reopened issues of either type, page from the first match and preserve the filters when sorting

### Requirement: Independent checks preserve confirmed inspection findings

An inspection SHALL keep verified work after an isolated request failure, an incomplete confirmation or a skipped
recheck. A finished read SHALL become the baseline even if one of these checks is missing, as `inspection-read-planning`
rules. A cancelled attempt, failed storage or provider outage with no spend, usable work or verified reports SHALL NOT
produce a clean report. Any paid work SHALL yield a report even when no issue was confirmed.

#### Scenario: One recheck fails

- **WHEN** the provider returns a server error for one recheck after retries
- **THEN** preserve the issue's status, evaluate the next issue and record a partial read

#### Scenario: Invalid guidance

- **WHEN** one new report lacks a usable confirmation and another receives valid fix guidance
- **THEN** publish only the confirmed report and count both paid responses against the budget

#### Scenario: Preliminary checks fail

- **WHEN** preliminary hints cannot be produced from the approved selection
- **THEN** continue the model read on that selection and mark the read partial

#### Scenario: Optional context is missing

- **WHEN** the homepage or README is unavailable
- **THEN** retain the other permitted context sources under the existing URL rules

### Requirement: Security uses its own closed finding types

The `security` kind SHALL accept only its 26 finding types, each mapped to one of its six subjects. The finding pass
SHALL refuse a Security report under another kind's type and refuse a Security type in another kind's report.

#### Scenario: A Security type in a Quality report

- **WHEN** a Quality report names `queryInjection`
- **THEN** refuse the report and store nothing

#### Scenario: A Quality type in a Security report

- **WHEN** a Security report names `duplicateLogic`
- **THEN** refuse the report and store nothing

### Requirement: A Security inspection's findings are found on the Security aliases

Security SHALL call `health-inspection-security-full` for full reads, `health-inspection-security-incremental` for
incremental reads, `health-inspection-security` for the architecture read, accuracy checks, rechecks, fix guidance and
field notes, and `health-inspection-security-titles` for titles. Each alias SHALL name Claude Opus in
`litellm-config.yaml` with the shared efforts.

#### Scenario: A full read

- **WHEN** a full Security inspection reaches its finding stage
- **THEN** every finding pass call names `health-inspection-security-full` at high effort

#### Scenario: Titles

- **WHEN** a Security inspection writes finding titles
- **THEN** the call names `health-inspection-security-titles`, which runs Opus at low effort, never the shared Haiku
  titles alias

### Requirement: Security verifies the whole path

A Security static match SHALL be only an Inspection Finding candidate. Carl SHALL confirm the source, each hop and the
sink or missing check at real pinned paths, lines and symbols, and that no cited control already blocks it. An
incremental read SHALL recheck an outstanding weakness when its source, sink, control or route changed.

#### Scenario: A sink without a source

- **WHEN** a candidate flags `exec` called with a constant string
- **THEN** report nothing

#### Scenario: A control added elsewhere

- **WHEN** an incremental change adds an owner check to the route file that imports the handler of an open
  `missingAuthorization` issue
- **THEN** recheck the issue with the changed route file's lines beside the handler's, even though the handler file did
  not change

### Requirement: An incremental Security read reaches the controls on a changed path

An ordinary incremental Security read SHALL also select the files that its selected files import, within the allowance
the planner's neighbors use, and SHALL run a full read if they don't fit. A shared one SHALL ask the leads of each
direct neighbor again, whose request shows its route and its controls. A Security recheck on an incremental read SHALL
include up to four changed files that import the finding's file or that it imports.

#### Scenario: A changed helper behind a route

- **WHEN** an incremental change edits only a helper that a handler calls and a route file applies middleware to that
  handler
- **THEN** an ordinary read selects the helper, the handler, the route file and the middleware file
- **AND** a shared read asks the handler's leads again beside the lines of the route file

#### Scenario: A finding in an unchanged area

- **WHEN** neither a Security finding's file nor a direct caller or import of it changed since the last finished read
- **THEN** keep the finding's stored result with no model call

### Requirement: Carl ranks the entire Security list

Code SHALL order open and reopened Security issues by severity, on the hot path first, reopened first, distinct cited
sites descending and fingerprint ascending, with no model call. Persist the order for the full set, show the first 30
first across pages and use the same order for chapters and Export fix prompt.

#### Scenario: A critical issue after many lows

- **WHEN** a critical issue is reported after 450 low ones
- **THEN** rank it first and keep every issue reachable through filters and pages

#### Scenario: Stable ties

- **WHEN** two issues share severity, hot path, status and site count
- **THEN** their fingerprints break the tie in lists, chapters and exports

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

### Requirement: A session's record of reads counts only reads that ran and stays bounded

A file read SHALL count only once its tool call ran and returned no error, so a call of a turn cut off at its output
limit and a read that failed SHALL NOT count. A session's first message SHALL count the files in scope and the files
read, and name only the most recent reads and the next unread files, never every file read.

#### Scenario: A truncated turn holds a file read

- **WHEN** a turn is cut off at its output limit with a call that reads an unread file
- **THEN** that file SHALL stay unread

#### Scenario: A file read fails

- **WHEN** a call to read an unread file returns an error
- **THEN** that file SHALL stay unread

#### Scenario: A session restarts after reading 2,200 files

- **WHEN** a new conversation of a subject that has read 2,200 files starts
- **THEN** its first message SHALL say how many files are in scope and that 2,200 were read, and name only the last
  50 reads and the next 100 unread files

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

### Requirement: A subject that makes no progress is recorded as unfinished

A reminder after a final message and a restart after a refused, failed, or truncated turn SHALL each count as one
continuation. If a subject has three continuations in a row without reading a new file in its scope, the pass SHALL end
that subject, record it as unfinished, and start the next subject. A read of a file outside the scope or of a file
already read SHALL NOT count as progress.

#### Scenario: The model keeps ending without reading

- **GIVEN** a subject with unread files whose model has been told twice which files to read
- **WHEN** the model sends a third final message in a row without reading a new file in its scope
- **THEN** the subject SHALL end, be recorded as unfinished, and the next subject SHALL start

#### Scenario: A continuation that leads to new reads starts the count again

- **WHEN** the model reads a new file in its scope after a continuation and later sends another final message
- **THEN** that final message SHALL count as the first continuation in a row

### Requirement: A podcast episode's chapter list reads its chapters' Inspection Findings in one request

On the web, the chapter list of an inspection podcast episode SHALL read the Inspection Findings of its shown chapters
in one request to `GET /api/topics/:id/inspection-findings/by-id`, for a reader who may rate them. Each row SHALL show
its finding from that read. Rating or updating one finding SHALL read no other chapter's finding again. If the chapter
list's read fails, each shown row SHALL read its own finding.

#### Scenario: Thirty chapter rows read their findings in one request

- **GIVEN** an inspection podcast episode with 30 finding chapters
- **WHEN** a reader who may rate opens its expanded chapter list
- **THEN** the page sends one request for the 30 findings and no request for a single finding

#### Scenario: Rating one chapter's finding reads no other chapter's finding

- **GIVEN** a chapter list of 30 rows that has read its findings
- **WHEN** the reader rates one row's finding, or marks another row's finding fixed
- **THEN** the page sends only the rating or the update, and no row reads its finding again

#### Scenario: A failed read lets each row read its own finding

- **WHEN** the chapter list's read of its 30 findings fails
- **THEN** each of the 30 rows reads its own finding

#### Scenario: A read by ids returns only the Topic's findings that the reader may see

- **WHEN** a member reads two of the Topic's findings and a finding of another Topic by id
- **THEN** the response holds the two findings, each with the member's own thumbs, and leaves out the other Topic's
- **AND** a user who may not view the Topic gets not found, and a read that names no id, or more than 50, is rejected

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
- **AND** recheck it in the next Inspection

### Requirement: Field notes remember verified architecture

Performance field notes SHALL retain durable facts about model gateways, guardrails, worker placement, queue signals and release boundaries when supported by the Inspection. Respect existing access, correction, rejection and expiry rules. Treat previous notes as background only.

#### Scenario: An earlier note conflicts with current registration

- **WHEN** a previous note says two jobs share a worker and the current snapshot proves separate workers
- **THEN** the finder uses current evidence and the field notes pass retires the obsolete fact
- **AND** the new note describes the architecture without restating an issue, score, secret or recommendation

### Requirement: A reader can lose part of a snapshot

For each kind, the reader SHALL retry transient failures, narrow a failing batch to isolate bad files and continue over readable material. Retain working context and skip failed static checks. Mark affected scope and reason. Validate every reported issue under the same evidence rules.

#### Scenario: One file crashes the reader

- **WHEN** one input repeatedly kills its batch
- **THEN** read the surviving files in smaller groups, isolate the unread file and mark the report partial

#### Scenario: Static candidates fail

- **WHEN** a preliminary check fails after retries
- **THEN** continue on readable files without its hints, retain verified reports and record incomplete analysis

#### Scenario: Context is unavailable

- **WHEN** one context source or the whole context activity fails
- **THEN** keep usable context, record the gap and proceed within the selected scope

### Requirement: Failed work cannot erase accepted reports

Retry transient model, tool, turn, session and subject failures within the existing deadlines, spend and continuation limits. On exhaustion the pass SHALL preserve accepted reports, name the unfinished work and cause, and continue independent subjects. Stop further paid work on withdrawal of access, cancellation or an unresolved payer hold.

#### Scenario: A tool fails after accepting an issue

- **WHEN** a later call or tool fails repeatedly in the same subject
- **THEN** retain the verified issue once and start the next eligible subject

#### Scenario: A combined read breaks

- **WHEN** a session cannot finish its multiple subjects
- **THEN** record what remains unread and continue independently where time and Budget allow

#### Scenario: An activity cannot return

- **WHEN** the last attempt fails, the stage times out or the heartbeat expires
- **THEN** recover live or durable reports, including valid checkpoint data, mark missed work and proceed to publication

### Requirement: Every accepted report is durable immediately

The pass SHALL persist each verified Inspection Finding in Postgres in the transaction charging its step before acknowledging it. The published report SHALL use those private records. A retry, resume or eligible rerun SHALL reconcile finished steps and reuse their findings once. Never depend exclusively on a checkpoint.

#### Scenario: A process dies after reporting

- **WHEN** the worker crashes immediately after accepting three reports and all checkpoints are lost
- **THEN** the report still contains the three accepted issues once and charges each completed step once

#### Scenario: A turn reports several issues

- **WHEN** two valid reports belong to one paid step
- **THEN** both become durable with the single step charge and neither appears publicly before publication

#### Scenario: A fingerprint repeats

- **WHEN** a resumed pass reports a previously recorded issue
- **THEN** merge verified evidence without a second issue or a second charge for the original step

### Requirement: A checkpoint is a background resume cache

Ordinary checkpoint saves SHALL start at most once every 30 seconds. The pass SHALL continue while a save retries. Per key, allow one write in flight and only the newest unsent revision. Charge each step before queuing its save. Await the final revision with bounded storage retries at pass exit. A failed upload SHALL log a sanitized Sentry warning, leave progress intact and allow the next save.

#### Scenario: The next save uses the latest revision

- **WHEN** one save starts and five steps complete over the next 29 seconds
- **THEN** no ordinary save starts in those 29 seconds
- **AND** at the next eligible instant send only the latest revision once the writer is free

#### Scenario: Shutdown with a pending save

- **WHEN** a worker begins shutdown within the ordinary interval
- **THEN** flush the newest checkpoint within the worker shutdown grace period and reschedule without spending an attempt
- **AND** if the flush fails, resume from the latest committed work without another charge

#### Scenario: Slow storage

- **WHEN** step 10 is uploading while steps 11 and 12 complete
- **THEN** both steps advance and charge once before the upload finishes
- **AND** send 12 next and never send 11 or overlap writes

#### Scenario: Final flush

- **WHEN** the pass ends with a newer revision pending
- **THEN** bypass the ordinary interval, wait for the active save and then the newest save through success or bounded failure

#### Scenario: Permanent upload failures

- **WHEN** every checkpoint upload exhausts retries
- **THEN** warn on each failed save, attempt later revisions, and publish the complete verified result without a coverage gap caused solely by cache loss

#### Scenario: An old writer wakes up

- **WHEN** a timed-out attempt finishes after its replacement
- **THEN** it cannot replace the newer recovery point

### Requirement: Later stages receive bounded results independently of checkpoint availability

The finding activity SHALL return enough durable progress and result references for architecture, rechecks, comparison and field notes to read all applicable evidence from private Postgres result pages without any R2 access for evidence. Preserve stage results through worker loss. Fit every payload within Temporal limits and keep repository content and prompts out of workflow history.

#### Scenario: A report exceeds a single payload

- **WHEN** verified reports exceed the activity payload allowance and the cache is unavailable
- **THEN** all later stages can retrieve the complete authorized evidence without truncating it or exposing it in history

#### Scenario: The architecture read fails

- **WHEN** architecture retries are exhausted after valid findings
- **THEN** record the skipped read and continue rechecks and publication without invented architecture

### Requirement: A missed comparison does not block publication

After bounded comparison retries the Inspection SHALL write verified reports once without comparison. Preserve concurrent actions and dismissals, retain unjudged statuses, and mark missing comparisons. Use the same publication guard as normal comparison.

#### Scenario: The prior report is unreadable

- **WHEN** comparison cannot load prior evidence
- **THEN** publish verified issues and the omission, leave earlier unreported issues unchanged and show no invented counts

#### Scenario: A late successful retry

- **WHEN** a retry follows a committed fallback
- **THEN** change no status, write no duplicate issue or event and send no duplicate email

### Requirement: Owner retries can resume compatible interrupted work

An owner retry, including Full in the Inspect dialog, after failure or error-partial publication SHALL reuse compatible
progress only within the same Topic, repository, kind, commit and selection, and under the same versions of the scopes,
the file rules and the source reader. Another version of a scanner SHALL keep the progress, because the new Inspection
runs the scanners again. Validate predecessor identity, access and the kind of payer, the platform or an own key.
Another person may have paid for the predecessor, but no Inspection SHALL go on with one from before a takeover. Record
once what the earlier Inspections spent. Count and charge only the new steps, under the new Inspection's own limits. A
full read SHALL be continued on its own commit for seven days after its start, even if the branch has a newer commit, if
it failed, if its report has a gap for an error or a provider outage, or if the only gap is `recheck`, for missed checks
of its findings. A report whose read became the baseline is not continued: the next Inspection reads the newest commit
and makes the missed checks. A start that ended before its first saved step SHALL NOT hide the read before it. The new
Inspection SHALL make each second check that has no saved answer and SHALL use a saved answer to the same request again
without a charge. Its report SHALL have the gap for missing fix guidance only if one of these checks still gives none.

#### Scenario: Full with a pre-change checkpoint

- **WHEN** Full follows a failed Performance read at `215ebd3` and the old checkpoint names that Inspection and matches
  Topic, kind, commit and module paths
- **THEN** resume its messages and verified findings without requiring new metadata or recharging completed work
- **AND** reject any mismatch even for the same repository

#### Scenario: Same selection

- **WHEN** an owner retries at the same commit after an error with completed and unfinished subjects
- **THEN** load this predecessor’s private Postgres findings and compatible checkpoint, reconcile paid steps and retry
  only unfinished work

#### Scenario: Another person goes on with it

- **GIVEN** an interrupted full read with 30 saved steps that the owner paid for
- **WHEN** a teammate starts a full Inspection on the platform's models
- **THEN** go on after step 30, and charge the teammate only for the new steps

#### Scenario: A release raises the version of a scanner

- **GIVEN** a Code Quality read that an error ended between its verdicts, and a release that changes only the Cleanup
  scanner
- **WHEN** the owner starts a full read within seven days
- **THEN** continue it on its commit and run the scanners again
- **AND** judge only the leads that are new or have other evidence

#### Scenario: A release changes which files are read or how they are parsed

- **WHEN** the scopes, the file rules or the source reader of the interrupted read had another version
- **THEN** read the newest commit without the saved progress

#### Scenario: No checkpoint survives the rerun

- **WHEN** an owner retries eligible failed work with stored findings and no checkpoint
- **THEN** include those findings once and skip completed steps without adding their cost to the new row

#### Scenario: A different Topic or selection

- **WHEN** a matching repository is inspected in another Topic, the kind, the model or the selection changes, or the
  owner's own key pays in place of the platform or the other way round
- **THEN** start independently without using earlier messages, findings or charges

#### Scenario: Ineligible endings

- **WHEN** the predecessor completed the selected read and its checks, stopped at Budget or was stopped by hand
- **THEN** do not resume that predecessor on a new Inspection

#### Scenario: A checkpoint lacks an Inspection ID

- **WHEN** a new Inspection encounters a nameless or unrelated checkpoint
- **THEN** treat it as absent and never import its contents

#### Scenario: A chain of retries

- **WHEN** two eligible retries follow a 2300-cent pass and the first adds 400 cents
- **THEN** the second starts with nothing spent under its own limits, and records the 2700 cents of both

#### Scenario: A continued Inspection reaches its own limit

- **GIVEN** an Inspection that continues one that spent $469, with a finding limit of $136
- **WHEN** it has spent its own $136 with work left
- **THEN** publish what is there with the gap for the Budget, and let the next start read the newest commit

#### Scenario: The branch moved on after the interruption

- **GIVEN** a full read that ended with an error after 2,046 saved steps, and a branch with ten newer commits
- **WHEN** the owner starts a full read within seven days
- **THEN** continue on the interrupted read's commit, keep its verdicts and issues, and ask only what is still open

#### Scenario: The branch moved on after another ending

- **WHEN** the read before finished with all its checks, was stopped, reached its Budget, was incremental, became the
  baseline, has a gap for something else and none for an error or an outage, or started more than seven days ago
- **THEN** read the newest commit

#### Scenario: A failed start comes in between

- **GIVEN** an interrupted full read with saved steps, and a later start that failed or was stopped before it saved its
  first step
- **WHEN** the owner starts a full read again
- **THEN** continue the interrupted read

#### Scenario: The interrupted read has a request that cannot be closed

- **WHEN** a request on the owner's own key is still open, or the last lost response that an Inspection allows
- **THEN** read the newest commit, because such a request blocks every later one of its chain

#### Scenario: An outage after the read was finished

- **GIVEN** a full read that finished every area and became the baseline, and a provider outage during its checks
- **WHEN** the owner starts a full read after newer commits
- **THEN** read the newest commit instead of the interrupted one

#### Scenario: A finished read misses only checks of its findings and stored no baseline

- **GIVEN** a full read that judged all 1,658 leads and stored no baseline, a report whose only gap is `recheck` with 94
  second checks missing, and a branch with newer commits
- **WHEN** the owner starts a full read within seven days
- **THEN** continue on its commit, judge no lead again, make the 94 second checks and store the read as the baseline
- **AND** leave each area without files ungraded, as the report before did

#### Scenario: A second check got no answer

- **GIVEN** an interrupted Inspection that got no answer for one of its second checks
- **WHEN** the next Inspection continues it and that check gives fix guidance
- **THEN** its report SHALL have no gap for missing fix guidance

#### Scenario: A second check was answered without fix guidance

- **GIVEN** an interrupted Inspection with one second check that was answered without fix guidance and four that got no
  answer
- **WHEN** the next Inspection continues it
- **THEN** send and charge only those four, and report the gap for missing fix guidance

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

### Requirement: A pass that a new reader version interrupts ends with a report

A finding pass that a worker stop leaves unfinished SHALL end with a report if the next worker runs another map or
rules version.

#### Scenario: Continue paid work across a reader update

- **WHEN** the next worker resumes an unfinished finding pass
- **THEN** A full read SHALL continue from its checkpoint.
- **AND** An incremental read whose baseline has an earlier map
  version SHALL finish its finding pass on the selection it pinned, publish its report with a gap that says the earlier
  read could not be compared, and leave the Topic's next Inspection a full read.
- **AND** An incremental read that pinned no
  selection before the deploy SHALL continue with a full read for reason `baseline`.
- **AND** No stored paid step SHALL be paid for again.

#### Scenario: A full read crosses the deploy

- **GIVEN** a full read stopped at step 40 with 900 cents spent under the earlier policy key
- **WHEN** a worker with a new map and rules version takes it over
- **THEN** it resumes at step 40 on the files it committed and the subject scopes it froze, with 900 cents spent
- **AND** the report is complete and each step is charged once
- **AND** its read evidence records the policy key that the pass started under

#### Scenario: An incremental read crosses the deploy

- **GIVEN** an incremental read with a verified finding, one finished subject, a pinned selection and a version 1
  baseline
- **WHEN** a worker with map version 2 takes it over
- **THEN** it finishes the other subjects on the pinned files and charges each stored step once
- **AND** it publishes one report with that finding and every subject graded
- **AND** the report records a gap that says the earlier read could not be compared
- **AND** the Topic keeps its baseline, and its next Inspection is a full read

#### Scenario: No paid step yet

- **WHEN** the deploy interrupts an incremental read before any attempt pinned its selection
- **THEN** the worker binds the full plan with reason `baseline` before its first finding step
- **AND** it reads every applicable subject, charges each step once and publishes its report

#### Scenario: A Tech Stack ranking was already paid for

- **GIVEN** a checkpoint that holds a paid ranking of package changes
- **WHEN** the new rules change the call sites that the ranking was scored on
- **THEN** the report keeps the verified order with no second ranking call

### Requirement: An issue reported in two subjects counts once

Every Inspection kind SHALL merge reports across subjects and primary files when their original citations overlap and their mechanisms describe the same discrepancy. Prefer higher verified severity, then impact, then direct code evidence. Retain the citations and related subjects. Count and grade the issue once, including on recovery. The pass SHALL record both locations and why overlapping reports stayed separate.

#### Scenario: The code and the glossary disagree about rounding

- **WHEN** Naming and comments and Agent readiness both cite the same omitted rounding step
- **THEN** the report shows one issue and one Fix Prompt with the second subject listed on the issue
- **AND** another issue on the same line with a different mechanism stays separate with a stored reason

#### Scenario: The guide and the code use different primary files

- **WHEN** the code report cites a numbered guide line and the guide report verifies that line
- **AND** both explain the same rule, symbol and worked conversion
- **THEN** keep one issue and both original sites
- **AND** never use a citation inherited from a merged report to match a third issue

### Requirement: Verification preserves the evidence for shared workers

Performance SHALL check a selected dispatch with a known duration and shared capacity against its registration, caller and deployment controls. An incremental recheck SHALL consider a selected static dispatch with no open issue. The static observation alone SHALL NOT create a finding.

#### Scenario: A watch changes beside an unchanged shared worker

- **WHEN** an incremental selection includes a neighboring dispatch which the previous read missed
- **THEN** verify its full pinned evidence, keep the original selection and require confirmation before reporting
- **AND** never repeat a saved decision or convert an isolated queue into a shared one

#### Scenario: An Inspection had no allowance for its dispatches

- **GIVEN** a finished incremental read that neither reported nor rejected one of its selected dispatches
- **WHEN** the next Inspection selects other files
- **THEN** it SHALL add that dispatch's file to its own selection and verify the dispatch

### Requirement: A partial read records its reason

A partial report and its fixture result SHALL record a nonempty list of coverage gaps even after all subjects finished.

#### Scenario: An earlier issue cannot be confirmed

- **WHEN** the finder finishes and a recheck has no usable decision
- **THEN** keep the earlier issue open and record an earlier recheck gap separately from architecture and guidance

### Requirement: A negative judgment cites the pinned evidence

Verification, guidance and rechecks SHALL retain a short reason and the proposed file and line for each rejected or removed finding. Guidance and model rechecks SHALL use Fable for Performance, Quality and Tech Stack and Opus for Security. An independent writing task MAY use another model only when it cannot remove an issue.

#### Scenario: The code contradicts a locally verified finding

- **WHEN** a judgment explains a contradiction and quotes the exact line of code in the pinned evidence it received
- **THEN** the read may remove the finding and SHALL save the stage, outcome, reason, finding location and contradiction location

#### Scenario: Guidance disputes an issue without a valid citation

- **WHEN** a negative judgment gives no contradiction, quotes a stale line or cites evidence outside the supplied context
- **THEN** keep the verified issue and record the doubt
- **AND** require independent confirmation before admitting any previously unverified static candidate

#### Scenario: A different deployment answers a recheck

- **WHEN** the served model cannot make the decision for this kind
- **THEN** disregard the judgment, preserve the prior issue and account for the call

### Requirement: Verification preserves qualifying evidence

Verification SHALL normalize qualifying naming reports to `<module>` for the module containing their cited lines. Each evidence kind SHALL retain its distinct-site minimum. For every kind, verification SHALL clamp a trailing end beyond the file only when the remaining citation matches pinned text. The private result SHALL record the correction.

#### Scenario: The reviewer names a function in a group

- **WHEN** the reviewer names a function and cites three distinct ordinary examples in one module
- **THEN** accept the group under the same module fingerprint as an explicit `<module>` report

#### Scenario: A group cannot be formed

- **WHEN** a citation falls outside the module or evidence is missing
- **THEN** identify the outside paths, missing or blank lines, absent evidence kind or distinct site shortfall

#### Scenario: Only the submitted end overruns the file

- **WHEN** a three-line file supports the cited text and focus of a range from line 1 to line 4
- **THEN** store lines 1 through 3 and record the submitted and corrected ends
- **AND** reject an invalid start, focus, width, symbol boundary or text mismatch on a primary or supporting site

### Requirement: Opus attempts preserve findings and identify the serving model

The Inspection SHALL record the model and charge of each attempt, preserve verified evidence when a response cannot be used and keep fallback on the original payer and provider.

#### Scenario: A locked output fails twice
- **WHEN** Opus 5.6 returns a schema enforcement stop or its Bedrock 400 equivalent
- **THEN** retry once before calling 5.5 and never consume an incomplete answer

#### Scenario: Security or cybersecurity content receives a refusal
- **WHEN** a defensive Security read or a cybersecurity check receives a cyber refusal on 5.6, including a Security refusal without a category
- **THEN** repeat that call on 5.5 with the original safeguards and no automatic 4.8 route

#### Scenario: The owner's key cannot meet the retention requirement
- **WHEN** a customer provider rejects 5.6 for data retention
- **THEN** keep that Inspection on verified 5.5 after a resume, explain it in the report and leave the account unchanged

### Requirement: Cited Rust lines are checked with Rust's syntax

A Performance finding that needs control evidence SHALL focus on a call, a registration or a release instruction and
never on a bare function declaration, in Rust as in the other languages. A cited line SHALL count as a worker if its
text registers one or if the source reader found one there.

#### Scenario: A Rust worker behind a release

- **WHEN** a finding cites a release instruction and a Rust line where the source reader found a worker
- **THEN** the finding keeps that line as the worker whose history moves to the release

#### Scenario: A declaration as the focus

- **WHEN** a report focuses on `pub async fn archive(storage: Storage) -> Result<(), Error> {`
- **THEN** the report is refused with the reason to focus on the actual call

#### Scenario: A module-level citation

- **WHEN** a citation runs past the end of its file and its focus line shares only `use`, `pub` or another word of
  Rust's syntax with its explanation
- **THEN** the report is refused, because no word of the explanation is about that line

### Requirement: A subject with many leads keeps the strongest

If a Performance or Security subject has more than 100 candidates, the finder's prompt SHALL hold 100 of them.

#### Scenario: Order the candidates for the finder

- **WHEN** the finder selects candidates for a subject
- **THEN** For
  Performance the ones in files that a route reaches SHALL come first, then `loopQuery`.
- **AND** For Security the ones in
  production code SHALL come before those in tests, then the ones with request data, and the checks SHALL take turns.
- **AND** Among equal ones each file SHALL show its first candidate of a check before another shows its second.
- **AND** Up to 100
  candidates SHALL keep the reader's order.
- **AND** All Performance candidates SHALL count for incremental planning.

#### Scenario: More than 100 candidates

- **GIVEN** the database subject has 400 candidates, and 150 of them are in one file that no route reaches
- **WHEN** the finder starts the subject
- **THEN** its prompt holds 100 candidates, and those in files that a route reaches come first
- **AND** no file shows a second candidate of a check before each equal file shows its first

#### Scenario: More than 100 Security candidates

- **GIVEN** the injection subject has 300 `rawHtml` candidates and 80 `rawQuery` candidates, 5 of them with request data
- **WHEN** the finder starts the subject
- **THEN** its prompt holds 50 candidates of each check
- **AND** the 5 with request data are the first `rawQuery` candidates

#### Scenario: Files full of secrets

- **GIVEN** three files hold 1,000 secret-shaped values each, and a fourth file holds one
- **WHEN** the finder starts the secrets subject
- **THEN** its prompt lists the value of the fourth file

#### Scenario: Up to 100 candidates

- **WHEN** a subject has 100 candidates
- **THEN** its prompt lists all of them in the order of their paths and lines

#### Scenario: Security candidates in tests

- **GIVEN** the injection subject has 100 candidates in tests, all with request data, and 2 in production code
- **WHEN** the finder starts the subject
- **THEN** its prompt starts with the 2 candidates in production code

### Requirement: A lead names the query that a called method runs

If a candidate marks a call whose query is in the called method, the finder's prompt SHALL name the path and the line of
the query. It SHALL name them only if the session can read that file and the pass read that line. A candidate with no
such query SHALL hold neither field.

#### Scenario: A query that the session can read

- **WHEN** a loop in `InvoiceReport.php` calls `find` of `CustomerRepository.php`, and the session can read both files
- **THEN** the lead has the line of the call and names `CustomerRepository.php` with the line of the query

#### Scenario: A query outside the session

- **WHEN** the session cannot read the file with the query
- **THEN** the lead keeps its own path and line and names no query

### Requirement: Cited PHP lines are checked with PHP's syntax

A Performance finding that needs control evidence SHALL focus on a call, a registration or a release instruction and
never on a bare declaration, in PHP as in the other languages. A line that starts with `#[` SHALL count as an attribute
and never as a comment. A cited line SHALL count as a worker if its text registers one or if the source reader found one
there.

#### Scenario: A worker behind an attribute

- **WHEN** a finding cites a release instruction and the line `#[AsMessageHandler]` of a Messenger handler
- **THEN** the finding keeps that line as the worker whose history moves to the release

#### Scenario: A declaration as the focus

- **WHEN** a report focuses on `public function handle(OrderMailer $mailer): void`, with or without a comment after it
- **THEN** the report is refused with the reason to focus on the actual call

#### Scenario: A method under each form of its name

- **WHEN** reports name one method as `App\Services\OrderService::total`, `OrderService->total` and `total`
- **THEN** each report finds the method, and all of them are one stored finding

#### Scenario: A comment as the focus

- **WHEN** a report focuses on `# send the reminder` or `// send the reminder`
- **THEN** the report is refused, because the line holds no code

#### Scenario: A module-level citation

- **WHEN** a citation runs past the end of its file and its focus line shares only `use`, `public` or another word of
  PHP's syntax with its explanation
- **THEN** the report is refused, because no word of the explanation is about that line

### Requirement: Multi-step finding passes retain tools, evidence and usage

Each platform candidate SHALL support a multi-step finding pass through the pinned proxy. The pass must preserve tool definitions, call and result identities, reasoning continuity, the role’s effort, strict schemas, prompt caching and measured usage. Retain only safe public model identifiers and the source of each identity.

#### Scenario: A reader requests more evidence

- **WHEN** a fixture uses a tool, returns its fenced result and calls another tool before reporting an issue
- **THEN** accept the next valid call, validate its arguments and final structured result and reject malformed data
- **AND** carry required reasoning state without storing raw reasoning, prompt text, private paths or provider credentials in receipts or telemetry
- **AND** show a reused prefix with cache usage, distinct input and output counts and a settled charge for each attempt

#### Scenario: The gateway returns a model identity

- **WHEN** a call names a public deployment of Gemini, Grok, GLM or Astra
- **THEN** retain the exact public model and distinguish a returned ID from a proven proxy deployment or configuration
- **AND** reject unknown account paths, private deployment names, URLs and credential-shaped values

#### Scenario: Decisions stay independent of the discovery provider

- **WHEN** a platform Performance, Quality or Tech Stack Inspection uses a non-Anthropic reader
- **THEN** that reader handles discovery, applicable architecture and package ranking, while Anthropic receives the cited evidence for Fable guidance and rechecks
- **AND** customer calls remain on their tested grant and Security stays on Opus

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

### Requirement: Cited Ruby lines are checked with Ruby's syntax

A Performance finding that needs control evidence SHALL focus on a call, a registration or a release instruction and
never on a bare declaration, in Ruby as in the other languages. A line that starts with `#` SHALL count as a comment. A
class line that registers a worker SHALL count as a worker. A Ruby method SHALL be found under each form of its name.

#### Scenario: A worker in a class line

- **WHEN** a finding cites a release instruction and the line `class ReceiptJob < ApplicationJob` or
  `include Sidekiq::Job`
- **THEN** the finding keeps that line as the worker whose history moves to the release

#### Scenario: A declaration as the focus

- **WHEN** a report focuses on `def index`, `module Billing`, `private` or `end`
- **THEN** the report is refused with the reason to focus on the actual call

#### Scenario: A method under each form of its name

- **WHEN** reports name one method as `Billing::InvoiceTotals#total`, `InvoiceTotals.total`, `#total` and `total`
- **THEN** each report finds the method, and all of them are one stored finding

#### Scenario: A line of a template

- **WHEN** a report focuses on `<%= rental.customer.name %>` in line 6 of an ERB template
- **THEN** the report is accepted, because the line holds a call
- **AND** a line with only `<% end %>` or `<%# note %>` is refused

#### Scenario: A module-level citation

- **WHEN** a citation runs past the end of its file and its focus line shares only `end`, `do`, `module` or another word
  of Ruby's syntax with its explanation
- **THEN** the report is refused, because no word of the explanation is about that line

### Requirement: A Security Inspection Finding owns private test evidence

The Inspection SHALL encrypt expected behavior, its form, proof test result and supporting references with the Inspection Finding. It SHALL refresh expected behavior with guidance and invalidate stale results on replacement or reopening. A read SHALL never prepare or change this evidence.

#### Scenario: A changed fix or a retry

- **WHEN** a new judgment replaces the guidance
- **THEN** save its matching expected behavior and form together, clear superseded evidence and recover the same pair on retry without another charge

#### Scenario: Private reads

- **WHEN** a Topic reader receives an issue's fix or an authorized coding agent receives its Fix Prompt
- **THEN** include available expected behavior, test form and result on the corresponding API and MCP responses, including issue updates
- **AND** keep the extra Fix Prompt permission and exclude internal references, excerpts and model reasoning

#### Scenario: No access

- **WHEN** a visitor, nonmember or caller bound to a different Topic requests evidence
- **THEN** disclose none of the fields or counts through any read, cache, export or tool

### Requirement: An absent Security recheck reads proof tests once

For an issue with expected behavior, the same Security Opus recheck SHALL assess assertions per case when the weakness is absent. Use masked snapshot tests containing the exact sentence, or only if none match, tests directly linked to the issue's file by the repository map. Bound test evidence like recheck neighbors. Carl SHALL never execute tests. Test evidence SHALL NOT decide the mechanism, status, severity or score.

#### Scenario: Several tests mention the name

- **WHEN** more than four tests match in different files
- **THEN** send deterministic excerpts from at most four test files with at most 200 lines per file and keep existing mechanism evidence intact

#### Scenario: Every case is asserted

- **WHEN** the existing comparison accepts a model's absent judgment and cited tests exercise the affected behavior and check every required outcome
- **THEN** set fixed and record all cases asserted

#### Scenario: Only part is asserted

- **WHEN** the same judgment has support for a proper nonempty subset
- **THEN** set fixed and record some cases asserted, naming the missing cases from the stored list

#### Scenario: A weakened test or no test

- **WHEN** the judgment establishes absence but no candidate asserts a required outcome, even if a test name matches
- **THEN** set fixed and record no proof test

#### Scenario: Independent decisions

- **WHEN** code confirms a removal without a model, or a valid absent judgment lacks usable proof output
- **THEN** apply the original comparison without a proof result
- **AND** never award a result for a present, uncertain, unsupported or incomplete mechanism judgment

### Requirement: Later Security Inspections check credited tests locally

Each later Security Inspection SHALL compare the cited test path, actual name or label and whitespace-normalized digest. An unchanged linked test keeps its credit even without the sentence. Confirmed removal SHALL set no proof test without a model call.

#### Scenario: Disabled proof tests

- **WHEN** a test is disabled directly or by a visible skipped suite
- **THEN** give it no credit on first judgment or later checks and include contiguous decorators, annotations and attributes in the comparison

#### Scenario: A test moves

- **WHEN** the original file is gone and exactly one matching test remains in another test file in the snapshot
- **THEN** update the private location and keep its credit without a model call

#### Scenario: Changed assertions

- **WHEN** a credited test changes
- **THEN** clear its judgment and reassess just that test on Opus within the same Inspection’s guidance allowance without changing status
- **AND** suppress the mark while unjudged and remove credit for weakened assertions

#### Scenario: An incomplete selection

- **WHEN** a test still exists in the tree but its content was unavailable
- **THEN** do not infer removal from missing evidence

### Requirement: Only complete proof tests earn a mark

Web and mobile SHALL show one accessible “Proof test covers every case” mark on a fixed issue's row and popup only when every case was asserted. Both SHALL stay silent otherwise.

#### Scenario: Partial or missing coverage

- **WHEN** an issue has some cases asserted, no proof test, an unknown result or any status other than fixed
- **THEN** omit the mark, warning, dialog and placeholder on both clients

### Requirement: Subject sessions check linked map evidence

Carl SHALL prioritize real operations and related selected locations without allowing static evidence to create or dismiss a finding by itself. Existing models and subject coverage SHALL remain available.

#### Scenario: An operation and its evidence live in different files
- **WHEN** a selected operation links to another implementation, a binding guide, a consumer, a model control or the request it repeats
- **THEN** give the owning subject the relevant locations within its permitted scope
- **AND** keep unrelated lookalikes, queue producers and single-row lookups out of those checks
- **AND** preserve dispatch rechecks, prompt limits and ordinary reading of the selection

### Requirement: Naming and negative decisions cite visible evidence

Carl SHALL check the cited sites against the source the session saw. A valid rejection SHALL survive an explanation longer than 480 characters.

#### Scenario: An accurate comment or too few naming examples
- **WHEN** a comment accurately restates the operation or a complete file cannot provide the required ordinary examples
- **THEN** retain the reason and visible lines for the rejection
- **AND** keep the minimum of three ordinary examples, two breaches of a written naming rule, or one contradiction or unexplained non-obvious choice

#### Scenario: The evidence was not available
- **WHEN** a proposed decision depends on a blank, out-of-scope or unseen line
- **THEN** refuse the unsupported decision without counting the missing evidence as proof of absence

### Requirement: Judge evidence once for each repair

Carl SHALL apply the full verdict rules, include nearby callers and mapped deployment controls, and allow one follow-up on exact masked lines. Require visible citations for a rejection. Merge only verified reports needing the same change, including across subjects, before writing independent guidance.

#### Scenario: Two subjects identify the same repair
- **WHEN** two supported reports need the same change at the same operation
- **THEN** retain all cited sites and write guidance once
- **AND** keep a distinct repair at the same function separate

#### Scenario: A lead needs more evidence
- **WHEN** a lead remains open after the bounded follow-up
- **THEN** continue in a checkpointed session with the existing scoped read tools until the lead is decided, the pass is
  stopped or the session ends without progress
- **AND** include its usage and accept only verified reports or rejections with visible lines

### Requirement: Judge installed behavior independently
Keep ordinary rechecks. Save the ordinary result first. One subsequent entry review SHALL consider the applicable entries alongside those files’ leads and issues on either path. It may reopen rejected leads without repeating the finder. Entries SHALL never suppress a lead, justify closure, reduce severity or displace ordinary work. Only verified evidence can add an issue or sharpen its fix.

#### Scenario: A version trap with a real issue
- **WHEN** an earlier release allows a call that returns an empty answer body in `partner-api/src/routes/partners.ts`
- **THEN** still report the empty answer at its independent severity and make no claim that the installed release breaks the call

#### Scenario: Matching and missing notes
- **WHEN** the same installed package is used by two selected files, one without a note
- **THEN** review both files with their matched entries after the ordinary result and use facts only for the first
- **AND** never send unrelated workspace advice or migration entries to current judgments

#### Scenario: A Skill disappears
- **WHEN** a prior finding's entry is retired or absent on the next read
- **THEN** require the ordinary evidence of a fix before closing it and preserve its prior attribution while that finding stands

### Requirement: Swift findings need verifiable evidence
A Swift finding SHALL cite the relevant pinned symbol and operation. A declaration or a comment alone SHALL NOT prove a call. Every step that can remove a verified finding SHALL use the kind's finding model and cite a concrete contradiction visible in the pinned code. Otherwise the finding SHALL stay.

#### Scenario: Similar overloads
- **WHEN** an alleged safeguard occurs only on another overload, in an unrelated extension or in an example
- **THEN** the original finding survives and its Fix Prompt remains available

#### Scenario: A genuine contradiction
- **WHEN** the kind's finding model cites a visible guard that covers the same caller and implementation
- **THEN** verification can accept the rejection with those lines and its consulted evidence

### Requirement: Swift discovery proves its own coverage
Every planted Swift issue SHALL receive a matching unhinted lead both alone and in a filled batch. Hinted results, linked evidence and ordinary finder checks SHALL be measured separately. A repeated miss SHALL trigger only a minimal framework-independent check under an existing name and a new measurement. A hinted hit SHALL NOT count as an unhinted hit.

#### Scenario: A caller supplies the only path
- **WHEN** a fixture exposes an issue only through a second file in the same target
- **THEN** the unhinted read identifies the local mechanism in both conditions, the map brings its caller to judgment and the paired read verifies the finding
- **AND** a similar clean path produces no verified finding

#### Scenario: A gap repeats
- **WHEN** the same planted issue lacks an unhinted lead in two independent completed attempts
- **THEN** record the misses and the check name, exercise matching and clean controls and repeat the affected suites
- **AND** keep an unmet unhinted bar visible even if hints restore delivery

### Requirement: Swift qualification preserves prior measurements
Qualification SHALL capture prior suite requests before implementation, compare complete requests after edits, retain identical results and run Swift and changed suites in full. Other languages' diagnostic unhinted reads SHALL run only after a shared read prompt change.

#### Scenario: A reservation exceeds the starting allowance
- **WHEN** the single $100 story ledger stops a run for cost
- **THEN** retain its receipts and continue on that ledger up to $200, reporting any remaining incomplete work

### Requirement: A correction names the rule that an answer failed

Carl SHALL name the failed rule and explain it briefly in every correction, in the one follow-up of a file's judgment
and in a tool session. The rule SHALL come from a closed list that covers every refusal of every kind. A tool session's
correction SHALL name every rule that the session has failed, the last one first.

#### Scenario: The range of a report is over 200 lines

- **WHEN** a Quality report cites lines 1 to 683 of a file
- **THEN** refuse it and name the limit of 200 lines in the correction
- **AND** accept the corrected report on lines 280 to 290

#### Scenario: A report cites lines that the model has not seen

- **WHEN** one related site of a report comes from a search result alone
- **THEN** name the field and the number of the line, without its path

#### Scenario: A field breaks the report schema

- **WHEN** a field is missing, too long or holds a value that the schema refuses
- **THEN** name the field and the problem, with the limit of a text or a list that is too long

#### Scenario: A session fails two rules in turn

- **WHEN** a report cites an unseen line and the next one has a range over 200 lines
- **THEN** name both rules in the correction after the second report

### Requirement: A correction holds no private text

A correction SHALL hold only rule names, the field names of the report schema, its limits and the numbers of lines that
exist in a permitted file. It SHALL never repeat the answer, the verifier's reason, a path, a symbol or an unknown key.

#### Scenario: A report holds private text

- **WHEN** a refused report holds text from the repository or the model in any of its fields
- **THEN** keep that text out of the correction, the usage and the logs

### Requirement: The verifier decides on every complete answer

Carl SHALL check every complete answer of a tool session, whatever the session answered before. An answer of a wrong
model, a refusal and a cut-off answer SHALL never settle a lead.

#### Scenario: A valid answer follows two equal refusals

- **WHEN** a model sends a valid report after two equal refusals without calling a tool
- **THEN** accept the report

#### Scenario: Another model answers

- **WHEN** a model that may not decide for the kind sends a valid report
- **THEN** refuse it and count it as a refused answer

### Requirement: A tool session without progress ends

After three refused answers in a row without new evidence a tool session SHALL start once more, in a fresh conversation
that shows the lines it has read. After three more it SHALL end. Every session SHALL end at its 30th response. New
evidence is a line, a folder, a search result or a map result that the session has not seen. The lead of an ended
session SHALL stay unresolved, never rejected.

#### Scenario: A model repeats one refused answer

- **WHEN** a model sends the same refused report six times and reads nothing in between
- **THEN** start the session again after the third report and end it after the sixth
- **AND** go on with the next lead

#### Scenario: A model reads new lines between refused answers

- **WHEN** a model reads new lines or gets a new search result between two refused answers
- **THEN** count its refused answers from zero
- **AND** still end the session at its 30th response

#### Scenario: A model reads the same lines again

- **WHEN** a model repeats a read or a search between its refused answers
- **THEN** go on counting

#### Scenario: A worker restarts during a session

- **WHEN** a worker restarts after the second refused answer
- **THEN** count the next refused answer as the third
- **AND** start at zero for a checkpoint of the version before, which has no count

#### Scenario: Too many sessions of a subject end

- **WHEN** seven of the hundred leads of a subject end without a verdict
- **THEN** report the subject as incomplete
- **AND** report it as read, with the gap, if only five of them do

#### Scenario: The next Inspection meets an ended lead

- **WHEN** the lead of an ended session is still due in the next Inspection
- **THEN** give it one more session

#### Scenario: The usage shows the ended sessions

- **WHEN** a session ends without a verdict
- **THEN** count it by the public model name and the last failed rule in the usage of the Inspection

### Requirement: A code fence around a whole answer is no failure

Carl SHALL read a verdict, a Skill review and a file note that one code fence encloses. The schemas and the verifiers
SHALL still decide on the content.

#### Scenario: A fence encloses the whole answer

- **WHEN** a model returns a valid JSON array inside one code fence
- **THEN** check it as if the fence were not there

#### Scenario: Text follows the JSON

- **WHEN** an answer holds text before or after its JSON
- **THEN** refuse the answer, because that text can take it back

### Requirement: Every untitled finding gets its turn for a title

The title step SHALL give each untitled finding of the Topic to the model once, oldest first, in batches of at most 100.
It SHALL save the titles of a batch before it asks for the next one, and SHALL stop after a batch that titles nothing. A
stopped read SHALL title its reports in the same way. A finding whose title fails its checks SHALL stay untitled until
the next Inspection.

#### Scenario: A full read leaves 250 findings untitled

- **WHEN** the title step starts and the title of one finding in the first batch fails its checks
- **THEN** three calls SHALL ask for 100, 100 and 50 titles, and 249 findings SHALL be titled

#### Scenario: A batch titles nothing

- **WHEN** no title of the second batch passes its checks
- **THEN** the step SHALL end without a third call and keep the titles of the first batch

#### Scenario: The step fails after its first batch

- **WHEN** the second call fails and the step starts again
- **THEN** the first 100 findings SHALL keep their titles, and the calls SHALL start with the next one

### Requirement: The stored verdicts share one list of their files

Every verdict on a lead SHALL keep the content hash of each file that it depends on, so that the next Inspection can
tell if it still holds. For a guide that the judge was shown in part, that is the hash of its first lines. For a file
that the request only named, it is the hash of no line. The saved position of a pass, its copy in object storage and the
evidence of a finished read SHALL store each of these files once for all verdicts. A restored verdict SHALL be equal to
the saved one.

#### Scenario: A Code Quality pass with many guides

- **GIVEN** 5,565 verdicts of which many depend on the same guides
- **WHEN** the pass saves its position
- **THEN** store each guide once for every content that a verdict depends on
- **AND** a worker that restores the position SHALL find the same files on every verdict

#### Scenario: A pass that started before the deploy

- **GIVEN** a stored position in which each verdict has its own files
- **WHEN** the new release goes on from it
- **THEN** keep every verdict with its files, ask none of their leads again and pay for none of them again
- **AND** the next save SHALL store each of the files once

#### Scenario: A rollback

- **GIVEN** a position that stores the files once
- **WHEN** an earlier release goes on from it
- **THEN** keep the outcome, the reason and the shown lines of every verdict, and ask none of their leads again in the
  same Inspection

#### Scenario: A verdict whose list is missing

- **WHEN** a restored verdict names a list that is not stored with it
- **THEN** keep its outcome in this Inspection, and ask its lead again in the next one

### Requirement: An absent answer closes a finding only after its subject was read to the end

A recheck asks a model about the stored problem alone. Only a pass that read the finding's subject to its end reports
what a partial fix left. So an absent answer of a model SHALL set `fixed` only if the Inspection's pass finished that
subject. Otherwise the finding SHALL keep its status. An `open` or `reopened` one SHALL count as still open, and a
`fixedUnverified` one SHALL be in no count.

#### Scenario: A stopped Inspection cannot close an issue

- **GIVEN** a stored `open` finding whose code was fixed in part, and an Inspection that stopped before it finished the
  finding's subject
- **WHEN** the recheck returns absent
- **THEN** the finding SHALL stay `open` and count as still open
- **AND** the next Inspection that finishes the subject SHALL close it, or report what is left under the same finding
  without a reopening

#### Scenario: A finding marked fixed in an unfinished subject

- **WHEN** the recheck of a `fixedUnverified` finding returns absent and its subject is unfinished
- **THEN** the finding SHALL stay `fixedUnverified` and be in none of the Inspection's counts

#### Scenario: The file is gone in an unfinished subject

- **WHEN** a stored finding's file is not in the commit's tree listing and its subject is unfinished
- **THEN** its status SHALL be `fixed` with no model call

### Requirement: One query is one issue

Two `unboundedQuery` findings SHALL be one issue if they report the same query: in its statement, or at a function that
calls it. The finding at the query SHALL be kept, and the other one SHALL be merged into it. The repository map of the
snapshot SHALL prove at most three calls from the merged finding's line to the query, and none of them passes a limit.
Two different queries in one function SHALL stay two issues.

#### Scenario: Three functions call one query without a limit

- **GIVEN** a query that reads every member of a team, and two functions that call its function without a limit
- **WHEN** an Inspection reports a finding at each of the three
- **THEN** the report SHALL show one issue at the query

#### Scenario: A caller passes a limit

- **WHEN** a function calls the query's function with an argument such as `limit` or `pageSize`
- **THEN** a finding at that function SHALL stay an issue of its own

#### Scenario: A function with two queries

- **WHEN** one function runs two queries without a limit and each has a finding
- **THEN** both SHALL stay issues of their own

#### Scenario: A caller cites a query of its own

- **WHEN** a finding at a caller also cites a query that no other finding reports
- **THEN** it SHALL stay an issue of its own

### Requirement: A merge joins new and stored findings

A merge SHALL join the findings that the Inspection reported and the stored ones that it did not report, if the lines of
a stored one have not changed. A dismissed finding at a query SHALL keep the functions that call it out of the report.
The kept finding SHALL get the higher severity and impact of the two, and the hot path of either, unless it is
dismissed. If the Inspection reported both, the kept one SHALL also hold the cited lines of both.

#### Scenario: The kept finding holds the lines of its callers

- **WHEN** an Inspection reports a `medium` finding at a query and a `high` one at a caller on the hot path
- **THEN** the finding at the query SHALL be `high`, on the hot path, and cite the caller's lines

#### Scenario: Stored findings of one query

- **GIVEN** two stored `open` findings of one query from earlier Inspections, with unchanged lines
- **WHEN** the next Inspection reports neither
- **THEN** the report SHALL count one of them as still open and none as fixed

#### Scenario: A person dismissed the query

- **GIVEN** a query whose finding is `dismissed`
- **WHEN** a later Inspection reports a function that calls the query, and does not report the query
- **THEN** the report SHALL show no issue for that function

#### Scenario: The Inspection reports a merged finding again

- **WHEN** an Inspection reports a stored finding again and merges it into the finding at its query
- **THEN** the stored finding SHALL need no recheck, unless a person marked it fixed

### Requirement: A merged finding is in no count and no list

A merged finding SHALL keep its row and its status. The counts, the score, the findings list, Fix all, the email, the
ranks, Carl's chat, the chapters and the podcast plan SHALL leave it out. It SHALL never count as fixed because of the
merge. If only the kept finding is fixed, the merged one SHALL count again as an issue of its own.

#### Scenario: The query gets a limit

- **GIVEN** a query with a finding, and a caller whose finding was merged into it
- **WHEN** the next Inspection finds both fixed
- **THEN** it SHALL count one fixed issue

#### Scenario: Only the query's finding is fixed

- **WHEN** an Inspection sets the kept finding to `fixed` and finds the mechanism of the merged one present
- **THEN** the merged finding SHALL count as still open and show in the list

### Requirement: A recheck calls the model only if the issue's evidence changed

After a finished read, the recheck of a stored issue SHALL call the model only if its file changed, a direct neighbor
changed or is gone, an import of its file now finds another file, its evidence digest differs, it has no second check, a
person marked it as fixed, or the last Inspection left it unverified. Any other issue SHALL keep its stored result. The
request SHALL call a file changed only if its content changed since that read.

#### Scenario: A changed README

- **GIVEN** an open issue whose evidence includes neither `README.md` nor the lockfile
- **WHEN** a commit changes only these two files in the root
- **THEN** keep the stored result without a model call

#### Scenario: A changed caller

- **GIVEN** an open Security or Performance issue in `orders.ts`, which `api.ts` and `jobs.ts` import
- **WHEN** a commit changes `api.ts`
- **THEN** recheck the issue with the lines of `api.ts` as a changed file, and don't show `jobs.ts`

#### Scenario: A deleted caller

- **WHEN** a commit deletes a file that called the code of an open issue
- **THEN** recheck the issue

#### Scenario: A changed file two edges away

- **GIVEN** an open issue whose evidence doesn't include `page.ts`, which imports a caller of the issue's file
- **WHEN** a commit changes only `page.ts`
- **THEN** keep the stored result without a model call

#### Scenario: An issue that the last Inspection left unverified

- **GIVEN** a Security or Performance issue whose recheck was due and got no answer
- **WHEN** the next Inspection rechecks it
- **THEN** show the files that changed now first, then its other callers, then its other imports, four at most
- **AND** say of each file that did not change now that it may have changed
