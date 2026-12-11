# Spec Delta

## ADDED Requirements

### Requirement: Security meets the existing detection bar independently

The findings evaluation SHALL add a separately scored Security suite on a pinned fixture repository with ten planted
weaknesses across the six subjects and ten safe look-alikes. Require at least nine planted fingerprints, zero clean or
excluded hits and at most two unlabelled reports, each classified by a person before results are recorded.

#### Scenario: Planted weaknesses and safe look-alikes

- **WHEN** the suite runs over a concatenated query beside a bound one, an unchecked route beside a guarded one and a
  committed key beside a placeholder
- **THEN** score the planted fingerprints and reject every hit on a look-alike

#### Scenario: Excluded workspace

- **WHEN** the fixture holds a planted weakness in a workspace the labels leave out
- **THEN** a report there counts as an excluded hit and fails the bar

#### Scenario: Scored apart

- **WHEN** the evaluation runs every kind
- **THEN** Performance, Quality, Tech Stack and Security each report their own result in the results file

### Requirement: The Security suite checks its model and its redaction

The Security suite SHALL assert that every Security call it makes names a Security alias that resolves to Claude Opus,
and that no finding or architecture read it stores holds the fixture's planted secret value. The suite's run makes no
titles, guidance or Fix Prompts, so unit tests check those texts for the same marker.

#### Scenario: A planted secret

- **WHEN** the fixture commits a fake key with a unique marker
- **THEN** the suite finds the `hardcodedSecret` issue and fails if the marker appears in a finding or the architecture
  read it stores

#### Scenario: A wrong alias

- **WHEN** a Security call names any alias outside the Security set
- **THEN** the suite fails before scoring

### Requirement: Security availability waits for a passing score

The Security availability flag SHALL turn on only in a change that commits a passing Security result in
`evals/results/inspection-findings.json`.

#### Scenario: A failing run

- **WHEN** the Security suite finds eight of ten planted weaknesses
- **THEN** the flag stays off and the result is committed as failing
