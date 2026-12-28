## MODIFIED Requirements

### Requirement: Profiles and teams show Carl’s note for the reader’s updates

Both apps SHALL show Carl’s note from the selected window’s visible Topics and titles. Only a reader’s own Café MAY fall back to a dated note on budget denial. The loading card SHALL use the updates heading, space for the pending note and the updates rows. With scripting enabled the web page SHALL reserve that space from first paint through hydration. With scripting disabled it SHALL show neither the note skeleton nor its reserved space.

#### Scenario: Reading a public team as a visitor

- **WHEN** a visitor opens a public Team with public and member-only activity
- **THEN** the note draws only on that Team’s visible public activity

#### Scenario: Reading a profile or team as a signed-in reader

- **WHEN** the reader opens a profile or Team with visible updates
- **THEN** the note draws on that reader’s visible updates, and a change in access excludes any note written using subjects the reader can no longer see

#### Scenario: A visitor reads the profile in a browser with scripting disabled

- **WHEN** the server renders the first news rows and has no recap to supply
- **THEN** the rows follow the Brews News heading and controls with ordinary section spacing. The initial HTML contains neither the note's loading bars nor a wrapper reserving their height.

#### Scenario: Updates rows stay in place when the pending note appears

- **GIVEN** a browser with JavaScript enabled shows the first updates rows while Carl's note is pending
- **WHEN** the page hydrates, the recap request runs, and the pending note arrives
- **THEN** the updates rows stay at their first-paint positions while the skeleton is visible and when the note appears in the reserved space.

#### Scenario: A signed-in reader returns to their own Café without a budget

- **WHEN** the selected period has updates and the budget prevents a new note
- **THEN** the reader can see the last successful note for that period with its original UTC date for up to 31 days
- **AND** the original subjects must still be visible and unchanged under current permissions

#### Scenario: The audience or period changes

- **WHEN** a reader changes period, views as a visitor, opens another Café or reads a Team’s updates
- **THEN** the fallback from the original Café and period never appears
