# Spec Delta

## ADDED Requirements

### Requirement: The current time line runs behind the entries

The Day and Week views SHALL draw the current time line behind the entries, so it never crosses an entry's title or
image.

#### Scenario: A running entry at the current time

- **GIVEN** a Scan that started at 10:15 AM and still runs
- **WHEN** a user opens the Day view at 10:30 AM
- **THEN** the line shows at each side of the entry, and nothing crosses the entry's title

## MODIFIED Requirements

### Requirement: An entry shows its Topic's image and title

An entry SHALL show its Topic's image at the thumbnail size, with the placeholder the Topic image already has and no
inspection badge, and the Topic's title. In the Week and Month views on a phone an entry
SHALL show its whole image alone, scaled to its column, with a skipped one muted, and its name for a screen
reader SHALL still hold the Topic's name. The Day and Week views SHALL give each hour enough height that an
entry shows its whole thumbnail. A press anywhere on an entry SHALL load its Topic into the schedule card and SHALL
NOT open the Topic's page. On the web every entry SHALL show the move cursor.

#### Scenario: A press on an entry

- **WHEN** a user clicks an entry's image or its title, or taps the entry on a phone
- **THEN** the entry's Topic loads into the schedule card, and the Topic's page does not open

#### Scenario: The move cursor

- **WHEN** the pointer rests on an upcoming Scan, and then on a past Scan
- **THEN** both show the move cursor

#### Scenario: An inspection Topic's entry

- **WHEN** a user opens a week that holds an Inspection
- **THEN** its entry shows the Topic's image with no inspection badge

#### Scenario: A phone's Week view

- **WHEN** a user opens the Week view on a phone 375 points wide
- **THEN** each entry shows its whole image or mug inside its column and no title, and a skipped entry is
  more muted than a past one

### Requirement: A press or a drop loads its Topic into the Edit Carl's Schedule card

A press on an entry, or a drop of one, SHALL load its Topic into the schedule card. While a Topic is loaded a dashed
line SHALL sit under the card's heading, and with none loaded the card SHALL show no line. At desktop width, with no
Topic loaded and an entry on the calendar, the card SHALL show "Pick anything on the calendar to see or change its
schedule." under its heading. On a phone, and on an empty calendar, it SHALL show no such text. The loaded
Topic SHALL show as its search result row: its title linked to its page with its note button, the month's estimate as
"$10.85 this month" at the title's end for a user who pays for it, its image, its counts, and its latest Podcast
Episode's film and pill.

#### Scenario: A press loads the Topic

- **WHEN** an editor presses an upcoming Scan of a daily Topic
- **THEN** the card shows a dashed line under its heading, the Topic's row, its Frequency fields with Pause, and its
  "Next brew" section with Day, Time and Skip

#### Scenario: No Topic loaded

- **WHEN** a user opens the calendar and presses no entry
- **THEN** the card shows its heading, the count and the estimate, with no dashed line under them, and at desktop
  width the text about picking an entry

### Requirement: The estimate opens a breakdown by Topic

A press on the estimate SHALL open a breakdown titled "Your topics this month" with one row for each Topic the user
pays for under the columns "Topic", "Spent", "Brews left" and "Estimate", and a "Total" row. It SHALL show nothing
else: no budget, no overage and no warning. On a phone 375 points wide at the default text size all four columns SHALL
show without scrolling sideways.

#### Scenario: One row for each Topic

- **GIVEN** a user who pays for a daily Topic and an inspection Topic
- **WHEN** they press the estimate
- **THEN** the breakdown lists each Topic with its cost so far, its Scans or Inspections left and its estimate, and
  a total that equals the schedule card's estimate

#### Scenario: A large estimate

- **GIVEN** a user whose estimate is past their plan's monthly budget
- **WHEN** they press the estimate
- **THEN** the breakdown shows the same rows and total, and no budget, no overage and no warning

#### Scenario: The breakdown on a phone

- **WHEN** a user presses the estimate on a phone 375 points wide
- **THEN** the "Topic", "Spent", "Brews left" and "Estimate" columns all show inside the breakdown

### Requirement: A running entry is locked, a retry is a dashed ghost, and a skipped one is struck through

A running Scan or Inspection SHALL show as running. The one retry that follows a failed scheduled Inspection SHALL
show as a dashed entry at the time it will start. A skipped occurrence SHALL show struck through at the time it held.
Where an entry shows its image alone, a skipped one SHALL show muted instead.

#### Scenario: A running Scan

- **WHEN** a Topic's Scan is running
- **THEN** its entry reads as running

#### Scenario: A failed scheduled Inspection

- **GIVEN** a scheduled Inspection that started on Monday at 9:00 AM and failed
- **WHEN** the user opens that week
- **THEN** Monday's entry shows filled and failed, and a dashed entry shows on Tuesday at 9:00 AM

#### Scenario: A skipped Scan

- **WHEN** an editor skips Friday's Scan
- **THEN** Friday's entry shows struck through, and no outlined entry shows that day
