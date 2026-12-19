## REMOVED Requirements

### Requirement: The inspection email lists five Inspection Findings linked to GitHub

**Reason** Readers need links to the report and each available Fix Prompt before recording finishes.
**Migration** Keep pinned public source links on the report and as email fallbacks. Preserve private redaction and existing access checks.

## ADDED Requirements

### Requirement: Report mail precedes recording

The Inspection SHALL release one report email at final publication with links to the existing report, episode, film and permitted Fix Prompts. Keep public findings in report order and use their pinned source links when a Fix Prompt link is unavailable. Exclude fixed and dismissed findings. Private deliveries SHALL omit paths and source text. Recheck recipient access and deduplicate retries. The pause notice is separate. Historical recovery SHALL send no mail.

#### Scenario: The episode has no page yet

- **WHEN** a report has more than five active findings and recording has yet to finish
- **THEN** include a Fix Prompt link for each issue and link the existing Topic players
- **AND** deliver no further report email on recording or rendering

#### Scenario: The repository is private

- **WHEN** an authorized recipient receives a private report without finding titles
- **THEN** use generic issue labels and permission-checked links without quoting code
