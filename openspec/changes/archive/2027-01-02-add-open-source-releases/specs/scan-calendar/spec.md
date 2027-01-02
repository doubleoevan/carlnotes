# Spec Delta

## MODIFIED Requirements

### Requirement: The schedule card counts the Scans left this month

The schedule card SHALL count runs still due this UTC month on Topics the user owns or may edit. Exclude skipped runs,
paused schedules and followed Topics. Beside the heading, show ordinary Scans as "· 12 brews", then Inspections if any
as "· 1 inspection", then Skill Scans if any as Skill or Skills, then Scans of the Releases Topic if any as Releases.
Count each run once. The counts SHALL stay the same across filters, views and visible dates.

#### Scenario: A skip lowers the count

- **GIVEN** a schedule card that reads "· 12 brews"
- **WHEN** the user skips one upcoming Scan
- **THEN** the schedule card reads "· 11 brews"

#### Scenario: Inspections are named apart

- **WHEN** 12 scheduled Scans and 1 scheduled Inspection have yet to start this month
- **THEN** the schedule card reads "· 12 brews" and "· 1 inspection"

#### Scenario: A filter leaves the count alone

- **WHEN** the user clears every Topic but one in the Filters menu
- **THEN** the count stays as it was

#### Scenario: A pause lowers the count

- **WHEN** the owner of a daily Topic with 19 scheduled Scans left this month turns on its Pause
- **THEN** the count falls by 19

#### Scenario: A Skill runs on the same day

- **WHEN** two ordinary Scans, one Skill Scan and one Inspection remain
- **THEN** show two ordinary Scans, one Inspection and one Skill with each cost counted once

#### Scenario: The Releases Topic runs this month

- **WHEN** two ordinary Scans, one Skill Scan and four Scans of the Releases Topic remain
- **THEN** show two ordinary Scans, one Skill and "· 4 Releases", with each cost counted once

### Requirement: A Filters menu narrows the calendar by kind, frequency and Topic

The Filters menu SHALL list Brews, Inspections, Skills, Releases and Followed topics, then Frequency with Daily, Weekly
and Monthly, then Topics in name order. Each choice SHALL show or hide matching entries without closing the menu. Skills
and Releases SHALL each control the past and future Scans of their kind independently of Brews. Selecting all choices
SHALL show every entry for the listed Topics.

#### Scenario: Inspections hidden

- **WHEN** the user clears "Inspections" in the Filters menu
- **THEN** every Inspection leaves the calendar and every Scan stays

#### Scenario: One Topic cleared

- **WHEN** the user clears "Coffee science" in the Filters menu
- **THEN** every entry of Coffee science leaves the calendar and every other Topic's entries stay

#### Scenario: Only Skills

- **WHEN** a user keeps only Skills among the four kinds
- **THEN** show only the permitted Skill Scans with their usual schedule controls and preserve the frequency, followed
  and Topic filters

### Requirement: The Filters menu's kinds and frequencies show icons

Brews SHALL show the brews icon, Inspections the inspection icon, Skills the cpu-ai icon, Releases the rocket, Followed
topics the followed icon, Daily lucide's clock, Weekly lucide's calendar-days and Monthly lucide's calendar-clock. A
Topic's choice SHALL show no icon.

#### Scenario: The icons

- **WHEN** a user opens the Filters menu
- **THEN** Brews shows the brews icon, Inspections the inspection icon, Skills the cpu-ai icon, Releases the rocket,
  Followed topics the followed icon, and Daily, Weekly and Monthly a clock, a calendar and a calendar with a clock
