# Spec Delta

## ADDED Requirements

### Requirement: A Skill contribution travels with the fix
For each entry that originated a verified finding or materially improved its fix, both the agent prompt and GitHub issue SHALL identify the loadable Skill by name and link its source from saved evidence. Keep the finding commit separate from the Skill's public commit. Retain existing access, grouping, private handling and free assembly. Merely considering an entry SHALL give it no credit for the fix.

#### Scenario: A later publication
- **WHEN** the Skill has changed since the finding was saved
- **THEN** a permitted single or grouped read cites the original source and pinned Skill using stored data, with no model, registry or GitHub call and no charge

#### Scenario: An action in a shared finding
- **WHEN** a reader selects a migration or an export containing several actions
- **THEN** each migration plan includes only its own crossed entries, sources, verified places and coverage in both formats
- **AND** retain the existing selection, shape, ordering and permission checks

#### Scenario: An unaffected finding
- **WHEN** a finding lacks an accepted contribution or predates Skills
- **THEN** produce the existing Fix Prompt unchanged
