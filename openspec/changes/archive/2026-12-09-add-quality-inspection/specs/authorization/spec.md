# Spec Delta

## MODIFIED Requirements

### Requirement: Inspection creation checks the selected funding and account eligibility

The gate SHALL allow any signed-in user to request free public Quality, subject to public repository and allowance checks at preview and confirmation. Keep all other Topic creation checks except the numeric Topic limit for this entitlement. Paid creation still requires admin or a positive repository limit and topic:create. Decide paid eligibility before repository lookup.

#### Scenario: A user on the Enterprise plan passes when the dialog opens

- **GIVEN** a user on the Enterprise plan who inspects no repository
- **WHEN** the New Topic dialog asks `inspection:create` with no repository
- **THEN** the gate allows it, because the plan's `repositoryLimit` is above 0

#### Scenario: A user at the repository limit still passes the gate

- **GIVEN** a user on the Enterprise plan whose inspection Topics already name as many distinct repositories as the
  plan's `repositoryLimit`
- **WHEN** the New Topic dialog asks `inspection:create`
- **THEN** the gate allows it, and the new inspection dialog opens
- **AND** a create for another repository is refused as over the repository limit by the create's own rule, and the
  gate's answer does not change

#### Scenario: The preview and the create get the same answer

- **WHEN** a user on the Enterprise plan sends the preview and then the create for a repository
- **THEN** each asks `inspection:create` again, and the gate allows both from the plan alone

#### Scenario: A plan with no repository is rejected

- **WHEN** a non-admin user requesting paid work on a plan whose `repositoryLimit` is 0 asks `inspection:create`
- **THEN** the gate rejects it, and no Topic is created

#### Scenario: A visitor is rejected

- **WHEN** a visitor asks to create an inspection Topic
- **THEN** the gate rejects `inspection:create`

#### Scenario: A user at the topic limit is rejected

- **GIVEN** a user on the Enterprise plan whose Topics fill their plan's topic limit
- **WHEN** they ask to create a paid inspection Topic
- **THEN** the gate rejects `topic:create`, and no Topic is created

#### Scenario: An admin creates one on any plan

- **WHEN** an admin on the free plan asks to create an inspection Topic
- **THEN** the gate allows `inspection:create`

#### Scenario: An owner at both limits

- **WHEN** an authenticated Free user at the Topic limit requests free public Quality
- **THEN** allow preview and recheck the free allowance and the repository’s public visibility under the creation lock

#### Scenario: No private grant

- **WHEN** that user supplies an installation or asks for a private repository
- **THEN** deny the free path without granting paid rights

### Requirement: Starting a manual Inspection needs the Topic's edit authority and the owner's plan

Free public Quality supports creation and scheduled work only. Manual starts require explicit paid conversion. The following rules govern paid work. `isAllowed(user, "inspection:start", topic)` SHALL pass for a user who passes `topic:edit` on the inspection Topic,
and only while the Topic's owner is on a plan that allows inspections, one whose `repositoryLimit` is above 0. A user
who may view the Topic and may not edit it SHALL be rejected. An admin SHALL pass.

#### Scenario: The owner starts a manual Inspection

- **WHEN** the owner of an inspection Topic, on the Enterprise plan, presses "Inspect"
- **THEN** the gate allows `inspection:start`

#### Scenario: A member of the owning Team starts one

- **WHEN** a member who passes `topic:edit` through the owning Team asks to start a manual Inspection
- **THEN** the gate allows `inspection:start`

#### Scenario: A member of a Team the Topic is shared into may not start one

- **WHEN** a member of a Team that the Topic is only shared into, who does not pass `topic:edit`, asks to start one
- **THEN** the gate rejects `inspection:start`

#### Scenario: An owner who left the Enterprise plan

- **GIVEN** an inspection Topic whose owner moved to the premium plan
- **WHEN** the owner or a member of the owning Team asks to start a manual Inspection
- **THEN** the gate rejects `inspection:start`, and the Topic, its podcast episodes, its Inspection Findings, and their
  Fix Prompts stay readable

## RENAMED Requirements

- FROM: `### Requirement: Creating an inspection Topic needs a plan that has a repository limit above 0`
- TO: `### Requirement: Inspection creation checks the selected funding and account eligibility`
