# Spec Delta

## MODIFIED Requirements

### Requirement: Every start explains the read

The system SHALL show and persist mode, reason, base and target commits, measured share and applicable cost before charging. The Inspect dialog SHALL show Incremental inspection and Full inspection with one estimated cost per available option. Only an owner may confirm a full inspection.

#### Scenario: First inspection

- **WHEN** there is no successful baseline
- **THEN** choose full and record first inspection internally. The Inspection log shows “Full read” without a redundant first-inspection sentence

#### Scenario: Ordinary week

- **WHEN** the SHA changes and no full trigger applies
- **THEN** start incrementally from the last complete SHA and identify both commits on the info card

#### Scenario: Explicit request

- **WHEN** an owner chooses Full re-read on any commit, including an unchanged commit
- **THEN** show the full estimate and reserve nothing before confirmation

#### Scenario: Unchanged work

- **WHEN** the SHA and selection match the previous complete read
- **THEN** refresh external evidence for a due weekly Tech Stack inspection and permit a confirmed owner Full re-read

#### Scenario: Stale estimate

- **WHEN** the pin, selection, mode, payer or amount changes after preview
- **THEN** request fresh confirmation before manual spend

### Requirement: Baselines advance only on success

A complete read SHALL save a versioned map, architecture note and evidence-backed module notes. Full reads replace prior notes and incremental reads revise affected evidence and retire deleted references. Any partial report SHALL retain the last complete baseline and full-read date. Select the next mode exactly as after a Budget stop, independently of checkpoint eligibility.

#### Scenario: Resume

- **WHEN** a verified commit changes one module
- **THEN** preserve unrelated notes and publish updated edges, lines and citations together

#### Scenario: Interrupted update

- **WHEN** a read fails, loses its write race or stops short of required coverage
- **THEN** preserve the last usable baseline and its full-read date

#### Scenario: An error leaves partial coverage

- **WHEN** an owner requests the same commit after a partial report
- **THEN** allow a new Inspection, apply Budget-stop planning and consider only verified compatible progress for reuse

#### Scenario: No earlier complete report

- **WHEN** the only prior result was partial
- **THEN** plan a full read without promoting that result to a baseline

#### Scenario: Missing files

- **WHEN** a selected file was skipped or crashed the reader
- **THEN** do not infer a removal or retire evidence for that file
