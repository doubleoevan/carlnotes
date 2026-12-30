# Spec Delta

## ADDED Requirements

### Requirement: Add Topic skips an empty picker

A Team leader pressing Add Topic SHALL go directly to New Topic if there are no addable Topics. Otherwise the
picker SHALL focus a case-insensitive filter and keep New topic available regardless of the filter.

#### Scenario: A leader first visits an empty Team

- **WHEN** the Team has no Topics and the leader's choices load
- **THEN** offer Edit Team for existing choices or New Topic if none are available
- **AND** dismissing the offer keeps it closed on refresh

#### Scenario: A leader has no Topics to attach

- **WHEN** the leader taps Add Topic and the list returns empty
- **THEN** New Topic opens for that Team

#### Scenario: A filter finds no matches

- **WHEN** the filter excludes every available Topic
- **THEN** the picker stays open with a no-match message and New topic
