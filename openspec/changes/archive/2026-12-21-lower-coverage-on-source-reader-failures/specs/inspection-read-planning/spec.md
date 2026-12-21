## ADDED Requirements

### Requirement: A degraded read keeps the last complete baseline

A read that the source reader could not map SHALL store no read evidence, and its report SHALL be partial. Its
publication SHALL keep the Topic's stored read baseline and inspected commit. The Topic's next read SHALL plan against
that last complete baseline and its commit: incremental if the changes since that commit and their neighbors fit the
read allowance, and full with reason coverage if they do not. The planner's other reasons apply as they do to any read.

#### Scenario: A degraded read after a complete read

- **GIVEN** a Topic whose last complete read at commit A saved the read baseline
- **WHEN** a degraded read at commit B publishes its report
- **THEN** the Inspection at B stores no read evidence
- **AND** the Topic keeps the read baseline of commit A and its inspected commit A

#### Scenario: Changes that fit the read allowance

- **GIVEN** a degraded read at commit B kept the read baseline of commit A
- **WHEN** the changes since commit A and their neighbors fit the read allowance
- **THEN** the next Inspection plans an incremental read against the baseline of commit A

#### Scenario: Changes that do not fit the read allowance

- **GIVEN** a degraded read at commit B kept the read baseline of commit A
- **WHEN** a neighbor of the changes since commit A does not fit the read allowance
- **THEN** the next Inspection plans a full read with reason coverage

#### Scenario: A degraded first read

- **GIVEN** a Topic that has never been inspected
- **WHEN** its first read is degraded and publishes its report
- **THEN** no read baseline and no inspected commit are stored
- **AND** the next Inspection plans a full read with reason first

#### Scenario: A degraded read on a later attempt

- **WHEN** an Inspection planned on a healthy attempt is read again on an attempt whose source reader cannot run
- **THEN** the attempt keeps the pinned read mode and selection
- **AND** the Inspection stores no read evidence
