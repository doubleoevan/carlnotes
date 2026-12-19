## ADDED Requirements

### Requirement: A deleted podcast episode ends the rendering stage

An Inspection's `rendering` stage SHALL ask for its topic video's status every two minutes, for up to the longest a
render runs, until the topic video is ready or failed or its podcast episode is deleted.

#### Scenario: An account close deletes the podcast episode during its render

- **GIVEN** an Inspection at its `rendering` stage whose topic video is still rendering
- **WHEN** an account close deletes its podcast episode
- **THEN** the next status read ends the stage, and the workflow stops reading instead of reading for up to 30 hours
