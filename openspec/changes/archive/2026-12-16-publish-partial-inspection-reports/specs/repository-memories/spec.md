# Spec Delta

## MODIFIED Requirements

### Requirement: Inspection and codebase checklists share one Binder

The Binder SHALL open on Inspection checklist and count only its notes beside the Inspection log as “1 note” or “N notes”. Codebase checklist SHALL read authorized repository facts separately.

#### Scenario: Filter the Codebase checklist

- **WHEN** the reader opens Codebase checklist
- **THEN** check Performance, Product, Tech Stack and Security by default, with no All option and no subject names beside Filter
- **AND** show authorized facts matching any checked subject, filtering before pagination
- **AND** keep inspection notes in Inspection checklist even when the repository has no matching facts

#### Scenario: Binder independence

- **WHEN** a member corrects a Binder field note or rates an issue
- **THEN** preserve existing feedback on that Topic alone and never migrate or pool it

#### Scenario: Inspection note labels

- **WHEN** a reader views the Binder or rates a note
- **THEN** use inspection note and count only notes in the Inspection checklist
