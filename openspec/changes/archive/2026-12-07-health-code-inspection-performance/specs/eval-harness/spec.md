# Spec Delta

## ADDED Requirements

### Requirement: A script scores the finding pass on three fixture repositories

The script `bun run eval:inspection-findings` SHALL start the finding pass and its verification on each of three
fixture repositories under `evals/inspection-findings/repositories/`: `orders-api`, `inventory-service`, and
`shop-monorepo`. It SHALL read them through the fixture repository reader, with no network and no GitHub. It SHALL
write `evals/results/inspection-findings.json` with the planted issues found, the planted issues missed, the findings
wrongly flagged, and the cost.

#### Scenario: The result file holds the four numbers

- **WHEN** the script finishes on the three fixtures
- **THEN** `evals/results/inspection-findings.json` holds what was found, what was missed, what was wrongly flagged,
  and the cost of the model calls

#### Scenario: The fixtures are read with no network

- **WHEN** the script reads a fixture's tree and files
- **THEN** it reads them from the fixture's folder through the fixture repository reader, and no request goes to GitHub

#### Scenario: The script scores the app's own finding pass

- **WHEN** the script starts on a fixture
- **THEN** it calls the inspection kind's finder, the same finding pass and verification that an Inspection calls

### Requirement: The fixture repository reader serves a fixture's releases and context pages from its folder

The fixture repository reader SHALL serve a fixture's releases from the fixture's `releases/` folder, each with its
body as text, and its context pages from the files that the fixture's manifest lists. An evaluation SHALL make no
request to GitHub and no Exa call for either.

#### Scenario: Releases come from the releases folder

- **WHEN** the finding evaluation reads the context of a fixture whose `releases/` folder holds two releases
- **THEN** the fixture repository reader returns those two releases with their bodies, and no request goes to GitHub

#### Scenario: Context pages come from the files the manifest lists

- **GIVEN** a fixture whose manifest lists one file for its homepage and one for its changelog
- **WHEN** the finding evaluation reads the fixture's context
- **THEN** the two pages are read from those files, and no Exa call is made

### Requirement: Each fixture repository plants issues by fingerprint beside labelled clean code

Each fixture SHALL plant issues in three symbols, each issue one of the four Performance finding types and labelled by
its fingerprint and the fix effort its fix takes. Each fixture SHALL also hold clean code that looks like a planted
issue, labelled by symbol as code that must not be flagged. The three fixtures SHALL hold 10 planted fingerprints and 10
labelled clean symbols. The `shop-monorepo` fixture SHALL be a workspace of three packages with two picked.

#### Scenario: The orders-api fixture

- **WHEN** the `orders-api` fixture, a TypeScript HTTP api over SQL, is read
- **THEN** it plants `listOrdersWithCustomers` with one customer query for each order in a loop, `exportEvents` with a
  select that has no limit, and `renderOrderEmail` with a `readFileSync` of a template on every request
- **AND** its clean labels are a loader that collects ids and queries once, a paged list query, and a `readFileSync`
  at module load

#### Scenario: The inventory-service fixture

- **WHEN** the `inventory-service` fixture, Python async handlers over an ORM, is read
- **THEN** it plants `build_stock_report` with a lazy relationship read in a loop and a select of every stock item
  with no limit, under two fingerprints, `refresh_all_warehouses` with an `asyncio.gather` over every warehouse with no
  limit, and `get_supplier_rating` with a blocking `requests.get` in an async handler
- **AND** its clean labels are an eager-loaded relationship, a gather behind a semaphore, and an async http client

#### Scenario: The shop-monorepo fixture

- **WHEN** the `shop-monorepo` fixture is read with its two picked packages as its module paths
- **THEN** it plants `loadCartLines` with a query for each line inside `Promise.all`, `listProducts` with a list route
  that has no page size, and `hashSessionToken` with `pbkdf2Sync` on the request path
- **AND** its clean labels are a batched cart loader, a paged route, a hash at startup, and one planted loop query in
  the package left out

#### Scenario: A label is a fingerprint

- **WHEN** the script compares a reported finding with a planted issue
- **THEN** the two match if their fingerprints are equal, so a finding at another line of the same symbol still counts
  as found
- **AND** a finding reported as `OrderService.listOrdersWithCustomers` matches the label `listOrdersWithCustomers`,
  by the rule in `inspection-findings` that treats a report under a longer or shorter name as the stored finding

#### Scenario: A later inspection kind adds cases of its own

- **WHEN** a later inspection kind adds a fixture with planted issues of its own finding types
- **THEN** each new label is a fingerprint of that inspection kind
- **AND** the 10 planted Performance fingerprints and the 10 labelled clean symbols stay as they are

### Requirement: A fixture repository's commit SHA is the hash of its tree

Each fixture's manifest SHALL hold the sha256 of the fixture's tree as its commit SHA. The script SHALL refuse a fixture
whose tree no longer matches its manifest and SHALL score nothing for it.

#### Scenario: An unchanged fixture is scored

- **WHEN** a fixture's tree hashes to the commit SHA in its manifest
- **THEN** the script starts the finding pass on it at that commit SHA

#### Scenario: An edited fixture is refused

- **GIVEN** a fixture file edited with no change to the manifest
- **WHEN** the script starts
- **THEN** it refuses the fixture, names it, and makes no model call for it

### Requirement: The finding evaluation passes at 9 of 10 planted fingerprints with no clean code flagged

The finding evaluation SHALL pass only if all of these hold: at least 9 of the 10 planted fingerprints are found, none
of the 10 labelled clean symbols is flagged, nothing is flagged in the package left out, and at most 2 findings fall
outside the labels across the three fixtures. A person SHALL read each finding outside the labels and label it planted
or clean before the score is recorded.

#### Scenario: Nine of ten passes

- **WHEN** the pass finds 9 of the 10 planted fingerprints, flags no labelled clean symbol, and reports nothing else
- **THEN** the evaluation passes

#### Scenario: Eight of ten fails

- **WHEN** the pass finds 8 of the 10 planted fingerprints
- **THEN** the evaluation fails

#### Scenario: A flagged clean symbol fails

- **WHEN** the pass finds all 10 planted fingerprints and also flags the `readFileSync` at module load in `orders-api`
- **THEN** the evaluation fails

#### Scenario: A finding in the package left out fails

- **WHEN** the pass reports the planted loop query in the `shop-monorepo` package that the module paths leave out
- **THEN** the evaluation fails

#### Scenario: A finding outside the labels waits for a person

- **WHEN** the pass reports one finding that is neither planted nor labelled clean
- **THEN** no score is recorded until a person has read it and labelled it planted or clean

#### Scenario: Three findings outside the labels fail

- **WHEN** the pass reports three findings outside the labels across the three fixtures
- **THEN** the evaluation fails

### Requirement: The finding evaluation is started before any inspection change and its score is committed

The finding evaluation SHALL be started before any change to an inspection prompt, the finding pass, or the model that
an inspection kind calls, and its score SHALL be committed with that change. The model that an inspection kind calls is
the model and effort that `litellm-config.yaml` sets for the kind's `health-inspection-<kind>-full` and
`health-inspection-<kind>` aliases. A change to either and a change to the kind's aliases in `INSPECTION_KIND_ALIASES`
are changes to that model.

#### Scenario: A prompt change includes its score

- **WHEN** a change edits an inspection prompt
- **THEN** the same change commits `evals/results/inspection-findings.json` from an evaluation started on that change

#### Scenario: A model alias change includes its score

- **WHEN** a change points `health-inspection-performance-full` at another model or effort in `litellm-config.yaml`
- **THEN** the same change commits the score of an evaluation started with the new model

#### Scenario: A change to the kind's alias includes its score

- **WHEN** a change points a role of `performance` at another alias in `INSPECTION_KIND_ALIASES`
- **THEN** the same change commits the score of an evaluation started with that alias

### Requirement: The finding evaluation script is started by hand

The script `bun run eval:inspection-findings` makes real model calls, so it SHALL be started by hand. It SHALL be part
of neither `bun test` nor the Evals workflow that a push starts.

#### Scenario: The script is not part of the test suite

- **WHEN** `bun test` runs
- **THEN** the script does not start, and no model is called for it

#### Scenario: A push does not start the script

- **WHEN** a push to `main` that changes an inspection prompt starts the Evals workflow
- **THEN** the workflow does not start the finding evaluation

### Requirement: The finding evaluation's result file holds the counts the badge reads

`evals/results/inspection-findings.json` SHALL hold `passedRunCount` and `runCount`, the two counts that every eval's
saved result holds, so `evals/results/badge.json` counts it. It SHALL also hold the commit, whether the tree had
changes, and the ids of the models it called, as every saved result does.

#### Scenario: The result file holds the two counts

- **WHEN** the script writes its result file
- **THEN** the file holds `passedRunCount` and `runCount` beside its own numbers

#### Scenario: The badge counts the file

- **GIVEN** the result file committed from an evaluation that was started by hand
- **WHEN** `evals/results/badge.json` is rebuilt
- **THEN** it adds the file's `passedRunCount` and `runCount` to every other eval's saved count

#### Scenario: A result names its commit and its models

- **WHEN** the finding evaluation writes its result file from a tree with a changed prompt that is not committed
- **THEN** the file names the commit, says that the tree had changes, and names the model that the finding pass called

### Requirement: The finding evaluation counts one unit for each label

One counted unit of the finding evaluation SHALL be one label, a planted fingerprint or a labelled clean symbol, so its
`runCount` SHALL be 20. A planted fingerprint SHALL pass if the finding pass finds it, and a labelled clean symbol SHALL
pass if it is not flagged. `passedRunCount` SHALL be the units that passed. The evaluation's own pass or fail SHALL be
its bar of 9 of 10 planted fingerprints with no clean code flagged, whatever `passedRunCount` holds.

#### Scenario: Nine found and no clean symbol flagged saves 19 of 20

- **WHEN** the pass finds 9 of the 10 planted fingerprints and flags none of the 10 labelled clean symbols
- **THEN** the result file holds a `passedRunCount` of 19 and a `runCount` of 20, and the evaluation passes

#### Scenario: A flagged clean symbol saves 19 of 20 and still fails

- **WHEN** the pass finds all 10 planted fingerprints and flags one labelled clean symbol
- **THEN** the result file holds a `passedRunCount` of 19 and a `runCount` of 20, and the evaluation fails

### Requirement: The finding evaluation lists each found issue whose fix effort differs from its label

The script SHALL print each found planted issue whose reported fix effort differs from its label's, with both, and how
many found issues matched their label's fix effort. A differing fix effort SHALL change neither `passedRunCount` nor
the evaluation's bar, because the bar measures whether an issue is found and a fix effort only picks a Fix Prompt's
model lines.

#### Scenario: A found issue with another fix effort is listed

- **GIVEN** the `exportEvents` label with the fix effort `medium`
- **WHEN** the pass finds it and reports the fix effort `small`
- **THEN** the script prints it with both fix efforts, and its unit still passes

#### Scenario: The summary counts the matched fix efforts

- **WHEN** the pass finds 9 planted issues and 7 report their label's fix effort
- **THEN** the script's summary line reads that the fix effort matched 7 of 9

### Requirement: A deterministic test proves where the Fix Prompt assembler puts each part

A test in `bun test` SHALL give the Fix Prompt assembler an Inspection Finding and a fix sketch and SHALL assert where
each part lands in every format: the fixed untrusted data paragraph first, then the finding's fields and the steps in
their order, and the fix sketch last in a fenced block that no run of backticks in it can close. The test SHALL make
no model call, so it is part of the gate that a push has to pass.

#### Scenario: The fix sketch lands last in its fenced block

- **WHEN** the test gives the assembler a finding with a fix sketch
- **THEN** each format ends with the sketch in a fenced block under "A sketch of the fix at the issue's commit, quoted
  from the inspection:"

#### Scenario: A sketch cannot close its own fence

- **WHEN** the test gives the assembler a fix sketch that holds a run of three backticks
- **THEN** the sketch's fence is four backticks long, so the sketch stays inside it

#### Scenario: Nothing comes before the opening paragraph

- **WHEN** the test assembles each format
- **THEN** each format opens with the fixed untrusted data paragraph, word for word

#### Scenario: The test calls no model

- **WHEN** `bun test` runs the assembler test
- **THEN** no model is called
