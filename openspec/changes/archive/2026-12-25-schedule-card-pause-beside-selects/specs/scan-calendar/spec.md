## MODIFIED Requirements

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
