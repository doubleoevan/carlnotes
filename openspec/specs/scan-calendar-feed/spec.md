# scan-calendar-feed Specification

## Purpose
Lets a user subscribe to their scan schedule from Google Calendar, Apple Calendar or Outlook through one private,
read-only iCal url.

## Requirements

### Requirement: Each user has one private calendar feed url

The calendar page's "Subscribe" button SHALL open a dialog titled "Add Carl to your Calendar" that offers the signed-in
user one feed url that holds a secret token and ends in `.ics`. The url SHALL be created the first time the user asks
for it and SHALL stay the same until it is reset. A request for the url SHALL need no session. A request with an unknown
token SHALL get a not found response that says nothing about any user.

#### Scenario: A calendar app reads the feed

- **WHEN** a calendar app with no session requests the url
- **THEN** it gets a `text/calendar` document

#### Scenario: An unknown token

- **WHEN** a request names a token no user holds
- **THEN** the response is not found

### Requirement: The feed dialog copies the link

The dialog SHALL say "Add this link to Google Calendar, Apple Calendar or Outlook and your brews show up there." and
offer a filled "Copy link" button that copies the url. The button SHALL read "Link copied" for a moment after a copy,
and a copy that fails SHALL show "The link couldn't be copied. Try again." The dialog SHALL show no line about the
link being private.

#### Scenario: The user copies the url

- **WHEN** a user opens the feed dialog on the calendar page and presses "Copy link"
- **THEN** the url is on the clipboard, and the button reads "Link copied"

#### Scenario: A copy that fails

- **WHEN** the clipboard refuses the url
- **THEN** the dialog shows "The link couldn't be copied. Try again."

### Requirement: A reset replaces the feed url

A reset SHALL give the user a new url after a confirmation, and the earlier url SHALL get a not found response from
then on.

#### Scenario: The earlier url stops

- **GIVEN** a calendar app subscribed to a user's feed url
- **WHEN** the user resets the feed and confirms
- **THEN** the dialog shows a new url, and the app's next request to the earlier url gets not found

### Requirement: The feed lists each scheduled Topic as one recurring event

The feed SHALL hold one recurring event for each Topic the user owns or their Teams hold that has a schedule,
scheduled inspection Topics among them. It SHALL leave out a followed Topic, an inspection Topic that starts on a
push, a Topic whose schedule is paused, and a Topic paused for the daily topic limit. Each event SHALL be named for
its Topic, link to the Topic's page, and last 15 minutes.

#### Scenario: Owned and Team Topics

- **GIVEN** a user who owns two scheduled Topics, belongs to a Team that holds one, and follows one more
- **WHEN** the feed is read
- **THEN** it holds three recurring events, each with its Topic's name and a url to its Topic's page

#### Scenario: A push inspection

- **WHEN** the user owns an inspection Topic that starts on a push
- **THEN** the feed holds no event for it

#### Scenario: A paused schedule

- **WHEN** the user turns on a Topic's Pause in the calendar's schedule card
- **THEN** the feed's next read holds no event for it, and the event returns once the Pause is turned off

### Requirement: A schedule maps to a recurrence rule in the Topic's time zone

Each event SHALL start at the Topic's scheduled time with its time zone as the `TZID`, and the feed SHALL define each
time zone it names. A daily schedule SHALL repeat with `FREQ=DAILY`, a weekdays one with
`FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`, a weekly one with `FREQ=WEEKLY` and its day, a biweekly one with
`FREQ=WEEKLY;INTERVAL=2` and its day from a `DTSTART` in a week it runs in, and a monthly one with
`FREQ=MONTHLY` and its numbered day, such as `BYDAY=2WE` or `BYDAY=-1WE`.

#### Scenario: A weekdays Topic in Los Angeles

- **WHEN** the feed holds a weekdays Topic at 09:00 in `America/Los_Angeles`
- **THEN** its event has `DTSTART;TZID=America/Los_Angeles` at 09:00, the rule `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`,
  and the feed has a `VTIMEZONE` for `America/Los_Angeles`

#### Scenario: Monthly rules

- **WHEN** the feed holds one Topic on the second Wednesday and one on the last Wednesday
- **THEN** their rules are `FREQ=MONTHLY;BYDAY=2WE` and `FREQ=MONTHLY;BYDAY=-1WE`

#### Scenario: A biweekly rule

- **WHEN** the feed holds a biweekly Topic on Monday at 09:00 in `UTC` whose week starts on Sunday December 13, 2026
- **THEN** its event starts on Monday December 14, 2026 at 09:00 with the rule `FREQ=WEEKLY;INTERVAL=2;BYDAY=MO`

#### Scenario: The time holds across daylight saving

- **GIVEN** a daily Topic at 09:00 in `America/Los_Angeles`
- **WHEN** a calendar app expands its event across March 14, 2027 and across November 7, 2027
- **THEN** every occurrence starts at 9:00 AM in Los Angeles, before and after each change

### Requirement: A skip maps to EXDATE and a move of one to RECURRENCE-ID

A skipped scheduled Scan or Inspection SHALL appear as an `EXDATE` of its Topic's event. A move of one SHALL appear as
a second event with the same `UID`, a `RECURRENCE-ID` of the scheduled start it replaces, and the new start.

#### Scenario: A skipped Scan

- **WHEN** Friday's Scan of a daily Topic is skipped
- **THEN** the Topic's event has an `EXDATE` at Friday's scheduled start, and a calendar app shows no event that day

#### Scenario: A moved Scan

- **WHEN** Friday's Scan of a daily Topic at 9:00 AM is moved to 2:00 PM
- **THEN** the feed holds an event with the Topic's `UID`, a `RECURRENCE-ID` at Friday 9:00 AM and a start at Friday
  2:00 PM, and a calendar app shows Friday's event at 2:00 PM alone

### Requirement: The feed is a valid read-only iCalendar document

The feed SHALL parse in a standard iCalendar reader as RFC 5545: lines end in CRLF, a line over 75 bytes is folded,
and text is escaped. It SHALL hold the schedule alone, with no past Scan, no Finding and no cost. No request to the
feed url SHALL change anything.

#### Scenario: A Topic name with a comma

- **WHEN** a Topic is named "AI news, weekly; the good parts"
- **THEN** a standard reader returns that exact name as the event's summary

#### Scenario: Nothing is written

- **WHEN** a calendar app sends an edit or a delete to the feed url
- **THEN** the request is rejected and the schedule is unchanged

### Requirement: The feed token stays out of logs and analytics

A path the api reports to its logs, its monitoring or its analytics SHALL show the feed url with its token replaced,
as the private podcast feed's token is.

#### Scenario: A reported path

- **WHEN** a request to a feed url is logged or reported
- **THEN** the reported path holds a placeholder where the token was
