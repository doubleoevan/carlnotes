# Spec Delta

## ADDED Requirements

### Requirement: Inspection access follows the account role and plan

Every signed-in user SHALL be able to open the inspection dialog, connect GitHub, preview an authorized repository and configure an inspection. Creation and execution SHALL require Enterprise or admin access. Each repository SHALL require its existing read authorization.

#### Scenario: Admin on a personal plan

- **WHEN** an admin selects an authorized repository
- **THEN** allow preview and creation without a plan upgrade

#### Scenario: Personal plan

- **WHEN** a non-admin on a personal plan previews an authorized repository
- **THEN** show the estimate and allow the user to edit the title, tags, visibility, schedule, sharing and workspace selection
- **WHEN** the user selects **Start inspection**
- **THEN** open Plans with an upgrade notice and create no Topic, invitation, reservation or inspection
- **AND** preserve access to existing reports and keep the MCP creation tool’s existing plan check
