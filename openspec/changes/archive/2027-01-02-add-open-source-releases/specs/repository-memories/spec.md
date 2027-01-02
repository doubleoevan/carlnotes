# Spec Delta

## ADDED Requirements

### Requirement: The facts that a Topic wrote follow it

When a Topic gets a new owner, the facts that this Topic wrote SHALL belong to the new owner's boundary, with their
corrections and votes. Facts that other Topics wrote SHALL stay with the old owner. No fact SHALL be copied.

#### Scenario: The new owner opens the Journal

- **WHEN** a Tech Stack Inspection is taken over
- **THEN** the facts that it wrote are there for the new owner, and no longer for the old one

#### Scenario: Another Inspection wrote a fact

- **WHEN** the old owner keeps Code Quality of the same repository
- **THEN** its facts stay with the old owner, and the new owner doesn't see them
