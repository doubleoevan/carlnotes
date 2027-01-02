# Spec Delta

## ADDED Requirements

### Requirement: An inspection podcast episode bills whoever its Inspection bills

Every script call and speech call of an inspection podcast episode that runs on the platform's models SHALL use the
LiteLLM virtual key of the user that its Inspection bills. Its cost SHALL be written to the Podcast Episode's `cost`
with that user as the billed user: whoever started the Inspection on the platform's models, and the Topic's owner for a
scheduled Inspection or one on the owner's own key.

#### Scenario: A member's manual Inspection bills the member

- **GIVEN** a user who is not an inspection Topic's owner and passes `inspection:start` on it
- **WHEN** that user starts an Inspection on the platform's models and its Podcast Episode is recorded
- **THEN** the Podcast Episode's cost counts toward that user's monthly spend and none of it toward the owner's

#### Scenario: A scheduled Inspection bills the owner

- **WHEN** the sweep starts a scheduled Inspection and its Podcast Episode is recorded
- **THEN** the Podcast Episode's billed user is the Topic's owner

#### Scenario: An Inspection on the owner's own key

- **WHEN** a member starts an Inspection on the owner's own key and its Podcast Episode is recorded
- **THEN** the Podcast Episode's billed user is the Topic's owner

#### Scenario: Work after the Topic got a new owner

- **WHEN** work on the Podcast Episode of an earlier Inspection starts after a takeover
- **THEN** it bills the Topic's new owner, as the `repository-inspections` capability states

## REMOVED Requirements

### Requirement: An inspection podcast episode bills the Topic's owner

**Reason**: An Inspection bills whoever started it, and its podcast episode follows the Inspection.

**Migration**: "An inspection podcast episode bills whoever its Inspection bills" replaces it. Episodes from before keep
their billed user.
