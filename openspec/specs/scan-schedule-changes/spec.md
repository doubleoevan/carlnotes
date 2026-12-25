# scan-schedule-changes Specification

## Purpose
Lets the people who edit a Topic move or skip one scheduled Scan or Inspection, move them all, or pause the schedule,
while one period never holds two.

## Requirements

### Requirement: A Schedule Change moves or skips one scheduled Scan or Inspection, or moves them all

A Schedule Change SHALL be one of three kinds: a move of one scheduled Scan or Inspection to a new instant, a skip of
one, or a move of them all that rewrites the Topic's schedule. It SHALL record its Topic, who made it, and the date
of the scheduled Scan it changes, read in the Topic's time zone. A move or a skip of one SHALL leave every other
scheduled Scan of the Topic where it was.

#### Scenario: One Scan moves

- **GIVEN** a daily Topic scheduled at 9:00 AM
- **WHEN** an editor drops Friday's Scan on 2:00 PM and picks the one slot in the drop dialog
- **THEN** Friday's Scan starts at 2:00 PM, and Thursday's and Saturday's start at 9:00 AM

#### Scenario: One Scan is skipped

- **WHEN** an editor skips Friday's Scan
- **THEN** no scheduled Scan of the Topic starts on Friday, and Saturday's starts at its time

### Requirement: A move stays inside its own period

A move of one scheduled Scan or Inspection SHALL stay inside its period, read in the Topic's time zone: its day for a
daily Topic, its Sunday to Saturday week for a weekdays or a weekly Topic or a weekly Inspection, its two weeks for a
biweekly Topic, and its month for a monthly one. It SHALL NOT land on a day that holds another scheduled Scan of the
same Topic.

#### Scenario: A daily Scan and another day

- **WHEN** an editor drags a daily Topic's Friday Scan to Saturday
- **THEN** the drop is blocked, and the Scan returns to Friday

#### Scenario: A daily Scan and a new time

- **WHEN** an editor drags a daily Topic's Friday 9:00 AM Scan to Friday at 2:00 PM
- **THEN** the drop is valid

#### Scenario: A weekdays Scan and a taken weekday

- **WHEN** an editor drags a weekdays Topic's Tuesday Scan to Wednesday, which holds Wednesday's own Scan
- **THEN** the drop is blocked

#### Scenario: A weekdays Scan and a free day

- **WHEN** an editor drags a weekdays Topic's Friday Scan to Saturday of the same week
- **THEN** the drop is valid

#### Scenario: A weekly Scan and the next week

- **WHEN** an editor drags a weekly Topic's Monday Scan to a day of the following week
- **THEN** the drop is blocked, and a drop on Thursday of its own week is valid

#### Scenario: A biweekly Scan and its off week

- **GIVEN** a biweekly Topic whose Monday December 14, 2026 Scan records the weeks of December 13 and 20
- **WHEN** an editor drags that Scan to Thursday December 24, 2026, and then to Monday December 28, 2026
- **THEN** the first drop is valid, and the second is blocked

#### Scenario: A monthly Scan and the next month

- **WHEN** an editor drags a monthly Topic's December Scan to January 4
- **THEN** the drop is blocked, and a drop on December 30 is valid

### Requirement: No one Scan moves into the past, and a time snaps to 15 minutes

A move of one SHALL be refused with "That time has passed. Pick a later one." if its new instant has passed. A move of
them all MAY land on a passed time of the slot's own period, because it rewrites the schedule's rule and the next slot
follows the new time. A skip, and the return of a skipped or a moved Scan, SHALL be refused if the scheduled time it
would restore or remove has passed. A moved time SHALL fall on a quarter hour.

#### Scenario: A drop in the past

- **WHEN** an editor at 3:00 PM on Tuesday drags today's 5:00 PM Scan of a daily Topic to 1:00 PM today
- **THEN** the one Scan does not move, and the dialog asks only "That time has passed. Move all future brews for this
  topic to Tuesday at 1:00 PM?"

#### Scenario: A move of one in the past

- **WHEN** an editor at 3:00 PM on Thursday drags a weekdays Topic's Friday Scan to 1:00 PM on Thursday
- **THEN** the drop is refused with "That time has passed. Pick a later one.", and the Scan returns to Friday

#### Scenario: A drag snaps

- **WHEN** an editor drags a Scan in the Week view and lets go between 10:00 AM and 10:15 AM
- **THEN** the Scan lands on 10:00 AM or on 10:15 AM, whichever is nearer

#### Scenario: A time off the quarter hour

- **WHEN** a request asks to move a Scan to 10:07 AM
- **THEN** the request is rejected and nothing changes

### Requirement: A Schedule Change names a slot within a year of today

A Schedule Change's slot date and new time SHALL each fall within a year of now. A change outside that SHALL be refused
with a 400 through the page and with a message through a tool, and SHALL save nothing.

#### Scenario: A skip years ahead

- **WHEN** a request skips a daily Topic's slot on a date five years away
- **THEN** the skip is refused and no Schedule Change is saved

### Requirement: A blocked drop returns the entry to its place

Every entry SHALL start a drag. While the drag is over the view, the web SHALL outline the slot where the entry would
land in the Day and Week views and fill that day in the Month view. A blocked drop SHALL return the entry to the place
it had, change nothing, and show a toast that says why in plain words, with "inspection" for "brew" on an inspection
Topic. An entry that may not move at all is refused on its drop by the scan-calendar capability's lines.

#### Scenario: Dragging over a blocked day on the web

- **WHEN** an editor drags a daily Scan over another day in the Week view on the web and lets go
- **THEN** the slot where it would land shows outlined during the drag, the Scan returns to its place, and a toast
  reads "A daily brew can't be moved to a different day."

#### Scenario: The refusal lines

- **WHEN** a drop breaks a move rule
- **THEN** its toast reads "A daily brew can't be moved to a different day.", "That day already has a brew for this
  topic.", "A weekly brew can't be moved to a different week.", "A brew every 2 weeks can't be moved to a different
  two weeks.", "A monthly brew can't be moved to a different month." or "That time has passed. Pick a later one."

#### Scenario: A past Scan

- **WHEN** an editor drags a past Scan and lets go
- **THEN** the Scan returns to its place, and a toast reads "That brew already ran."

### Requirement: A valid drop asks whether it moves the one Scan or them all

A valid drop SHALL hold the entry where it was dropped and open a dialog titled "Update the schedule" that asks "Move
the next brew to Friday at 2:00 PM or all brews for this topic?", or "this brew" for a later slot. Its choices SHALL
be "Cancel" at the left, "Next brew" or "This brew", and a highlighted "All brews". The one-slot choice SHALL save a
move of that one Scan and leave the schedule as it was, "All brews" SHALL save a move of them all, and "Cancel" SHALL
change nothing.

#### Scenario: A drop inside its own day

- **GIVEN** a daily Topic whose next Scan is Friday's at 9:00 AM
- **WHEN** an editor drops Friday's Scan on 2:00 PM that day and picks "Next brew"
- **THEN** the dialog first asks "Move the next brew to Friday at 2:00 PM or all brews for this topic?", then Friday's
  Scan moves to 2:00 PM, and every other day's Scan stays at 9:00 AM

#### Scenario: A drop that moves them all

- **WHEN** an editor drops a daily Topic's Friday 9:00 AM Scan on 2:00 PM that day and picks "All brews"
- **THEN** the Topic is scheduled daily at 2:00 PM, and a toast reads "Moved future brews." with "Undo"

#### Scenario: Cancel

- **WHEN** an editor drops a Scan and picks "Cancel" in the dialog
- **THEN** the entry returns to its place, and nothing changes

#### Scenario: A later slot of an inspection Topic

- **WHEN** an editor drops a weekly inspection Topic's Inspection two weeks ahead on another day of its week
- **THEN** the dialog asks "Move this inspection to Thursday at 9:00 AM or all inspections for this topic?" with
  "Cancel", "This inspection" and "All inspections"

### Requirement: A drop on a passed time asks only to move them all

A drop on a passed time of the slot's own period, on a schedule that a move of them all may rewrite, SHALL leave out
the one-slot choice and ask only "That time has passed. Move all future brews for this topic to Tuesday at 12:30 PM?"
with "Cancel" at the left and "All brews".

#### Scenario: A passed time on a daily Topic

- **WHEN** an editor at 3:00 PM on Tuesday drops today's 5:00 PM Scan of a daily Topic on 12:30 PM and picks "All
  brews"
- **THEN** the Topic is scheduled daily at 12:30 PM, and its next Scan shows on Wednesday at 12:30 PM

### Requirement: A weekdays Scan dropped on another day moves at once

A weekdays Scan dropped on another day of its week SHALL move that one Scan at once with no dialog, because a weekdays
schedule has no day to rewrite.

#### Scenario: A weekdays Scan dropped on Saturday

- **WHEN** an editor drops a weekdays Topic's Friday Scan on Saturday of the same week
- **THEN** that one Scan moves to Saturday with no dialog, and every other weekday keeps its Scan

### Requirement: A move of them all rewrites the schedule

A move of them all, which the drop dialog's "All brews" and `move_scan` ask for, SHALL set the Topic's scheduled time
to the new time for every frequency, the scheduled day too for a weekly schedule, the scheduled day and the week that
holds the new time for a biweekly one, and the scheduled day and week of the month for a monthly one.
It SHALL read the new time in the call's time zone and store that time zone. It SHALL never change the frequency.

#### Scenario: A daily Topic

- **WHEN** an editor in `America/Los_Angeles` moves a daily Topic's Scan and all its later ones to 2:00 PM
- **THEN** the Topic is scheduled daily at 14:00 in `America/Los_Angeles`, and every later day's Scan shows at 2:00 PM

#### Scenario: A weekly Topic

- **WHEN** an editor moves a weekly Topic's Monday 9:00 AM Scan and all its later ones to Thursday at 4:00 PM
- **THEN** the Topic is scheduled weekly on Thursday at 16:00

#### Scenario: A biweekly Topic

- **WHEN** an editor moves a biweekly Topic's Monday December 14, 2026 Scan and all its later ones to Thursday December
  24, 2026 at 4:00 PM
- **THEN** the Topic is scheduled every 2 weeks on Thursday at 16:00 from the week of Sunday December 20, 2026, and its
  next Scan shows on Thursday January 7, 2027

#### Scenario: A monthly Topic moved to the 30th

- **GIVEN** a Topic scheduled monthly on the second Wednesday
- **WHEN** an editor moves its Scan and all its later ones to Wednesday December 30, 2026
- **THEN** the Topic is scheduled on the last Wednesday of a month, and January's Scan shows on Wednesday January 27,
  2027

#### Scenario: A monthly Topic moved to the 23rd

- **WHEN** an editor moves a monthly Topic's Scan and all its later ones to Wednesday December 23, 2026
- **THEN** the Topic is scheduled on the fourth Wednesday of a month, because the 1st to the 7th are the first week,
  the 8th to the 14th the second, the 15th to the 21st the third, the 22nd to the 28th the fourth, and the 29th to
  the 31st the last

#### Scenario: The frequency stays

- **WHEN** an editor moves any Scan, alone or with all its later ones
- **THEN** the Topic's frequency is what it was before the drop

### Requirement: A schedule save clears the moves it replaces

A save that changes a Topic's frequency, scheduled time, scheduled day, scheduled week or time zone, from the
calendar, the Topic's edit or a tool, SHALL delete the Topic's moves of one scheduled Scan whose new time has yet to
come. It SHALL keep the Topic's skips.

#### Scenario: A move of them all after a move of one

- **GIVEN** a daily Topic whose Friday Scan was moved to 2:00 PM and whose Saturday Scan was skipped
- **WHEN** an editor on Wednesday moves them all to 11:00 AM
- **THEN** Friday's Scan shows at 11:00 AM, and Saturday's stays skipped

### Requirement: An editor may pause a Topic's schedule

A user who may edit a Topic SHALL be able to pause its schedule and turn the pause off again from the calendar's
schedule card. A pause SHALL be stored as the time it began on the Topic and SHALL take the next schedule version,
so a pause from a stale read is refused as a conflict. While a schedule is paused no scheduled Scan or Inspection of
the Topic SHALL start, the calendar and the feed SHALL show none upcoming, and no count or estimate SHALL hold one.

#### Scenario: A paused Topic starts nothing on its schedule

- **GIVEN** a daily Topic at 9:00 AM whose owner paused its schedule on Monday
- **WHEN** the sweep runs on Tuesday at 9:00 AM
- **THEN** it starts no Scan for the Topic, and the calendar shows no upcoming entry for it

### Requirement: A pause keeps the schedule

A pause SHALL keep the Topic's schedule, its moves and its skips, and turning it off SHALL bring back every slot that
has yet to come. A manual Scan or Inspection SHALL still start while the schedule is paused.

#### Scenario: The pause is turned off

- **WHEN** the owner turns the pause off on Wednesday at 8:00 AM
- **THEN** Wednesday's 9:00 AM Scan shows outlined again and starts at 9:00 AM

#### Scenario: A manual Scan while paused

- **WHEN** the owner of a paused Topic presses Brew on its page
- **THEN** the Scan starts, and the schedule stays paused

### Requirement: A move or a skip shows a toast with Undo

A saved move or skip SHALL show a toast that says what changed and offers "Undo". Undo SHALL restore the schedule the
change replaced: the one Scan's place, or the Topic's earlier schedule with the moves that the move of them all cleared,
and its toast SHALL read "Undone.". A change that is not saved SHALL return the entry to its place and show a toast that
says why in plain words.

#### Scenario: The toasts

- **WHEN** an editor moves one Scan, moves them all, skips one, and puts it back
- **THEN** the toasts read "Moved to Friday at 2:00 PM.", "Moved future brews.", "Skipped Friday's brew." and
  "Friday's brew is back.", each with "Undo"

#### Scenario: Undo a move of one

- **WHEN** an editor drops Friday's Scan on 2:00 PM, picks "Next brew" and picks "Undo" on the toast
- **THEN** Friday's Scan shows at 9:00 AM again

#### Scenario: Undo a move of them all

- **GIVEN** a daily Topic at 9:00 AM whose Friday Scan was moved to 2:00 PM
- **WHEN** an editor moves them all to 11:00 AM and picks "Undo"
- **THEN** the Topic is scheduled daily at 9:00 AM again, and Friday's Scan shows at 2:00 PM

#### Scenario: A change that fails

- **WHEN** a move cannot be saved
- **THEN** the entry returns to its place, and a toast says why without a code or a status number

### Requirement: Whoever may edit a Topic may change its schedule

A user who may edit a Topic SHALL be able to move, skip and pause its scheduled Scans and Inspections: its owner, and a
leader or a member of the Team that holds it, by the rules the Topic's edit follows. A follower SHALL NOT, and a
member of a Team the Topic is only shared with SHALL NOT. A refused request SHALL change nothing.

#### Scenario: A teammate moves a Team Topic's Scan

- **WHEN** a member of the Team that holds a Topic moves one of its Scans
- **THEN** the move is saved

#### Scenario: A follower

- **WHEN** a follower's request asks to move or to skip a followed Topic's Scan
- **THEN** the request is refused and the schedule is unchanged

### Requirement: A change made from a stale schedule is refused

Each request that changes a Topic's schedule from the calendar or a tool SHALL name the schedule version it read. If
the Topic's schedule has changed after that version, the request SHALL be refused as a conflict and SHALL change
nothing. The calendar SHALL then show a toast that says someone else changed the schedule, and read the dates in view
again.

#### Scenario: Two people move the same Scan

- **GIVEN** two editors who both have the calendar open on the same week
- **WHEN** the first moves Friday's Scan to 2:00 PM, and the second then moves it to 4:00 PM without a refresh
- **THEN** the second move is refused, the second editor sees a toast, their calendar shows the Scan at 2:00 PM, and
  the Scan starts at 2:00 PM

#### Scenario: An edit of the Topic counts

- **WHEN** one editor saves a new scheduled time in the Topic's edit, and another then moves a Scan from a calendar
  loaded before that save
- **THEN** the move is refused as a conflict

### Requirement: A changed entry names who changed it

For a user who may edit the Topic, the schedule card's "Next brew" section of a moved or a skipped slot SHALL name who
made the change as "Moved by" or "Skipped by" with their avatar and username linked to their profile, and an entry's
name for a screen reader SHALL end with the same words. For a user who may edit the Topic the section's "Skip" switch
SHALL be on for a skipped slot, and turning it off SHALL put the slot back while the skipped time has yet to come.

#### Scenario: A teammate's skip

- **WHEN** a member loads a Topic whose next Scan their teammate maria skipped
- **THEN** the card's "Next brew" section reads "Skipped by" with maria, and its "Skip" switch is on

#### Scenario: Skip turned off

- **WHEN** an editor turns off "Skip" for Friday's skipped Scan on Wednesday
- **THEN** a toast reads "Friday's brew is back.", Friday's Scan shows outlined at its time again, and it starts on
  Friday

### Requirement: Only an editor sees who changed a slot

A follower, and a user in a block with the change's author either way, SHALL see a moved or a skipped slot without
the name of who changed it.

#### Scenario: A follower sees no name

- **WHEN** a follower shows a public Team Topic whose Friday Scan a member skipped
- **THEN** the Friday entry reads as skipped and names no one, and a user blocked by or blocking the member sees no
  name either

### Requirement: The schedule's readers read Schedule Changes

The scan sweep, the inspection schedule, the calendar's count of Scans left this month, and the inspection estimates
SHALL read a Topic's Schedule Changes. A skipped Scan or Inspection SHALL NOT start, SHALL NOT be counted as left,
and SHALL NOT be reserved by an estimate. A moved one SHALL start at its new instant and not at its scheduled time.

#### Scenario: A moved Scan starts once

- **GIVEN** a daily Topic at 9:00 AM whose Friday Scan was moved to 2:00 PM
- **WHEN** the sweep runs on Friday at 9:00 AM and again at 2:00 PM
- **THEN** it starts no Scan at 9:00 AM and one Scan at 2:00 PM

#### Scenario: A skipped Inspection

- **GIVEN** a monthly inspection Topic whose January Inspection was skipped
- **WHEN** January's estimate is read, and the sweep reaches the Topic on its January day
- **THEN** the estimate reserves no scheduled Inspection for the Topic in January, and no Inspection starts

#### Scenario: A moved Inspection

- **GIVEN** a monthly inspection Topic scheduled on the first Monday whose January Inspection was moved to Thursday
  January 14
- **WHEN** the sweep reaches the Topic on Monday January 4, and again on January 14 at the moved time
- **THEN** no Inspection starts on January 4, and one starts on January 14
