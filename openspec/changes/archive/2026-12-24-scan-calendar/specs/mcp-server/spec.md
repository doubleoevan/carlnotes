# Spec Delta

## ADDED Requirements

### Requirement: Three calendar tools follow the existing tools

The server SHALL advertise `read_scan_calendar`, `move_scan` and `skip_scan` after every tool it advertised before,
and every earlier tool SHALL keep its name and its place. Each description SHALL name Carl and CarlNotes and list its
phrases: `read_scan_calendar` what's on my calendar and when does this topic brew next, `move_scan` move this brew,
and `skip_scan` skip this brew. An anonymous caller SHALL get the sign-in message from all three.

#### Scenario: The tool list

- **WHEN** a client lists tools
- **THEN** the three calendar tools are the last three, and every earlier tool is where it was

#### Scenario: An anonymous caller

- **WHEN** a client with no credentials calls any of the three
- **THEN** the result is the sign-in message, and nothing is read or changed

### Requirement: read_scan_calendar reads the caller's schedule

`read_scan_calendar` SHALL return the caller's calendar for the dates the call names, or the next seven days if it
names none: each past and each upcoming Scan and Inspection with its Topic, kind, state and start, each Topic's
schedule sentence, and the count of Scans left this month. It SHALL give each start as an instant and as a local
time in the Topic's time zone, or in the time zone the call names.

#### Scenario: The next week

- **WHEN** the owner of a daily Topic and a monthly inspection Topic calls the tool with no dates
- **THEN** the result lists the daily Topic's Scans for the next seven days and the Inspection if it falls inside
  them, each with its start, and each Topic's schedule sentence with its time zone

#### Scenario: A skipped Scan

- **WHEN** Friday's Scan was skipped
- **THEN** the result lists Friday's Scan as skipped and names who skipped it

#### Scenario: Dates past a year away

- **WHEN** the caller asks for dates in the year 9999
- **THEN** the result says the dates must fall within a year of today and reads nothing

### Requirement: read_scan_calendar reads the caller's Topics and leaves out followed ones by default

`read_scan_calendar` SHALL read the Topics the caller owns or edits through a Team, and the Topics they follow only if
the call sets `followed`. A Topic whose schedule is paused SHALL show its past runs and no upcoming Scan or
Inspection.

#### Scenario: Followed Topics

- **WHEN** a caller who follows a Topic calls the tool with no `followed`, and then with `followed` set
- **THEN** the first result leaves the followed Topic out, and the second lists it

#### Scenario: A paused Topic

- **WHEN** the owner of a daily Topic whose schedule is paused calls the tool for the next seven days
- **THEN** the result lists no upcoming Scan for the Topic

### Requirement: read_scan_calendar returns the month's estimate

`read_scan_calendar` SHALL return, for the Topics the caller pays for, the month's estimate the calendar page shows:
the cost so far, the forecast, and each Topic's cost so far, scheduled Scans or Inspections left and estimate. It
SHALL return no dollars for a Topic the caller does not pay for.

#### Scenario: The caller's own Topics

- **GIVEN** a caller whose daily Topic has cost $4.20 this month with 19 scheduled Scans left at $0.35 a Scan
- **WHEN** they call the tool
- **THEN** the result gives $4.20 so far, a forecast of $6.65 and an estimate of $10.85, with the Topic's own row

#### Scenario: A teammate's Topic

- **WHEN** the caller may edit a Team Topic that another member owns
- **THEN** the result lists that Topic's Scans and gives no cost and no estimate for it

### Requirement: move_scan and skip_scan follow the calendar's rules

`move_scan` SHALL move one scheduled Scan or Inspection, or all of a Topic's, and `skip_scan` SHALL skip one or put a
skipped one back. Both SHALL apply the calendar's rules: who may change a schedule, the period a move stays inside, the
quarter hour, and no move of one into the past, while a move of them all may land on a passed time. A refused call SHALL
change nothing and say why in plain words. A saved one SHALL show on the calendar and in the news as any Schedule Change
does.

#### Scenario: Skip a Scan by name and day

- **GIVEN** a user who owns a daily Topic named "AI News"
- **WHEN** they ask their assistant to skip Friday's brew of AI News, and the assistant calls `skip_scan` with the
  Topic and Friday's date
- **THEN** Friday's Scan is skipped, the result says so, the calendar shows it struck through, and no Scan starts on
  Friday

#### Scenario: Move one Scan

- **WHEN** the owner calls `move_scan` with the Topic, Friday's date and 2:00 PM that day
- **THEN** Friday's Scan moves to 2:00 PM, and every other day keeps its time

#### Scenario: Move them all

- **WHEN** the owner calls `move_scan` for a weekly Topic with a Thursday at 4:00 PM and asks for all
- **THEN** the Topic is scheduled weekly on Thursday at 16:00

#### Scenario: Move them all to a passed time

- **WHEN** the owner of a daily Topic at 5:00 PM calls `move_scan` at 3:00 PM with today's date, 1:00 PM today and
  all
- **THEN** the Topic is scheduled daily at 13:00, and its next Scan starts at 1:00 PM tomorrow

#### Scenario: A blocked move

- **WHEN** a call asks to move a daily Topic's Friday Scan to Saturday
- **THEN** nothing changes, and the result says "A daily brew can't be moved to a different day."

#### Scenario: A follower calls

- **WHEN** a follower calls `move_scan` or `skip_scan` on a followed Topic
- **THEN** nothing changes, and the result says that only the Topic's owner and its Team may change its schedule

### Requirement: The Topic Tools take the monthly frequency and a time zone

`create_topic` and `edit_topic` SHALL accept the `biweekly` frequency with a day, the `monthly` frequency with a day and
a week of the month, and a time zone for the schedule. A biweekly creation runs from the week of its first slot. Their
descriptions SHALL list the frequencies from the one list the apps read. An edit that names no time zone SHALL keep the
Topic's time zone, and a creation that names none SHALL store `UTC`.

#### Scenario: A monthly Topic from a tool

- **WHEN** a caller creates a Topic as monthly on the last Friday at 2:00 PM in `America/Los_Angeles`
- **THEN** the Topic holds `monthly`, `last`, Friday, 14:00 and `America/Los_Angeles`, and the result reads "Monthly
  on the last Friday at 2:00 PM PT"

#### Scenario: A biweekly Topic from a tool

- **WHEN** a caller edits a Topic to biweekly on Monday at 9:00 AM in `America/Los_Angeles`
- **THEN** the Topic holds `biweekly`, Monday, 09:00 and `America/Los_Angeles`, and the result reads "Every 2 weeks on
  Monday at 9:00 AM PT"

#### Scenario: An edit that names no zone

- **GIVEN** a Topic at 09:00 in `America/Los_Angeles`
- **WHEN** a caller edits its scheduled time to 10:00 and names no time zone
- **THEN** the Topic holds 10:00 in `America/Los_Angeles`
