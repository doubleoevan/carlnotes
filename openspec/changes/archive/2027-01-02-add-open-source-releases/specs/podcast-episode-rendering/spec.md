# Spec Delta

## MODIFIED Requirements

### Requirement: A Podcast Episode bills the user that its Scan billed

The script calls and speech calls of a Podcast Episode of a Scan SHALL be made on the virtual key of the user that its
Scan billed: the Topic's owner for a scheduled or first Scan, and the acting user for a manual one. An inspection
podcast episode has no Scan. Its calls SHALL be made on the virtual key of the user that its Inspection bills, as the
`repository-inspections` capability states. A Podcast Episode's cost SHALL be recorded on the Podcast Episode and SHALL
count in its billed user's monthly spend, unless the free public repository allowance pays for its Inspection. One
Podcast Episode SHALL serve every subscriber of the Topic.

#### Scenario: A scheduled Podcast Episode bills the owner

- **WHEN** a scheduled Scan's Podcast Episode renders
- **THEN** its calls use the Topic owner's virtual key and its cost counts in the owner's monthly spend

#### Scenario: A manual Scan's Podcast Episode bills whoever ran it

- **GIVEN** an admin who runs a manual Scan on another user's Topic
- **WHEN** its Podcast Episode renders
- **THEN** its calls use the admin's virtual key
