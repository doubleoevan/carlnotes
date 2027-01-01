# Spec Delta

## MODIFIED Requirements

### Requirement: Publishing the report completes the Inspection

Saving the verified issues, coverage and publication marker SHALL make the Inspection succeeded before recording or delivery. Send its email once. A media pause, unavailable speech, failed podcast or failed film SHALL leave that status and the report intact. Finish the media stages when available work settles.

#### Scenario: The report publishes

- **WHEN** the worker saves findings while recording has yet to start
- **THEN** the report is readable, the Inspection is succeeded and its email goes out without waiting for the episode

#### Scenario: Rendering fails

- **WHEN** the film fails after the episode publishes
- **THEN** keep the report and episode and finish without a film
