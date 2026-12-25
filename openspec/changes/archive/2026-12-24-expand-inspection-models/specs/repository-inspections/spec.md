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
  steps, offers only Private and Invite only, and shows Claude Opus 5.6 as the only platform model
- **AND** both web and mobile hide every ineligible model and restore the prior eligible selection when leaving Security

## ADDED Requirements

### Requirement: Installed clients keep working when readers expand

Preview and workspace responses SHALL remain readable by installed clients. A model that an older client does not recognize SHALL never be relabeled as a different reader. Current clients must receive the actual selection and server default.

#### Scenario: A Topic uses a newly released model

- **WHEN** a client frozen on the original four choices reads the Topic’s workspaces
- **THEN** its existing response fields stay within the released contract and saving workspace changes preserves the selected reader
- **AND** a current client prices that reader using the server default for the script

#### Scenario: An older client previews a known model

- **WHEN** the client omits the choice or names any of the original model values
- **THEN** resolve the eligible choice on the server and validate the confirmed price before dispatch
