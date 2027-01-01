# Spec Delta

## ADDED Requirements

### Requirement: A report email is short enough to be shown whole

The report email SHALL list the first 50 open issues of the report, and fewer if their texts and links take more than
45,000 bytes as HTML. One line after them SHALL give the number of the other issues and link the report. An email
without issue details SHALL follow the same rule. Each copy SHALL stay below 100 KB, because Gmail hides the rest of a
longer message, and the unsubscribe link is at its end.

#### Scenario: A report with 279 issues

- **WHEN** Carl sends the email of a report with 279 open issues
- **THEN** both copies list the first 50 in the order of the report
- **AND** the line after them says "229 more issues are in the report." and links the report
- **AND** both copies include the unsubscribe link

#### Scenario: Issues with long texts

- **WHEN** the titles, explanations and links of the first 50 issues take more than 45,000 bytes as HTML
- **THEN** list only the first ones that fit, and count the rest in the line after them

#### Scenario: A short report

- **WHEN** every open issue is listed
- **THEN** add no line about other issues

## MODIFIED Requirements

### Requirement: Report mail precedes recording

The Inspection SHALL release one report email at final publication with links to the existing report, episode, film and permitted Fix Prompts. Keep public findings in report order and use their pinned source links when a Fix Prompt link is unavailable. Exclude fixed and dismissed findings. Private deliveries SHALL omit paths and source text. Recheck recipient access and deduplicate retries. The pause notice is separate. Historical recovery SHALL send no mail.

#### Scenario: The episode has no page yet

- **WHEN** a report has more than five active findings and recording has yet to finish
- **THEN** include a Fix Prompt link for each listed issue and link the existing Topic players
- **AND** deliver no further report email on recording or rendering

#### Scenario: The repository is private

- **WHEN** an authorized recipient receives a private report without finding titles
- **THEN** use generic issue labels and permission-checked links without quoting code
