# Spec Delta

## MODIFIED Requirements

### Requirement: Every start explains the read

The system SHALL show and persist mode, reason, base and target commits, measured share and applicable cost before charging. The Inspect dialog SHALL show Incremental inspection and Full inspection with one estimated cost per available option. Only an owner may confirm a full inspection.

#### Scenario: First inspection

- **WHEN** there is no successful baseline
- **THEN** choose full and record first inspection internally. The Audit log shows “Full read” without a redundant first-inspection sentence

#### Scenario: Ordinary week

- **WHEN** the SHA changes and no full trigger applies
- **THEN** start incrementally from the last successful SHA and identify both commits on the info card

#### Scenario: Explicit request

- **WHEN** an owner chooses Full re-read on any commit, including an unchanged commit
- **THEN** show the full estimate and reserve nothing before confirmation

#### Scenario: Unchanged work

- **WHEN** the SHA and selection match the previous success
- **THEN** refresh external evidence for a due weekly Tech Stack inspection and permit a confirmed owner Full re-read

#### Scenario: Stale estimate

- **WHEN** the pin, selection, mode, payer or amount changes after preview
- **THEN** request fresh confirmation before manual spend
