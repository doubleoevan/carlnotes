## ADDED Requirements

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
