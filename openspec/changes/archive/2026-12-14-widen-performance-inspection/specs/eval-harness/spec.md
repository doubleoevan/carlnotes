# Spec Delta

## MODIFIED Requirements

### Requirement: A script scores the finding pass on three fixture repositories

The script `bun run eval:inspection-findings` SHALL keep the original Performance suite of `orders-api`, `inventory-service` and `shop-monorepo` and score the new Performance fixtures separately. Each uses the real finder and verification with local repository and context reads. Write `evals/results/inspection-findings.json` with detected issues, misses, wrong flags and cost.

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

### Requirement: Each fixture repository plants issues by fingerprint beside labelled clean code

Each original Performance fixture SHALL plant issues in three symbols using the four original types. Label each by fingerprint and fix effort. Include look-alike clean symbols that must stay unflagged. Across those three fixtures keep 10 planted fingerprints and 10 labelled clean symbols. The `shop-monorepo` fixture remains a workspace of three packages with two picked.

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

### Requirement: The finding evaluation counts one unit for each label

One evaluation unit SHALL be one planted fingerprint found or missed, or one labelled clean symbol flagged or spared. Sum actual labels into `runCount` and passing labels into `passedRunCount`. Keep the original Performance suite’s 20 units and its independent detection bar. Report each additional suite separately. Aggregate counts SHALL NOT overrule a failed suite.

#### Scenario: Nine found and no clean symbol flagged saves 19 of 20

- **WHEN** the pass finds 9 of the 10 planted fingerprints and flags none of the 10 labelled clean symbols
- **THEN** the original suite contributes 19 of 20 passing units and passes its bar

#### Scenario: A flagged clean symbol saves 19 of 20 and still fails

- **WHEN** the pass finds all 10 planted fingerprints and flags one labelled clean symbol
- **THEN** the original suite contributes 19 of 20 passing units and fails its bar

## ADDED Requirements

### Requirement: New Performance cases test both detection and restraint

The new fixture repositories SHALL pair each new mechanism with a guarded or isolated counterpart at a pinned tree hash. A positive case requires the verified type, subject and fingerprint at the expected operation. A negative case requires no report against the protected operation. Report misses, false positives, duplicates, excluded paths, fix effort differences and model cost separately from the original suites.

#### Scenario: Protected and unprotected model calls

- **WHEN** the AI guardrails fixture goes through the finder and independent confirmation
- **THEN** find the six planted mechanisms at their call sites, including an uncapped fan-out counted once
- **AND** flag no protected call, including controls in a caller, wrapper, worker, proxy or SDK options
- **AND** an unclear caching policy or an excluded helper cannot prove a missing guard

#### Scenario: A shared queue and a separate deployment

- **WHEN** the capacity fixture combines a long job on a latency-sensitive queue, an unwatched queue and a release that loses work
- **THEN** find all three mechanisms at the planted registrations or release lines
- **AND** leave isolated workers, watched queues, drained jobs and resumable jobs unflagged for their respective mechanisms

#### Scenario: A fixture fails without changing the original bar

- **WHEN** a new planted mechanism is missed or a protected, excluded or duplicate case is flagged
- **THEN** the new suite fails even if the original suite passes
- **AND** a hit in either new subject cannot rescue eight detections out of the ten original planted issues
- **AND** fix effort differences remain diagnostic and the other inspection kinds retain their own bars

#### Scenario: Incremental and full judgments agree

- **WHEN** only a proxy guard or worker assignment changes between two fixture commits
- **THEN** both read modes agree on the affected sites, statuses, coverage and scores
- **AND** the original paired-read accuracy and cost checks still pass independently

### Requirement: The pre-split CarlNotes Inspection catches the shared worker without accusing guarded calls

A separate dogfood evaluation SHALL inspect the full selected CarlNotes tree at `8cd417dd119cd248a5e4966e0bc768099d32e9af` through the existing fixture repository reader after a temporary `git archive` export. Use production finding and confirmation. Require a verified `sharedWorkerPool` for Inspections and Scans under Worker reliability. Require zero reports against guarded model calls. Record the commit, coverage, evidence locations, outcome and cost without storing source or prompts.

#### Scenario: One process polls distinct queues

- **WHEN** the finder reads the main worker registrations, task durations, demand gauges and release definition at that commit
- **THEN** require an Inspection Finding at the long-work registration in `apps/worker/temporalWorkers.ts` that traces both workloads to the same replica
- **AND** a static hint, an unwatched queue alone or a claim that both workloads use the same queue cannot pass

#### Scenario: Protected calls are checked

- **WHEN** the evaluation examines the finding pass, structured model requests, Scan scoring and chat call paths
- **THEN** require evidence of the applicable inherited controls and fail on a report against any protected path
- **AND** distinguish shared process restarts from losing completed steps in a checkpointed pass

#### Scenario: Missing coverage cannot pass

- **WHEN** the commit is unavailable, either session remains unfinished or the source selection omits a protected call path
- **THEN** report incomplete dogfood evidence and withhold a passing result
- **AND** never substitute a different commit, an empty report or a copied fixture
