# Spec Delta

## MODIFIED Requirements

### Requirement: The inspection kind is one pg enum

The schema SHALL define `inspection_kind` as a pg enum built from `inspectionKinds` in
`packages/contracts/enums.ts`, which includes `performance` and `quality`. Every column that stores an inspection kind, on `topics`,
`topic_repositories`, `inspections`, and `fix_prompt_model_recommendations`, SHALL be of that enum, and none SHALL be
free text.

#### Scenario: A value outside the enum is rejected

- **WHEN** a write sets `inspection_kind` to a value that `inspectionKinds` does not hold
- **THEN** the database rejects it

#### Scenario: Every inspection kind column is the one enum

- **WHEN** the schema's `inspection_kind` columns on `topics`, `topic_repositories`, `inspections`, and
  `fix_prompt_model_recommendations` are inspected
- **THEN** each is of the pg enum `inspection_kind`, and none is free text

## ADDED Requirements

### Requirement: Free public ownership is explicit

The system SHALL record whether an Inspection Repository uses the free public repository allowance (`usesFreePublicInspectionAllowance` in code and `uses_free_public_inspection_allowance` in storage) and preserve funding attribution on historical work. Allow at most one such Topic per owner and kind, in addition to the existing owner, repository and kind uniqueness. Deleting the Topic SHALL release its slot without erasing recorded spend.

#### Scenario: Concurrent requests

- **WHEN** two confirmations for different public repositories compete for one owner’s free Quality slot
- **THEN** exactly one succeeds and only that Topic starts work

#### Scenario: Paid records

- **WHEN** existing Topics migrate
- **THEN** they retain their current funding and none claims the free allowance
