# Spec Delta

## MODIFIED Requirements

### Requirement: The Health Code Inspection page explains when an inspection starts

The page SHALL explain the first inspection at creation, how often Performance runs, who can start it sooner with Inspect and the saved workspaces, and how Stop ends the search for issues. Explain that Carl finishes the report and can use reserved funds for the remaining work.

#### Scenario: A reader asks how often an inspection starts

- **WHEN** a reader looks for the schedule of a Performance inspection
- **THEN** the page says that the first one starts at creation and each next one on the first weekday of a month at
  the time the owner picks, in UTC, the first Monday at 9:00 AM by default, and that a month holds at most one
  scheduled inspection
- **AND** it says that a scheduled one is skipped if the repository has no new commit
- **AND** it says that a scheduled one the monthly budget cannot pay for is skipped, and that the owner is emailed
  once that month

#### Scenario: A reader wants an inspection now

- **WHEN** a reader looks for how to start an inspection before the next scheduled one
- **THEN** the page says that "Inspect" on the Topic's page starts one, for the topic's owner and the members of its
  team, while the owner is on the Enterprise plan
- **AND** it says that Stop beside “Carl is Inspecting…” ends the search for new issues
- **AND** it explains that a confirmed owner Full inspection can repeat the same commit and selection, including after a partial report. A failed or error-partial read on the same Topic and kind resumes eligible work. A complete read, Budget stop or user stop starts fresh.

#### Scenario: A stop after spending

- **WHEN** a reader checks how stopping works
- **THEN** explain that Carl finishes issue titles, fix guidance, comparison, inspected lines and architecture, then publishes the report before any episode and film
- **AND** explain when the single report email arrives, including when recording cannot finish

#### Scenario: An outage

- **WHEN** a reader checks how a provider interruption affects cost
- **THEN** explain that spending pauses for up to an hour, recovered work resumes and prolonged outages leave a partial report

#### Scenario: An eligible retry

- **WHEN** the owner repeats an error-interrupted read at the same commit and selection
- **THEN** explain same-Topic reuse, carried Budget and no second charge for completed steps

## ADDED Requirements

### Requirement: The Health Code Inspections guide explains scoped reads and spending

The existing guide SHALL describe the files each graded subject reads, scanner review and fallback, skipped and unfinished subjects, model choices and the finding Budget in customer language. Explain the separate finishing reserve and unchanged score, badge and trend after partial reads. Use existing product controls and coverage details without new notices or dialogs.

#### Scenario: A reader checks which files Carl reads

- **WHEN** a reader compares Performance, Security and Quality
- **THEN** the guide lists each subject’s domain, supporting evidence and which subjects read the full selection
- **AND** explain the test, fixture, example and eval exclusions and exceptions for Quality and Secrets in code

#### Scenario: An owner reviews a quote

- **WHEN** an owner sees a $102.46 estimate
- **THEN** explain that finding issues can cost up to $153.69 with up to $30 reserved separately to finish
- **AND** explain that kind limits and available funds can reduce the allowance, the hold is not the bill and a Budget stop publishes the issues and unread subjects

#### Scenario: An owner compares models

- **WHEN** the matched evaluations determine the Performance, Quality and Tech Stack default for full and incremental reads
- **THEN** name the actual default reader and script writer and explain that Fable remains selectable for those kinds
- **AND** preserve the Security restriction and update the estimate examples for the selected default
