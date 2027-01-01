# Spec Delta

## MODIFIED Requirements

### Requirement: The Health Code Inspection page explains when an inspection starts

The page SHALL explain the first inspection at creation, how often Performance runs, who can start it sooner with
Inspect and the saved workspaces, and how Stop ends the search for issues. Explain that Carl finishes the report and can
use reserved funds for the remaining work.

#### Scenario: A reader asks how often an inspection starts

- **WHEN** a reader looks for the schedule of a Performance inspection
- **THEN** the page says that the first one starts at creation and each next one on the first weekday of a month at
  the time the owner picks, in the time zone the schedule was saved from, the first Monday at 9:00 AM by default,
  and that a month holds at most one scheduled inspection
- **AND** it says that Carl's Calendar shows each scheduled inspection, and that one can be moved or skipped there
- **AND** it says that a scheduled one is skipped if the repository has no new commit
- **AND** it says that a scheduled one the monthly budget cannot pay for is skipped, and that the owner is emailed
  once that month

#### Scenario: A reader wants an inspection now

- **WHEN** a reader looks for how to start an inspection before the next scheduled one
- **THEN** the page says that "Inspect" on the Topic's page starts one, for the topic's owner and the members of its
  team, while the owner is on the Enterprise plan
- **AND** it says that Stop beside “Carl is Inspecting…” ends the search for new issues
- **AND** it explains that a confirmed owner Full inspection can repeat the same commit and selection, including after a
  partial report. A failed or error-partial read on the same Topic and kind resumes eligible work. A complete read,
  Budget stop or user stop starts fresh.

#### Scenario: A stop after spending

- **WHEN** a reader checks how stopping works
- **THEN** explain that Carl finishes issue titles, fix guidance, comparison, inspected lines and architecture, then
  publishes the report before any episode and film
- **AND** explain when the single report email arrives, including when recording cannot finish

#### Scenario: An outage

- **WHEN** a reader checks how a provider interruption affects cost
- **THEN** explain that spending pauses for up to an hour, recovered work resumes and prolonged outages leave a partial
  report

#### Scenario: An eligible retry

- **WHEN** an error or an outage interrupted a full read, and the owner starts one with the same model and folders
  within seven days of its start
- **THEN** explain that Carl goes on from his last saved step under a new limit, and charges no finished step again
