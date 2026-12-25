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

- **WHEN** the owner repeats an error-interrupted read at the same commit and selection
- **THEN** explain same-Topic reuse, carried Budget and no second charge for completed steps

## ADDED Requirements

### Requirement: The docs explain Carl's Calendar

The docs SHALL have a Carl's Calendar page that says what the calendar shows, how the Edit Carl's Schedule card changes
and pauses a topic's schedule, how to move one brew or all of them, how to skip one and put it back, who may, how time
time zones read, and how to subscribe to the private feed and reset it. The pages that explain a topic's schedule SHALL
name the every 2 weeks and the monthly frequencies and say that a schedule keeps the time zone it was saved from.

#### Scenario: A reader wants to move a brew

- **WHEN** a reader looks for how to change when a topic brews
- **THEN** the Carl's Calendar page says that a drop asks whether to move the next brew or all brews, that the Edit
  Carl's Schedule card's Day and Time move the next brew and its fields change them all, and that a brew stays inside
  its own day, week or month

#### Scenario: A reader wants to stop a topic for a while

- **WHEN** a reader looks for how to stop a topic's brews without changing its schedule
- **THEN** the Carl's Calendar page says that "Pause" in the Edit Carl's Schedule card stops every scheduled brew
  until it is turned off

#### Scenario: A reader wants their brews in another calendar

- **WHEN** a reader looks for how to see their schedule in Google Calendar, Apple Calendar or Outlook
- **THEN** the page gives the steps to copy the private link and subscribe by url, says that the link is read-only
  and private, and says that a reset stops the earlier link

#### Scenario: A reader asks why a topic brews at an odd hour

- **WHEN** a reader looks for how the scheduled time is read
- **THEN** the docs say that a schedule runs in the time zone it was saved from, that a topic made before time zones
  were kept shows in the reader's own time zone, and that saving its schedule stores that time zone

#### Scenario: A reader looks for the monthly frequency

- **WHEN** a reader opens the page that explains a topic's frequency
- **THEN** it lists daily, weekdays, weekly, every 2 weeks and monthly, and says that an every 2 weeks or a monthly
  topic takes none of the plan's daily topics

