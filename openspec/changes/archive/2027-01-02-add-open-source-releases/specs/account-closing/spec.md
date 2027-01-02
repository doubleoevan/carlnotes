# Spec Delta

## ADDED Requirements

### Requirement: A closed account leaves the reports of other owners' Topics behind

Closing an account SHALL keep the Inspections and podcast episodes of Topics that belong to somebody else by then.
Before the user is deleted, those rows SHALL point at the owner of the Topic, and the runs SHALL count as paid by the
platform, so that no sum of that owner changes.

#### Scenario: The former owner closes their account

- **WHEN** a user who handed over an Inspection closes their account
- **THEN** the new owner still has every report, finding, episode and film, their month is unchanged, and no row names
  the closed user

#### Scenario: A teammate closes their account while their Inspection runs

- **GIVEN** a running Inspection that a teammate started and pays for
- **WHEN** the teammate closes their account
- **THEN** the Inspection goes on, the Topic's owner keeps its report, and the owner's month counts none of it
