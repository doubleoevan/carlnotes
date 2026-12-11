# Spec Delta

## ADDED Requirements

### Requirement: The inspection tools carry Security behind its flag

`create_inspection` SHALL list `security` among its kinds only while Security is available, describe it as the Security
inspection and make a public request private. The read, status and Fix Prompt tools SHALL serve a Security Topic only
through the existing Topic access check.

#### Scenario: Flag off

- **WHEN** a client lists tools while Security is unavailable
- **THEN** `create_inspection` does not offer `security`

#### Scenario: A non-member reads findings

- **WHEN** a connected account without access calls `read_inspection_findings` for a Security Topic
- **THEN** return the same result as for a missing Topic

### Requirement: MCP edits never make a Security Topic public

`edit_topic` SHALL refuse `public` for a Security Topic with “Security inspections can't be public.” and change nothing.

#### Scenario: Make it public

- **WHEN** an editor calls `edit_topic` with `public` on a Security Topic
- **THEN** the tool returns the refusal and the Topic keeps its visibility
