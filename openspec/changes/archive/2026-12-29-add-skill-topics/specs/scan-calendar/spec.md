# Spec Delta

## MODIFIED Requirements

### Requirement: The schedule card counts the Scans left this month

The schedule card SHALL count the scheduled Scans and the scheduled Inspections that have yet to start in the current
UTC month on the Topics the user owns or may edit. It SHALL leave out a skipped one, every one of a paused schedule,
and every followed Topic. It SHALL show the count beside
its heading as "· 12 brews", with "· 1 inspection" after it if any Inspection is left. Show Skill Scans separately as Skill or Skills after Inspections and subtract them from the ordinary Scan count. The count SHALL NOT change with
a filter, a view, or the dates in view.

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

### Requirement: A Filters menu narrows the calendar by kind, frequency and Topic

The calendar SHALL filter its entries in a Filters menu: "Brews", "Inspections", "Skills" and "Followed topics", then a
"Frequency" group of "Daily", "Weekly" and "Monthly", then a "Topics" group of each listed Topic in name order. Skills SHALL control past and upcoming Skill Scans independently of the ordinary Scan filter. Each
choice SHALL show or hide its entries, and the menu SHALL stay open while the user changes it. With every choice
checked it SHALL show every entry of the listed Topics.

#### Scenario: Inspections hidden

- **WHEN** the user clears "Inspections" in the Filters menu
- **THEN** every Inspection leaves the calendar and every Scan stays

#### Scenario: One Topic cleared

- **WHEN** the user clears "Coffee science" in the Filters menu
- **THEN** every entry of Coffee science leaves the calendar and every other Topic's entries stay

#### Scenario: Only Skills

- **WHEN** a user keeps only Skills among the three kinds
- **THEN** show only the permitted Skill Scans with their usual schedule controls and preserve the frequency, followed and Topic filters

### Requirement: The Filters menu's kinds and frequencies show icons

Brews SHALL show the brews icon, Inspections the inspection icon, Skills the package icon, Followed topics the followed icon, Daily lucide's
clock, Weekly lucide's calendar-days and Monthly lucide's calendar-clock. A Topic's choice SHALL show no icon.

#### Scenario: The icons

- **WHEN** a user opens the Filters menu
- **THEN** Brews shows the brews icon, Inspections the inspection icon, Skills the package icon, Followed topics the followed icon, and Daily,
  Weekly and Monthly a clock, a calendar and a calendar with a clock
