# topic-scheduling Specification

## Purpose
TBD - created by archiving change add-topic-scheduling. Update Purpose after archive.

## Requirements

### Requirement: A topic's frequency is daily, weekdays, weekly, biweekly, or monthly
A topic's `frequency` SHALL be one of `daily`, `weekdays`, `weekly`, `biweekly`, or `monthly`, which copy names Daily,
Weekdays, Weekly, Every 2 weeks and Monthly, in that order. Every topic SHALL carry a scheduled time of day, a topic
whose frequency is weekly, biweekly or monthly SHALL additionally carry a scheduled day of week, a biweekly topic SHALL
carry the Sunday of a week it runs in, and a monthly topic SHALL carry a scheduled week of the month: `first`,
`second`, `third`, `fourth`, or `last`. A new topic SHALL default to daily at 9:00 AM; a weekly or biweekly topic SHALL
default its day to Monday, and a monthly topic SHALL default to the first Monday. `biweekly` and `monthly` SHALL be
offered on every plan, Free included, wherever a Topic's frequency is chosen or named: the Topic's edit, the chat that
makes a Topic, and the tools. A save that sets biweekly SHALL take the week of the first slot on or after the save,
and a save that keeps biweekly and its day SHALL keep its week.

#### Scenario: A new topic gets the default schedule
- **WHEN** a user creates a topic without changing the schedule fields
- **THEN** it saves as daily, scheduled for 9:00 AM

#### Scenario: A weekly topic carries a day
- **WHEN** a user sets a topic's frequency to weekly without picking a day
- **THEN** it saves with Monday as the scheduled day

#### Scenario: A monthly topic carries a week and a day
- **WHEN** a user sets a topic's frequency to monthly and picks the second Wednesday at 9:00 AM
- **THEN** it saves as monthly with `second` as the scheduled week and Wednesday as the scheduled day, and its Scans
  are scheduled on the second Wednesday of each month

#### Scenario: A biweekly topic runs every other week
- **WHEN** a user in `America/Los_Angeles` sets a topic to Every 2 weeks on Monday at 9:00 AM on Wednesday December 9,
  2026
- **THEN** it saves as biweekly with Monday and the week of Sunday December 13, 2026, and its Scans are scheduled on
  Monday December 14 and December 28, 2026 and January 11, 2027

#### Scenario: A biweekly topic keeps its weeks
- **GIVEN** a biweekly topic that runs in the week of Sunday December 13, 2026
- **WHEN** an editor changes only its time on Tuesday December 15, 2026
- **THEN** its next Scan is still on Monday December 28, 2026

#### Scenario: A monthly topic's defaults
- **WHEN** a user sets a topic's frequency to monthly without picking a week or a day
- **THEN** it saves with the first Monday

### Requirement: The edit modal offers a time picker matching the scheduled-tasks pattern
The edit-topic modal's Frequency field SHALL show, beside the frequency select, a time-of-day control showing the
selected time (for example "9:00 AM") that opens a list of every 30-minute increment across the full day, closing once a
time is chosen. Every option, AM and PM alike, SHALL be genuinely reachable by scrolling the open list — not just
present in the markup behind a scroll container that doesn't actually respond to the user's input. A day-of-week select
SHALL appear beside it only while frequency is weekly, biweekly or monthly, and a week-of-month select only while it is
monthly. The frequency select SHALL list Every 2 weeks between Weekly and Monthly. A scheduled time that is off the half
hour, which a move on the calendar can set, SHALL show as the selected time.

#### Scenario: Picking a time closes the list
- **WHEN** the user opens the time control and selects a slot
- **THEN** the control shows the new time and the list closes

#### Scenario: A PM time is reachable
- **WHEN** the user opens the time control and scrolls or navigates toward the end of the list
- **THEN** a PM option is reachable and selectable, the same as any AM option

#### Scenario: The day control appears only for weekly
- **WHEN** the user changes frequency from weekly to daily or to weekdays
- **THEN** the day-of-week select disappears, and reappears with its prior value if they switch back to weekly or on
  to biweekly or monthly

#### Scenario: The week control appears only for monthly
- **WHEN** the user changes frequency to monthly, and then to weekly
- **THEN** the week-of-month select shows beside the day-of-week select, and then disappears

#### Scenario: A time off the half hour
- **GIVEN** a topic whose scheduled time a move on the calendar set to 2:15 PM
- **WHEN** an editor opens the edit modal
- **THEN** the time control reads "2:15 PM", and a save that changes no schedule field keeps 2:15 PM

### Requirement: The topic's schedule renders as a sentence
The topic detail page's Artisanal Blend card SHALL render a topic's schedule as a sentence naming the frequency, the
time, the time zone, and — for weekly and biweekly — the day, and for monthly the week and the day: for example "Daily
at 9:00 AM PT", "Weekly on Monday at 9:00 AM UTC", "Every 2 weeks on Monday at 9:00 AM PT" or "Monthly on the second
Wednesday at 9:00 AM PT". The sentence SHALL read the same for every viewer, on the page, in an email and in a tool's
result, whatever time zone the viewer is in, except that a Topic still in `UTC` SHALL read on a page in the viewer's own
time zone at the same moment.

#### Scenario: A weekly topic's schedule names its day
- **WHEN** the owner opens a weekly topic's page
- **THEN** the Schedule row reads "Weekly on <day> at <time> <zone>", not just the frequency word

#### Scenario: A monthly topic's schedule names its week and day
- **WHEN** anyone opens the page of a topic scheduled monthly on the last Friday at 14:00 in `America/Los_Angeles`
- **THEN** the Schedule row reads "Monthly on the last Friday at 2:00 PM PT"

#### Scenario: The sentence names the Topic's zone for every viewer
- **GIVEN** a daily topic at 09:00 in `America/New_York`
- **WHEN** a viewer in `America/Los_Angeles` and a viewer in `UTC` open its page
- **THEN** both read "Daily at 9:00 AM ET"

#### Scenario: A Topic still in UTC reads in the viewer's zone
- **GIVEN** a daily topic at 17:00 in `UTC`
- **WHEN** a viewer in `America/Los_Angeles` opens its page in December, and a viewer in `UTC` opens it
- **THEN** the first reads "Daily at 9:00 AM PT", and the second reads "Daily at 5:00 PM UTC"

### Requirement: Setting a daily frequency is gated by the plan's daily topic limit

Every path that sets a Topic's frequency SHALL enforce the daily topic limit from `authorization`: both creating a Topic and changing an existing Topic's frequency. The edit path is the one that gets missed, and missing it makes the limit meaningless — a user held to one daily Topic at creation could otherwise create three weekly ones and switch them over.

The check SHALL run before the Topic is written, so a rejected change leaves the Topic exactly as it was.

Only a save that **moves** a Topic onto a daily frequency SHALL take a slot. A Topic already on one SHALL keep the slot it holds and SHALL be saveable regardless of how many daily Topics its owner has, including more than their plan allows. An owner can hold more than their limit — by downgrading, or by having had the Topics before the limit existed — and counting a Topic that already holds a slot as taking a new one would lock such an owner out of editing their own Topics at all, down to a rename.

Moving between the two daily frequencies SHALL take nothing either, since both draw on the same slot.

#### Scenario: Creating past the limit is rejected

- **GIVEN** a user whose daily Topics already fill their limit
- **WHEN** they create a Topic with a daily or weekdays frequency
- **THEN** the creation is rejected and no Topic row is written

#### Scenario: Switching an existing topic past the limit is rejected

- **GIVEN** the same user, with a weekly Topic
- **WHEN** they change that Topic's frequency to daily
- **THEN** the change is rejected and the Topic keeps its weekly frequency

#### Scenario: Editing a topic that is already daily still saves

- **GIVEN** a user at their daily topic limit
- **WHEN** they edit one of those daily Topics without changing its frequency
- **THEN** the save succeeds, since it takes no new daily slot

#### Scenario: An owner past their limit can still edit the Topics they hold

- **GIVEN** an owner holding more daily Topics than their plan allows, after a downgrade
- **WHEN** they rename one of those Topics, leaving its daily frequency alone
- **THEN** the save succeeds, and only a Topic moving onto a daily frequency is ever rejected

#### Scenario: Moving between the two daily frequencies takes nothing

- **GIVEN** a user at their daily topic limit
- **WHEN** they change one of those Topics from `daily` to `weekdays`
- **THEN** the save succeeds, since both frequencies draw on the slot it already holds

#### Scenario: Moving a topic off a daily frequency frees a slot

- **GIVEN** a user at their daily topic limit
- **WHEN** they change one of those Topics to weekly and then set another to daily
- **THEN** both changes succeed

### Requirement: A rejected daily frequency explains itself and offers the way up

A rejection SHALL be surfaced to the user in the product's own voice, SHALL name the limit as a number rather than gesturing at it, and SHALL offer a path to the pricing page.

The user is being told they cannot have something, at the moment they asked for it, so it SHALL say what the limit is and what would raise it.

#### Scenario: The rejection names the number

- **WHEN** a user is rejected a daily frequency
- **THEN** the message states how many Topics their plan runs on a daily schedule, and links to pricing

#### Scenario: The rejection does not read as an error

- **WHEN** the rejection is shown
- **THEN** it reads as the product speaking, not as a validation failure or a stack trace

### Requirement: A topic's schedule holds a time zone

Every Topic SHALL hold an IANA time zone beside its scheduled time, and its schedule SHALL be read in that time zone. A
save that changes the frequency, the scheduled time, the scheduled day or the scheduled week SHALL store the time time
zone of the browser or the device that saved it. A save that changes none of them SHALL leave the time zone as it was. A
Topic that existed before this rule SHALL hold `UTC` until a save stores the device's time zone at the same moment.

#### Scenario: A schedule saved from Los Angeles

- **WHEN** a user whose browser is in `America/Los_Angeles` saves a Topic as daily at 9:00 AM
- **THEN** the Topic holds 09:00 in `America/Los_Angeles`, and its Scans are scheduled at 9:00 AM in Los Angeles in
  winter and in summer

#### Scenario: An existing Topic takes the browser's zone

- **GIVEN** a Topic that existed before time zones were stored and holds daily at 17:00 in `UTC`
- **WHEN** its owner saves its edit from a browser in `America/Los_Angeles` in December
- **THEN** the Topic holds 09:00 in `America/Los_Angeles`, the moment it ran before

#### Scenario: A teammate in another zone saves the time

- **GIVEN** a Team Topic at 09:00 in `America/Los_Angeles`
- **WHEN** a member whose device is in `America/New_York` saves 10:00 AM
- **THEN** the Topic holds 10:00 in `America/New_York`

### Requirement: The schedule fields show the Topic's time zone

The schedule fields SHALL show the scheduled time as the Topic's time zone reads it. A Topic still in `UTC` SHALL start
in the device's time zone at the same moment, with no line. If any other time zone is not the device's, the fields SHALL
name the Topic's time zone and offer a button that sets the schedule to the device's time zone at the same clock time.

#### Scenario: A Topic in UTC opened in Los Angeles

- **WHEN** a user in `America/Los_Angeles` opens the edit of a Topic that holds 17:00 in `UTC` in December
- **THEN** the time control reads "9:00 AM", and no line names a time zone

#### Scenario: A Topic in New York opened in Los Angeles

- **WHEN** a user in `America/Los_Angeles` opens the edit of a Topic that holds 09:00 in `America/New_York`
- **THEN** the time control reads "9:00 AM", a line names Eastern Time, and a button offers Pacific Time

#### Scenario: The button moves the schedule to the device's zone

- **WHEN** that user presses the button and saves
- **THEN** the Topic holds 09:00 in `America/Los_Angeles`

#### Scenario: The zones match

- **WHEN** a user in `America/Los_Angeles` opens the edit of a Topic that holds `America/Los_Angeles`
- **THEN** the fields show no time zone line and no button

### Requirement: A biweekly or monthly topic takes no daily Topic

A `biweekly` or a `monthly` Topic SHALL NOT count against its owner's daily topic limit, as a `weekly` Topic does not,
and it SHALL never show as paused for that limit. A budget cutoff SHALL never schedule it more often than its own
frequency: the cutoff that turns daily Scans weekly SHALL leave it as it is.

#### Scenario: A user at the limit adds a monthly Topic

- **WHEN** a user who holds as many daily Topics as their plan allows saves a new Topic as monthly
- **THEN** the save succeeds, and none of their Topics is paused for it

#### Scenario: A cutoff never speeds up a monthly Topic

- **GIVEN** an owner past the month's daily Scans cutoff with a monthly Topic and a biweekly Topic
- **WHEN** the sweep runs
- **THEN** each is scheduled only at its own slot, once in its month and once in its two weeks

### Requirement: The edit form holds the schedule's Pause

An existing Topic's edit form, and an inspection Topic's, SHALL show a Pause switch at the right end of the frequency
selects' row if it fits, or on its own line at the left under the selects if not, on the web and in the app. While it is on, the selects SHALL look muted, and a change to one SHALL turn it off. The form's save
SHALL store the Pause with the rest of the Topic, through the same pause writer the schedule card uses. A new Topic's
form SHALL show no Pause.

#### Scenario: The switch's label and place

- **WHEN** an editor opens a paused Topic's edit form
- **THEN** the switch reads "Paused", and it reads "Pause" once turned off. It sits at the right end of the selects' row,
  or on its own line at the left under the selects if the row is too full for it

#### Scenario: Pausing from the edit form

- **WHEN** an editor turns on Pause in a weekly Topic's edit form and saves
- **THEN** the Topic's schedule is paused, the sweep starts none of its Scans, and the form opens with Pause on next
  time

#### Scenario: A change to a select turns the Pause off

- **GIVEN** a paused Topic's edit form
- **WHEN** the editor picks a new time
- **THEN** the Pause switch turns off, the selects are no longer muted, and the save stores the new time with the
  schedule resumed

#### Scenario: A new Topic

- **WHEN** a user opens the form for a new Topic
- **THEN** it shows no Pause
