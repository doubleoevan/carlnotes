## MODIFIED Requirements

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
