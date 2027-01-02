# scan-calendar Specification

## Purpose
Shows every Scan and Inspection a user can see on one calendar, past and upcoming, so the schedule the sweep keeps is
the schedule the user reads.

## Requirements

### Requirement: The calendar opens from the user menu at /calendar

The user menu on the web and in the app SHALL hold a "Calendar" row with the calendar-days icon right after the
Account row. The row SHALL open `/calendar`, and the page SHALL be titled "Calendar". The page SHALL need a
signed-in user.

#### Scenario: The menu row opens the page

- **WHEN** a signed-in user picks "Calendar" in the user menu on the web or in the app
- **THEN** `/calendar` opens titled "Calendar", and the row shows as selected while the page is open

#### Scenario: A signed-out visitor

- **WHEN** a visitor with no session opens `/calendar`
- **THEN** the sign-in page shows, and it returns to `/calendar` after sign-in

### Requirement: The calendar has Day, Week and Month views

The calendar SHALL offer a Day, a Week and a Month view, and no Year view. It SHALL open in the Week view at desktop
width and in the Day view at phone width. The Day and Week views SHALL place an entry at its time of day and SHALL open
scrolled to two hours before the current hour, and the Month view SHALL list a day's entries in time order.

#### Scenario: The first view follows the width

- **WHEN** a user opens the calendar at desktop width, and another opens it on a phone
- **THEN** the first sees the Week view and the second sees the Day view

#### Scenario: The Day and Week views open near now

- **WHEN** a user opens the Week view at 3:40 PM
- **THEN** the view is scrolled so 1:00 PM is at its top

#### Scenario: Today returns to the present

- **GIVEN** a user who pressed next three times in the Month view
- **WHEN** they press Today
- **THEN** the Month view shows the current month

### Requirement: A calendar read covers at most 62 days within a year of today

A calendar read SHALL cover at most 62 days, and both its start and its end SHALL fall within a year of now. A read
outside that SHALL be refused with a 400 before it builds any entry.

#### Scenario: A range years ahead

- **WHEN** a request asks for the calendar from August 1 to September 1 of the year 9999
- **THEN** the read is refused with a 400 and builds no entry

### Requirement: The header and the row over the view hold the calendar's controls

The page's header SHALL hold the title with the Subscribe button as its one highlighted button. The month's card SHALL
sit at the left with Today, previous and next and the month's title at its top. The row over the view SHALL hold the
Filters menu at the left and a select of the Day, Week and Month views at the right. Today, the Filters menu, the view
select and a failed read's Try again SHALL be plain page buttons.

#### Scenario: A failed read

- **WHEN** the calendar cannot be read
- **THEN** "Carl couldn't open his calendar." shows centered above the month, with Try again as a plain page button
  whose refresh icon is highlighted

#### Scenario: The view select changes the view

- **GIVEN** a user at desktop width in the Week view of December 7 to 13, 2026
- **WHEN** they pick "Day" in the view select
- **THEN** the Day view shows the date they were on, and the select reads "Day"

### Requirement: A schedule card beside the month holds the count and the estimate

A card headed "Edit Carl's Schedule" SHALL fill the rest of the month's row with the count of Scans left and the
month's estimate, and SHALL drop under the month once the row is too narrow for both.

#### Scenario: The schedule card at desktop width and on a phone

- **WHEN** a user opens the calendar at desktop width, then on a phone
- **THEN** the schedule card sits beside the month at desktop width and under it on the phone

### Requirement: The row over the view names the date and the time zone

Between the Filters menu and the view select the row SHALL show the date in view, a dot and the time zone's name,
centered in the display font. On a phone the date SHALL read as m/d/yy.

#### Scenario: The date at desktop width

- **WHEN** a user at desktop width in `America/Los_Angeles` opens the Week view on December 11, 2026
- **THEN** the row over the view reads "Friday, December 11, 2026 · Pacific Time"

#### Scenario: The date on a phone

- **WHEN** a user on a phone in `America/Los_Angeles` opens the Day view of December 11, 2026
- **THEN** the row over the view reads "12/11/26 · Pacific Time"

### Requirement: A month above the view picks the dates

At every width the page SHALL show a month in a card above the Day, Week or Month view, inside the page's gutters as
the other pages are. The month SHALL mark today and the dates in view, and a press on a day SHALL show that day's
dates in the view.

#### Scenario: A day in the month moves the Week view

- **GIVEN** a user at desktop width in the Week view of December 7 to 13, 2026
- **WHEN** they press December 18 in the month above the view
- **THEN** the Week view shows December 14 to 20, and the month marks that week

#### Scenario: The month on a phone

- **WHEN** a user on a phone presses December 18 in the month above the Day view
- **THEN** the Day view shows December 18, and the month stays in its card above it

### Requirement: The calendar shows times in the device's time zone and names it

Every entry SHALL sit at its instant read in the time zone of the browser or the device, whatever time zone its Topic's
schedule holds. The row over the view SHALL name that time zone in plain words after the date, such as "Pacific Time".

#### Scenario: A Topic scheduled in another zone

- **GIVEN** a daily Topic scheduled at 09:00 in `UTC`
- **WHEN** a user whose device is in `America/Los_Angeles` opens the Week view in December
- **THEN** each of the Topic's entries sits at 1:00 AM, and the row over the view reads "Pacific Time" after the date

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

### Requirement: The calendar lists a user's own Topics, their Teams' Topics, and followed Topics behind a filter

The calendar SHALL list the Topics the user owns and the Topics their Teams hold, inspection Topics among them. It SHALL
list the Topics the user follows while "Followed topics" is checked in the Filters menu, and it SHALL be checked when
the page opens. A Topic the user may not edit SHALL be read-only: a drop of its entry SHALL be refused, and the
schedule card SHALL show its row and its schedule sentence and no fields.

#### Scenario: Followed topics is checked

- **WHEN** a user who follows three Topics opens the calendar
- **THEN** all three show, and none of the three shows once the user clears "Followed topics"

#### Scenario: A followed Topic is read-only

- **WHEN** a follower drags a followed Topic's upcoming Scan and lets go
- **THEN** the entry returns to its place, a toast reads "Only the topic's owner and its team can change its
  schedule.", and the schedule card shows the Topic's row and its schedule sentence with no fields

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

### Requirement: Each frequency falls under one Frequency filter

Daily SHALL cover the daily and the weekdays Topics, Weekly the weekly and the biweekly Topics, and Monthly the
monthly Topics, so every Topic falls under one choice. An inspection Topic SHALL go by its plan's frequency.

#### Scenario: Weekly covers every 2 weeks

- **WHEN** the user clears "Weekly" in the Filters menu
- **THEN** every entry of a weekly and of a biweekly Topic leaves the calendar, and the daily, weekdays and monthly
  Topics' entries stay

#### Scenario: A weekly inspection Topic

- **WHEN** the user clears "Weekly" while they own a Topic whose plan runs its inspection kind weekly
- **THEN** that Topic's Inspections leave the calendar

### Requirement: A past Scan or Inspection shows filled and muted

Every Scan and every Inspection that started inside the dates in view SHALL show as a filled entry at its start time,
whatever started it. A failed one SHALL be marked as failed. An entry whose drawn time has ended SHALL show muted. A
past Scan's note SHALL open from "Open brew" in the schedule card once a press loads its entry.

#### Scenario: A manual Scan shows too

- **GIVEN** a Topic with a scheduled Scan at 9:00 AM and a manual Scan at 3:10 PM on one day
- **WHEN** the user opens that day
- **THEN** both show filled, at 9:00 AM and at 3:10 PM

#### Scenario: A past Scan opens its note

- **WHEN** the user presses a past Scan's entry and picks "Open brew" in the schedule card
- **THEN** that Scan's note opens, as it does from the Topic page's scan history

### Requirement: An upcoming Scan or Inspection shows outlined at the time it will start

Each scheduled Scan and Inspection that has yet to start SHALL show as an outlined entry at the instant the sweep
will start it. The calendar SHALL read the Topic's schedule, its pause, its time zone, its Schedule Changes, the daily
topic limit and the daily Scans cutoff to place it. An inspection Topic that starts on a push SHALL show no upcoming
entry. A Topic whose schedule is paused SHALL show each slot it would have, outlined and muted, until the Pause is
turned off, and those entries SHALL add nothing to the counts or the estimate. An inspection Topic whose repository is
paused SHALL show no upcoming entry.

#### Scenario: A Topic paused for the daily topic limit

- **WHEN** a daily Topic is paused because its owner is over the daily topic limit
- **THEN** the calendar shows the Topic's past Scans and no upcoming entry

#### Scenario: A paused schedule

- **WHEN** an editor turns on a Topic's Pause in the schedule card
- **THEN** the calendar shows the Topic's past Scans and its upcoming slots outlined and muted, and the counts and the
  estimate leave them out until the Pause is turned off

#### Scenario: A paused entry opens the card

- **GIVEN** a weekly Topic whose Pause is on
- **WHEN** an editor presses its muted entry on Friday
- **THEN** the schedule card loads the Topic with Pause on, and turning it off makes the entry outlined again

#### Scenario: Past the daily Scans cutoff

- **GIVEN** an owner past December 2026's daily Scans cutoff whose daily Topic last succeeded on Wednesday December 9
- **WHEN** the owner opens the Month view on December 10
- **THEN** the Topic shows upcoming entries on December 16, 23 and 30 and on no other day of December, and daily
  entries again from the start of January in UTC

#### Scenario: A push inspection

- **WHEN** an inspection Topic starts its Inspections on a push
- **THEN** its past Inspections show and no upcoming entry shows

### Requirement: A running entry is locked, a retry is a dashed ghost, and a skipped one is struck through

A running Scan or Inspection SHALL show as running. The one retry that follows a failed scheduled Inspection SHALL show
as a dashed entry at the time it will start. A skipped occurrence SHALL show struck through and muted at the time it
held. Where an entry shows its image alone, a skipped one SHALL show more muted instead of struck through.

#### Scenario: A running Scan

- **WHEN** a Topic's Scan is running
- **THEN** its entry reads as running

#### Scenario: A failed scheduled Inspection

- **GIVEN** a scheduled Inspection that started on Monday at 9:00 AM and failed
- **WHEN** the user opens that week
- **THEN** Monday's entry shows filled and failed, and a dashed entry shows on Tuesday at 9:00 AM

#### Scenario: A skipped Scan

- **WHEN** an editor skips Friday's Scan
- **THEN** Friday's entry shows struck through and muted, and no outlined entry shows that day

### Requirement: Every entry drags, and a refused drop returns it with a toast that says why

Every entry SHALL drag. A drop of an entry that cannot move SHALL return the entry to its place and show a toast that
says why: a Topic the user may not edit, a running Scan or Inspection, one that already ran, a retry, an inspection
Topic that starts on a push, a skipped slot, and a slot of a paused schedule. A running Inspection SHALL read "This one
is running right now.", and an inspection Topic's lines SHALL say "inspection" for "brew". A drop of an upcoming slot
follows the scan-schedule-changes rules.

#### Scenario: A running Scan is dropped

- **WHEN** an editor drags a running Scan to a new time and lets go
- **THEN** the entry returns to its place, and a toast reads "This one is brewing right now."

#### Scenario: A past Scan is dropped

- **WHEN** an editor drags a past Scan to a new time and lets go
- **THEN** the entry returns to its place, and a toast reads "That brew already ran."

#### Scenario: A skipped Scan is dropped

- **WHEN** an editor drags a skipped Scan to a new time and lets go
- **THEN** the entry returns to its place, and a toast reads "This brew is skipped. Turn off Skip to move it."

#### Scenario: A paused Scan is dropped

- **WHEN** an editor drags a muted Scan of a paused Topic to a new time and lets go
- **THEN** the entry returns to its place, and a toast reads "This brew is paused. Unpause it to move it."

#### Scenario: A retry is dropped

- **WHEN** an editor drags the dashed retry of a failed scheduled Inspection and lets go
- **THEN** the entry returns to its place, and a toast reads "Carl retries this inspection on his own, so it stays
  put."

#### Scenario: A push inspection's run is dropped

- **WHEN** an editor drags a past Inspection of an inspection Topic that starts on a push and lets go
- **THEN** the entry returns to its place, and a toast reads "That inspection already ran."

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

### Requirement: The card's row opens a past Scan's note

For a past Scan the loaded Topic's row SHALL end in "Open brew", which opens that Scan's note, or "Carl couldn't find
that brew's note." if the note cannot be read.

#### Scenario: A past Scan's note

- **WHEN** a user presses a past Scan's entry and picks "Open brew" in the card
- **THEN** the Scan's note opens

### Requirement: An editor's card holds the schedule fields, the Pause and the next slot

For a user who may edit a Topic that has slots, the card SHALL show under the row the Topic edit's schedule fields, or
an inspection Topic's schedule field, with a switch that reads "Paused" while on and "Pause" while off at the right end
of the frequency selects' row if it fits, or on its own line at the left under the selects if not, as far below the
selects and above the next section as the selects sit below their label, then a "Next brew" section for the Topic's
next slot. While the schedule is paused the selects SHALL look muted, a change to one SHALL save
with the Pause turned off, and "Carl won't start a brew until you turn this off." SHALL show in place of that section.
An inspection Topic that starts on a push SHALL show its schedule field with On push picked and no next slot. A
follower's Topic SHALL show the schedule sentence alone.

#### Scenario: Pause

- **WHEN** an editor turns on Pause
- **THEN** a toast reads "Paused brews.", the selects look muted, the "Next brew" section gives way to "Carl won't
  start a brew until you turn this off.", and the Topic's upcoming entries turn muted

#### Scenario: A change to a select turns the Pause off

- **GIVEN** a weekly Topic whose Pause is on
- **WHEN** an editor picks Thursday in the card
- **THEN** one save stores Thursday with the Pause off, and the selects are no longer muted

#### Scenario: A push inspection switches to a schedule

- **GIVEN** an inspection Topic that starts on a push
- **WHEN** its owner picks Monthly in the card's frequency select
- **THEN** the card shows the week, day and time selects and a "Next inspection" section, and the calendar shows the
  Topic's monthly entries

#### Scenario: A followed Topic

- **WHEN** a user presses a followed Topic's entry
- **THEN** the card shows the Topic's row and its schedule sentence, and no fields

#### Scenario: An inspection Topic

- **WHEN** the owner presses a monthly inspection Topic's upcoming Inspection
- **THEN** the card shows the inspection schedule field with Pause and a "Next inspection" section, and with Pause on
  it reads "Carl won't start an inspection until you turn this off."

#### Scenario: The Pause sits beside the selects if they leave room

- **GIVEN** a daily Topic, whose frequency and time selects leave room in the card's row
- **WHEN** an editor opens its card
- **THEN** the Pause sits at the right end of the selects' row, and on a row too full for it the Pause sits on its own
  line at the left

### Requirement: The Next brew section moves or skips the Topic's next slot

The section SHALL hold a "Day" select of the days a move of the next slot may pick, a "Time" select of every half hour
and the slot's own time, and a "Skip" switch at the right of their row. A pick SHALL move that one slot, and the Skip
switch SHALL skip it or put it back. A skipped slot SHALL keep its Day and Time still. A moved or skipped slot SHALL
show "Moved by" or "Skipped by" with the author's avatar and username linked to their profile.

#### Scenario: The Next brew section moves one slot

- **WHEN** an editor picks 2:00 PM in the "Next brew" section of a daily Topic whose next Scan is Friday at 9:00 AM
- **THEN** Friday's Scan moves to 2:00 PM, every other Scan keeps 9:00 AM, and a toast reads "Moved to Friday at
  2:00 PM." with "Undo"

#### Scenario: Skip and put back

- **WHEN** an editor turns on Skip for Friday's next Scan, and later turns it off
- **THEN** Friday's entry shows struck through with "Skipped by" and the editor, then shows outlined again, with the
  toasts "Skipped Friday's brew." and "Friday's brew is back."

### Requirement: The card saves each field as soon as it changes

The card SHALL have no Save button. Each field and switch SHALL save as soon as it changes and show a toast: a
schedule field's new schedule sentence, such as "Weekly on Monday at 9:00 AM PT.", "Paused brews." for a pause, and
the Next brew section's move and skip toasts with "Undo". A save that is refused or
fails SHALL put the field back and show a toast that says why. A frequency change SHALL save through the Topic edit's
rules, so the daily topic limit is checked there.

#### Scenario: A field saves as it changes

- **WHEN** an editor picks "Weekly" for a daily Topic at 9:00 AM in Pacific Time
- **THEN** the Topic saves as weekly on Monday at once, and a toast reads "Weekly on Monday at 9:00 AM PT."

#### Scenario: An editor changes the frequency

- **GIVEN** an owner at their daily topic limit
- **WHEN** they press a weekly Topic's entry and change it to daily in the schedule card
- **THEN** the save is rejected with the Topic editor's daily topic limit message, the field goes back to Weekly, and
  the Topic stays weekly

### Requirement: The calendar refreshes while it is open

The calendar SHALL show a change without a reload. An upcoming entry SHALL become a running one once its Scan or
Inspection starts and a filled one once it finishes. A change another person made SHALL show within a minute while
the page is in view.

#### Scenario: A Scan finishes

- **GIVEN** a calendar open on today, with an upcoming Scan at 9:00 AM
- **WHEN** the Scan starts and then succeeds
- **THEN** the entry shows as running and then as filled, with no reload

#### Scenario: A teammate's move

- **WHEN** a teammate moves a Team Topic's Scan while another member has the calendar open
- **THEN** the other member's calendar shows the Scan at its new time within a minute

### Requirement: The web and the app show the same calendar

Both apps SHALL show the same views, header, cards, filters, entry states, drop dialog and toasts, in light and in
dark. On the web a mouse drag or a long press SHALL move an entry in every view. In the app a tap SHALL load the
entry's Topic into the schedule card, and a long press SHALL start the drag in every view. In both, the card's Day and
Time SHALL move the Topic's next slot from any view, and a press on a day's number in the Month view SHALL open that
day in the Day view.

#### Scenario: A long press in the app

- **WHEN** an editor presses and holds an upcoming Scan in the app's Day or Week view, drags it to a new time that
  day, and lets go
- **THEN** the drop follows the rules a drop on the web does

#### Scenario: The Month view in the app

- **WHEN** an editor long presses an upcoming weekly Scan in the app's Month view, drags it to another day of its
  week, and picks the one slot in the drop dialog
- **THEN** that one Scan moves, under the rules a drop follows

#### Scenario: A day's number opens the Day view

- **WHEN** a user presses the 16th in the Month view on the web or in the app
- **THEN** the calendar shows the 16th in the Day view

#### Scenario: The same states in both apps

- **WHEN** one account opens the same week on the web at phone width and in the app
- **THEN** both show the same entries in the same states, the same count and the same time zone name

### Requirement: The schedule card shows the month's estimate to a user who pays for a Topic

The schedule card SHALL show the month's estimate across from the count: what the Scans and Inspections of the Topics
the user pays for have cost this UTC month, plus a forecast of their scheduled ones still to come with every move,
skip and pause applied. It SHALL read as "$10.85 this month". A user who pays for no Topic SHALL see no estimate. A
filter, a view or the dates in view SHALL NOT change it.

#### Scenario: The estimate adds the forecast to the cost so far

- **GIVEN** a user whose one Topic, daily, has cost $4.20 this month, has 19 scheduled Scans left this month, and
  has a Scan's estimate of $0.35
- **WHEN** they open the calendar
- **THEN** the schedule card reads "· 19 brews" and "$10.85 this month"

#### Scenario: A user who pays for no Topic

- **GIVEN** a Team member who owns no Topic and may edit a Team Topic that another member owns
- **WHEN** they open the calendar
- **THEN** the schedule card shows the count and no estimate

### Requirement: The forecast counts the upcoming entries the calendar shows

The forecast SHALL count only the upcoming entries the calendar shows for the rest of the month, so a cutoff, a
pause or a skip in force adds nothing for a slot it spaces out.

#### Scenario: A cutoff in force lowers the forecast

- **GIVEN** a daily Topic whose owner is past the month's daily Scans cutoff, so the calendar shows three upcoming
  Scans in the rest of the month
- **THEN** the forecast counts three Scans

#### Scenario: A Topic paused by the daily topic limit

- **GIVEN** a daily Topic paused by its owner's daily topic limit, which shows no upcoming entry
- **THEN** it adds its cost so far and nothing more

#### Scenario: A paused schedule

- **GIVEN** a daily Topic whose Pause is on
- **THEN** it adds its cost so far and nothing more

### Requirement: A scheduled Scan's estimate is its Topic's recent average cost

A scheduled Scan's estimate SHALL be the average cost of its Topic's last ten succeeded Scans that were not stopped,
each counted with the Podcast Episode and the film it led to. A Topic with no such Scan SHALL use the average over
its owner's other Topics, and the default estimate if the owner has none. A scheduled Inspection's estimate SHALL be
the inspection Topic's existing estimate.

#### Scenario: An average from real costs

- **GIVEN** a Topic whose last ten succeeded Scans cost $3.50 in all with their Podcast Episodes and films
- **THEN** one scheduled Scan of it is estimated at $0.35

#### Scenario: A stopped Scan and a failed Scan are left out

- **GIVEN** a Topic whose latest Scans are one the owner stopped and one that failed
- **THEN** neither is among the ten Scans its estimate averages

#### Scenario: A Topic with no Scan yet

- **GIVEN** a new Topic with no succeeded Scan, whose owner's other Topics average $0.28 a Scan
- **THEN** each of its scheduled Scans is estimated at $0.28

#### Scenario: An owner's first Topic

- **GIVEN** a new Topic whose owner has no succeeded Scan on any Topic
- **THEN** each of its scheduled Scans is estimated at the default estimate

#### Scenario: The inspection estimate is reused

- **GIVEN** an inspection Topic whose existing estimate is $6.00 and that has one scheduled Inspection left this
  month
- **THEN** it adds $6.00 to the forecast

#### Scenario: A monthly Topic

- **GIVEN** a monthly Topic estimated at $0.35 a Scan
- **THEN** it adds $0.35 to the forecast until its one scheduled Scan of the month starts, and nothing after

### Requirement: The estimate follows every schedule change

After a move, a skip, an Undo, a move of them all, a pause or a frequency change, the schedule card's count and
estimate SHALL update without a reload. The success toast SHALL add the change in the estimate if it is a cent or
more, as "About $0.35 less this month." or "About $0.35 more this month." The toast SHALL stay plain if the estimate
did not change or if the user does not pay for the Topic.

#### Scenario: A skip lowers the estimate

- **GIVEN** a schedule card that reads "$10.85 this month" and a Topic estimated at $0.35 a Scan
- **WHEN** its owner skips Friday's Scan
- **THEN** the toast reads "Skipped Friday's brew. About $0.35 less this month." and the schedule card reads "$10.50
  this month"

#### Scenario: Undo restores the estimate

- **WHEN** the owner then picks "Undo"
- **THEN** the toast reads "Undone. About $0.35 more this month." and the schedule card reads "$10.85 this month"

#### Scenario: A move inside its period

- **WHEN** the owner drops Friday's Scan on 2:00 PM that day and picks "Next brew" in the drop dialog
- **THEN** the toast reads "Moved to Friday at 2:00 PM." with no line about the estimate

#### Scenario: A move of them all that changes the count

- **WHEN** a move of them all leaves one fewer scheduled Scan in the month
- **THEN** the toast reads "Moved future brews. About $0.35 less this month." and the schedule card's count and
  estimate fall by one Scan

#### Scenario: A frequency change

- **GIVEN** a daily Topic with 19 scheduled Scans left this month at $0.35 a Scan
- **WHEN** its owner picks weekly in the schedule card, which leaves 3 scheduled Scans
- **THEN** the schedule card's estimate falls by $5.60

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

### Requirement: Dollars show only to whoever pays for the Topic

The schedule card's estimate, a breakdown row, a loaded Topic's estimate and a toast's line about the estimate SHALL
show a Topic's dollars only to a user who may see that Topic's owner details, as the Topic page's cost this month
does. A teammate who may edit another member's Topic SHALL see its Scans in the count and no dollars for it.

#### Scenario: A teammate skips another member's Scan

- **GIVEN** a Team Topic that maria owns and that jonas may edit
- **WHEN** jonas skips Friday's Scan
- **THEN** his toast reads "Skipped Friday's brew." with no line about the estimate, and his schedule card shows no
  dollars for the Topic

#### Scenario: The owner sees the change

- **GIVEN** Friday's Scan is the Topic's next
- **WHEN** maria's calendar next reads the month and she presses the Topic's entry
- **THEN** her schedule card's estimate is one Scan lower, and its "Next brew" section reads "Skipped by" with jonas

### Requirement: The current time line runs behind the entries

The Day and Week views SHALL draw the current time line behind the entries, so it never crosses an entry's title or
image.

#### Scenario: A running entry at the current time

- **GIVEN** a Scan that started at 10:15 AM and still runs
- **WHEN** a user opens the Day view at 10:30 AM
- **THEN** the line shows at each side of the entry, and nothing crosses the entry's title
