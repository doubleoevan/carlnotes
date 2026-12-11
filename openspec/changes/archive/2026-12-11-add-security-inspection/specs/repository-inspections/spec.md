# Spec Delta

## MODIFIED Requirements

### Requirement: The dialog offers enabled inspection kinds

The dialog SHALL offer eligible enabled kinds, including Quality and, while its availability flag is on, Security.
Preview and create SHALL carry the same selected kind and entitlement. Changing either invalidates the estimate. When
Quality is disabled, the dialog offers Performance to eligible accounts.

#### Scenario: One inspection kind

- **GIVEN** Quality is disabled and the account can start a paid Performance inspection
- **WHEN** a user creates an inspection Topic from the dialog
- **THEN** the dropdown offers "Performance" and shows "Quality" disabled without a suffix. The preview and creation
  name the inspection kind `performance`

#### Scenario: The kinds to come can't be picked

- **WHEN** the user opens the kind dropdown
- **THEN** Security shows as "Security (soon)" and stays disabled until its availability flag turns on

#### Scenario: Free public choice

- **WHEN** a signed-in user selects free Quality
- **THEN** both requests carry quality and use the public URL path

#### Scenario: Security picked

- **GIVEN** Security is available and the account can start a paid inspection
- **WHEN** the user picks Security
- **THEN** the dialog previews and creates `security` through the same repository, workspace, estimate and schedule
  steps, offers only Private and Invite only, and shows Claude Opus 5.5 as the only model

## ADDED Requirements

### Requirement: A Security Topic's repository line and schedule follow the shared inspection Topic

A Security Topic SHALL reuse the inspection Topic page, repository line, workspace count, status line, Inspect button,
Binder, Issues, Report, episode and film, the Topic's access rules and the paused repository handling, with the Security
inspection name wherever a kind is named.

#### Scenario: A Security Topic page

- **WHEN** a member opens a Security Topic
- **THEN** the page shows the same sections as a Performance Topic, with “Security inspection report” as the report
  heading

#### Scenario: A paused repository

- **WHEN** the GitHub App loses access to a Security Topic's repository
- **THEN** pause it as any inspection Topic pauses, and the visibility stays private or invite only
