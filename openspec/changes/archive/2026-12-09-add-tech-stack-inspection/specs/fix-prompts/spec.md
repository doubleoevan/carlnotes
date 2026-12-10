# Spec Delta

## ADDED Requirements

### Requirement: Each feature has an accessible Fix Prompt

Each verified adoption SHALL offer both existing formats through the normal read gate. Name its commit, target version, feature, changes by call site, relevant release notes, manual steps and repository checks. Read model recommendations from the existing rows on demand.

#### Scenario: Small adoption

- **WHEN** a minor release fits nine sites with no other migration trigger
- **THEN** show scoped edits, with Sonnet 5.5 and GPT-6 Astra at medium from the configured rows

#### Scenario: Migration

- **WHEN** a change crosses a major version, touches at least ten sites or replaces a package
- **THEN** request an OpenSpec proposal and approval before applying, with Opus 5.5 and GPT-6 Astra at high

#### Scenario: No permission

- **WHEN** a reader can see the Topic but lacks Fix Prompt access
- **THEN** withhold individual and combined Fix Prompts on every client

### Requirement: Export fix prompt respects selection and impact

Report SHALL offer the standard Fix all export to authorized readers for eligible issues, with the existing 500-issue ceiling. A migration SHALL retain its approval step and govern the recommendations for a mixed export.

#### Scenario: Report export

- **WHEN** a reader filters the Issues table and selects Fix all in Report
- **THEN** export eligible issues across pages using the report scope and existing status and export limits
