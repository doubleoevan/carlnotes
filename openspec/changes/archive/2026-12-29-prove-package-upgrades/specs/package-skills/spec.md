# Spec Delta

## MODIFIED Requirements

### Requirement: Entries specify observable behavior

An entry SHALL identify a change that requires older consumer code to adapt. Name its package, range, first affected release, pattern, consequence, fix, Inspection kinds and source. Require bounded observable programs or a structured import, export, engine, module or compiler check. Exclude release notes about bug fixes and omit example-only values. Accept unusual route literals and option names only when the source and code both contain them.

#### Scenario: Unsupported behavior

- **WHEN** a proposal lacks a valid range, allowed command or verifiable expectation
- **THEN** keep it out of the proposed skill

#### Scenario: Equivalent evidence

- **WHEN** two verified pages teach the same operation for the same versions
- **THEN** record the supporting evidence once without duplicating advice

#### Scenario: Mixed release notes
- **WHEN** a release repairs a driver and removes an old method
- **THEN** consider only the removal and never recommend reverting the repair

#### Scenario: Suspicious text
- **WHEN** the writer mentions a double slash route or a credential-like option
- **THEN** require literal support in both the evidence and the check and still reject links and instructions

## ADDED Requirements

### Requirement: Explain missing proof

Admin SHALL distinguish disproved claims, validation refusals and changes without a feasible check in the existing list. Keep pending attempts separate.

#### Scenario: The repair returns no entry
- **WHEN** the runner supplied a counterexample and the writer withdraws its claim
- **THEN** classify it as disproved and preserve the observations

### Requirement: Complete and refresh a guide

The writer SHALL retry interrupted answers within a package allowance of at most $10, ask about uncovered guide sections, rewrite refused wording once without changing the proof and retain only verified upgrades.

#### Scenario: A new writer revision
- **WHEN** a Skill already has confirmed or retired entries and its writer rules change
- **THEN** schedule one refresh for that package and revision, preserve matching proof and all retirements, and replace invalid advice only after verification

#### Scenario: A partial answer
- **WHEN** the writer returns an incomplete list
- **THEN** retain the charge, request a complete answer and record any exhausted limit as incomplete

#### Scenario: A refused sentence
- **WHEN** a claim fails the text filter
- **THEN** request one rewrite with the exact reason and apply all the original checks to it
