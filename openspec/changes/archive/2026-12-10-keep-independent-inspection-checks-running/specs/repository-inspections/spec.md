# Spec Delta

## MODIFIED Requirements

### Requirement: A manual Inspection on an unchanged commit is refused

Except for an owner's confirmed Full re-read, a manual start SHALL be refused without a row or charge when the latest successful inspection fully covered the same commit and module paths. A previous budget stop or incomplete read SHALL allow another inspection. Web and mobile SHALL label incomplete reads **Partial read**.

#### Scenario: Nothing was pushed

- **WHEN** a completed inspection covered the same commit and module paths
- **THEN** refuse an ordinary manual start as unchanged without writing a row or charging

#### Scenario: A manual Inspection after a failed one

- **WHEN** only a failed inspection exists for the current commit
- **THEN** allow another inspection

#### Scenario: A new commit

- **WHEN** the default branch advances
- **THEN** allow another inspection

#### Scenario: The last pass stopped at a limit

- **WHEN** the latest successful inspection stopped at its budget
- **THEN** allow another inspection at the same commit and selection

#### Scenario: Guidance or rechecks were incomplete

- **WHEN** an inspection publishes verified results with an incomplete read
- **THEN** keep the previous complete baseline and allow a manual inspection at the same commit
