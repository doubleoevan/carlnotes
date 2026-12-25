## ADDED Requirements

### Requirement: A Topic save invites a limited number of addresses

A Topic save SHALL name at most 1,000 invited addresses, and one with more SHALL get a 400 that saves nothing.

#### Scenario: Too many addresses

- **WHEN** a Topic save names 1,001 invited addresses
- **THEN** the response is a 400, and the Topic and its invites stay as they were
