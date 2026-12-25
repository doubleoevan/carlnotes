# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: A Performance inspection is scheduled on a chosen weekday of a UTC month`
- TO: `### Requirement: A Performance inspection is scheduled on a chosen weekday of a month in its Topic's time zone`
- FROM: `### Requirement: A Topic of a monthly inspection kind has one scheduled Inspection in a UTC month`
- TO: `### Requirement: A Topic of a monthly inspection kind has one scheduled Inspection in a month of its Topic's time zone`

## MODIFIED Requirements

### Requirement: An inspection Topic's edit form holds its name, schedule, visibility, Team, image, tags, and workspaces

The edit form of an inspection Topic, titled "Edit your inspection", SHALL offer its name, the new inspection dialog's
schedule field, its Team, its image, its tags, and its workspaces table last, on the web and in the app, and its
visibility unless its kind fixes it, and `performance` fixes none. It SHALL have no prompt field, no Sources, no max
results, and no podcast switch, and its edit SHALL open the form with no choice and no chat panel.

#### Scenario: The owner opens the edit form

- **WHEN** the owner opens an inspection Topic's edit form on the web or in the app
- **THEN** it is titled "Edit your inspection" and shows the name, the schedule, the visibility, the Team, the image,
  the tags, and the workspaces table at the bottom
- **AND** it shows no prompt field, no Sources, no max results, and no podcast switch

#### Scenario: The owner moves the schedule

- **WHEN** the owner saves the second Friday at 2:00 PM from the edit form on a device whose time zone is `UTC`
- **THEN** the Topic's scheduled week is `second`, its scheduled day is `friday`, its scheduled time is `14:00`, and
  its time zone is `UTC`, and its Clipboard card reads "Monthly on the second Friday at 2:00 PM UTC"

#### Scenario: The owner moves the schedule from another time zone

- **WHEN** the owner saves the second Friday at 2:00 PM from the edit form on a device in `America/Los_Angeles`
- **THEN** the Topic's scheduled time is `14:00` and its time zone is `America/Los_Angeles`, and its Clipboard card
  reads "Monthly on the second Friday at 2:00 PM PT"

#### Scenario: The owner saves a new pick with the form

- **WHEN** the owner switches on a workspace in the edit form and saves
- **THEN** the pick is saved before the Topic's other fields, and a refused pick shows under the table and keeps the
  form open with nothing else saved

#### Scenario: The edit opens the form with no choice

- **WHEN** the owner picks the edit of an inspection Topic, on the web or in the app
- **THEN** the form opens, and no choice between the form and the chat is shown

#### Scenario: The owner renames the Topic

- **WHEN** the owner saves a new name from the edit form
- **THEN** the Topic has the new name, and its Inspection Repository, its module paths, and its schedule are as they
  were

#### Scenario: The owner changes the tags

- **WHEN** the owner saves new tags from the edit form
- **THEN** the Topic has the new tags, as any Topic's edit saves them

### Requirement: A Performance inspection is scheduled on a chosen weekday of a month in its Topic's time zone

A Topic whose plan sets a monthly frequency for its inspection kind SHALL be scheduled at its
`scheduledTime` on the first, second, third, fourth, or last `scheduledDayOfWeek` of a month, as its Topic
Repository's `scheduledWeekOfMonth` names, with the time, the day and the month read in its Topic's time zone, the
first such moment after its last Inspection started, in a month with no scheduled Inspection yet. A Schedule Change
SHALL replace one month's moment with the instant it was moved to, or remove it. A new one SHALL default to the first
Monday at 09:00 in the time zone its creation names, or in `UTC` if it names none. A Topic created before time zones
were stored SHALL hold `UTC`. Its `frequency` SHALL NOT be read.

#### Scenario: The second and last weekdays of a month

- **GIVEN** a Topic scheduled on the second Monday at 09:00 UTC, and another on the last Monday
- **WHEN** December 2026 is read, whose Mondays are the 7th, 14th, 21st, and 28th
- **THEN** the first is scheduled on Monday December 14 at 09:00 UTC and the second on Monday December 28

#### Scenario: A manual Inspection leaves the next scheduled one in place

- **GIVEN** a Topic scheduled on the first Monday at 09:00 UTC whose scheduled Inspection started on Monday December 7,
  2026
- **WHEN** an editor starts a manual Inspection on December 20
- **THEN** the Topic is next scheduled on Monday January 4, 2027 at 09:00 UTC

#### Scenario: A Topic created after its month's first scheduled weekday

- **WHEN** an inspection Topic scheduled on the first Monday at 09:00 UTC is created on December 10, 2026
- **THEN** its first Inspection starts at creation, and it is first scheduled on Monday January 4, 2027 at 09:00 UTC

#### Scenario: A later time picked after the month's scheduled Inspection

- **GIVEN** a Topic whose scheduled Inspection started on Monday December 7, 2026 at 09:00 UTC and succeeded
- **WHEN** its editor moves its scheduled time to 18:00
- **THEN** it is not scheduled again in December, and it is next scheduled on Monday January 4, 2027 at 18:00 UTC

#### Scenario: An inspection Topic takes no daily Topic

- **GIVEN** an inspection Topic, whose `frequency` column holds the default
- **WHEN** the owner's daily Topics are counted against their daily topic limit
- **THEN** the inspection Topic is not counted, and it is never shown as paused for that limit

#### Scenario: A Topic in Los Angeles

- **GIVEN** a Topic scheduled on the first Monday at 09:00 in `America/Los_Angeles`
- **WHEN** January 2027 is read
- **THEN** the Topic is scheduled on Monday January 4, 2027 at 17:00 UTC, which is 9:00 AM in Los Angeles

#### Scenario: The month is the Topic's, not UTC's

- **GIVEN** a Topic scheduled on the last Thursday at 20:00 in `America/Los_Angeles`
- **WHEN** December 2026 is read
- **THEN** the Topic is scheduled on Thursday December 31 at 8:00 PM in Los Angeles, which is January 1, 2027 at
  04:00 UTC, and that Inspection is December's

### Requirement: A Topic of a monthly inspection kind has one scheduled Inspection in a month of its Topic's time zone

A Topic with a monthly inspection frequency SHALL never be
scheduled for a second scheduled Inspection in one month of its Topic's time zone. The rule SHALL count a scheduled
Inspection of that month that succeeded or is under way. It SHALL NOT count a failed one, and it SHALL NOT count a
`creation` or a manual Inspection. Weekly inspections follow their weekday in the Topic's time zone independently.

#### Scenario: Never twice in a UTC month

- **GIVEN** a Performance inspection Topic whose scheduled Inspection started on Monday March 1, 2027 and succeeded
- **WHEN** the sweep reaches the Topic later in March
- **THEN** the Topic is not scheduled again in March, and it is scheduled on Monday April 5, 2027

#### Scenario: A failed scheduled Inspection does not count

- **GIVEN** a Topic whose scheduled Inspection started on March 1 and failed
- **WHEN** the sweep reaches the Topic on March 2
- **THEN** the month rule does not hold the Topic back, and its one retry starts in March

#### Scenario: A manual Inspection does not count

- **GIVEN** a Topic scheduled on the first Monday at 09:00 UTC whose last scheduled Inspection started on February 1,
  2027 and whose manual Inspection started on Monday March 1, 2027 at 08:00 UTC
- **WHEN** the sweep reaches the Topic at 09:00 that day
- **THEN** the month rule does not hold it back, because no scheduled Inspection has started in March

#### Scenario: A kind with a shorter frequency

- **WHEN** the plan sets a weekly frequency for an inspection kind
- **THEN** the month rule does not hold its Topics back, and each is scheduled on its chosen weekday in its Topic's
  time zone

#### Scenario: An Inspection that starts in the next UTC month

- **GIVEN** a Topic scheduled on the last Thursday at 20:00 in `America/Los_Angeles` whose December Inspection
  started on January 1, 2027 at 04:00 UTC and succeeded
- **WHEN** the sweep reaches the Topic on Thursday January 28, 2027 at 8:00 PM in Los Angeles
- **THEN** the month rule does not hold it back, because the earlier Inspection is December's in the Topic's time
  time zone

### Requirement: A failed scheduled Inspection is scheduled again a day later, once

A scheduled Inspection that fails SHALL be scheduled again one day after it started, once. A failed Inspection is not
counted by the month rule, so that rule SHALL NOT hold the retry back. A retry at the same commit SHALL resume the
finding pass from its checkpoint, as `inspection-findings` rules. If the retry fails too, the Topic SHALL wait for its
next scheduled moment after the retry started.

#### Scenario: The retry starts

- **GIVEN** a scheduled Inspection that started and failed on day 30
- **WHEN** the sweep reaches the Topic on day 31
- **THEN** one more scheduled Inspection starts, in the same month or the next

#### Scenario: The retry resumes at the same commit

- **GIVEN** a scheduled Inspection that failed at step 31 of its finding pass at `abc1234`
- **WHEN** its retry pins `abc1234` a day later with the same module paths
- **THEN** the finding pass goes on from the stored step, with the Budget already spent

#### Scenario: The retry fails

- **GIVEN** a Topic scheduled on the first Monday whose scheduled Performance Inspection failed on Monday March 1,
  2027 and whose retry failed on March 2
- **WHEN** the sweep reaches the Topic on March 3
- **THEN** it starts nothing, and the Topic is next scheduled on Monday April 5, 2027

### Requirement: Plan and kind determine frequency

Free public Quality and future free Tech Stack always use monthly frequency. For paid work, Quality follows Performance.
The system SHALL resolve frequency from the plan and kind for previews, scheduled checks, estimates and push
eligibility. Web, mobile, API and MCP SHALL use `frequency` for the inspection schedule in previews and repository
details. Unbuilt kinds SHALL never start. A push kind on a public URL without an installation SHALL use weekly
scheduling.

#### Scenario: Weekly slot

- **WHEN** a Growth Performance Topic is due at its chosen weekday and time in its Topic's time zone
- **THEN** start at most once in that Sunday to Saturday week of the Topic's time zone apart from the existing
  failed-start retry

#### Scenario: No installation

- **WHEN** a push-enabled kind has only a public URL
- **THEN** show and use weekly until an active installation exists

#### Scenario: Push classification

- **WHEN** a verified push starts work
- **THEN** record scheduled trigger with push origin, using scheduled speech and mutual exclusion

### Requirement: The free public repository allowance follows the monthly schedule

Each signed-in owner SHALL have one free monthly Quality inspection for a public GitHub repo. The Topic defaults to
private and follows ordinary visibility rules. The platform funds the inspection under daily limits. It uses no ordinary
Topic slot and remains monthly after a plan downgrade. A paused Topic keeps its allowance. Require a public GitHub URL
and pause on loss of public access.

#### Scenario: The first inspection

- **WHEN** the owner chooses a free inspection on any plan, including Growth and Scale
- **THEN** start with a full read and use monthly scheduling in the Topic's time zone thereafter

#### Scenario: A changed default branch

- **WHEN** the monthly check sees a new commit
- **THEN** use an incremental read against the last success subject to the existing full-read safety rules

#### Scenario: An unchanged default branch

- **WHEN** the monthly check sees the last successful commit
- **THEN** skip work, reservation, model calls and publication

#### Scenario: Tech Stack ships later

- **WHEN** free public Tech Stack becomes available
- **THEN** give it its own identical monthly schedule without consuming the Quality allowance

#### Scenario: No duplicate conversion

- **WHEN** an owner wants paid Quality on the same repository
- **THEN** offer explicit conversion after paid checks, showing the paid frequency and preserving Topic history,
  weekday, time and visibility while releasing the free allowance

### Requirement: A weekly Tech Stack inspection refreshes external evidence

A due Tech Stack Topic SHALL refresh once per week of its Topic's time zone even at the same commit, subject to payment,
access and the established retry policy. This exception supersedes the unchanged-commit skip for this kind.

#### Scenario: No commit moved

- **WHEN** the only change is an upstream release
- **THEN** show the new evidence once and reuse valid code evidence

#### Scenario: Quiet week

- **WHEN** the weekly check succeeds without news
- **THEN** publish the short edition and prevent another delivery for that slot


## ADDED Requirements

### Requirement: A paused schedule starts no scheduled Inspection

An inspection Topic whose schedule is paused, one whose `schedule_paused_at` is set, SHALL start no scheduled
Inspection and no retry while it stays paused, whatever its kind's frequency. Its Inspect button SHALL still start one,
and turning the pause off SHALL let the next scheduled moment start as before.

#### Scenario: A paused monthly inspection Topic

- **GIVEN** a monthly inspection Topic scheduled on the first Monday at 09:00 whose owner paused its schedule
- **WHEN** the sweep reaches the first Monday at 09:00
- **THEN** no Inspection starts, and Carl's Calendar shows no upcoming Inspection for it

### Requirement: The inspection schedule field offers five weeks and shows the Topic's time zone

The inspection schedule field, in the new inspection dialog and in the edit form, SHALL offer the first, second,
third, fourth and last week of a month. It SHALL show the Topic's time zone by the rules the Topic's schedule fields
follow, and a save that changes the schedule SHALL store the time zone of the browser or the device that saved it.

#### Scenario: The fourth week

- **WHEN** an owner saves the fourth Wednesday at 9:00 AM
- **THEN** December 2026's scheduled Inspection is on Wednesday December 23, and not on December 30

#### Scenario: A new inspection Topic from Los Angeles

- **WHEN** an owner whose browser is in `America/Los_Angeles` creates an inspection Topic with the default schedule
- **THEN** the Topic holds the first Monday at 09:00 in `America/Los_Angeles`, and its Clipboard card reads "Monthly
  on the first Monday at 9:00 AM PT"

#### Scenario: An inspection Topic that existed before

- **WHEN** a user in `America/Los_Angeles` opens the page of an inspection Topic created before time zones were stored,
  scheduled on the first Monday at 17:00 in `UTC`, in December
- **THEN** its Clipboard card reads "Monthly on the first Monday at 9:00 AM PT", and its Inspections start when they
  did
