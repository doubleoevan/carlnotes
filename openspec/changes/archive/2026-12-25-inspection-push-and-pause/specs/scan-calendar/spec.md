## MODIFIED Requirements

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

### Requirement: An editor's card holds the schedule fields, the Pause and the next slot

For a user who may edit a Topic that has slots, the card SHALL show under the row the Topic edit's schedule fields, or
an inspection Topic's schedule field, with a switch under the frequency selects that reads "Paused" while on and "Pause"
while off, as far below the selects and above the next section as the selects sit below their label, then a "Next brew"
section for the Topic's next slot. While the schedule is paused the selects SHALL look muted, a change to one SHALL save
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
