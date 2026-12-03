# Brews News and Specials note delta

## MODIFIED Requirements

### Requirement: Profiles and teams show Carl’s note for the reader’s updates

Both apps SHALL show Carl’s note above visible updates in the selected window. The server SHALL generate the note from that page’s authorized Topics and titles. The loading card SHALL use the updates heading, space for the pending note and the updates rows. With scripting enabled the web page SHALL reserve that space from first paint through hydration. With scripting disabled it SHALL show neither the note skeleton nor its reserved space.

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

### Requirement: Carl’s notes appear word by word

On web and mobile, Brews News and Specials SHALL reveal an available note one word at a time, including a note returned from cache. The note SHALL occupy its final space from the first word. Reduced motion and assistive technology SHALL provide immediate access to the full text. Without JavaScript a web reader SHALL see the full available note or Weekly and Daily Specials' count fallback, with no note skeleton or reserved loading gap.

#### Scenario: The reader changes the news window during a note

- **WHEN** a different note arrives before the previous note finishes
- **THEN** the new note starts at its first word and the previous note stops updating

#### Scenario: A Specials page opens

- **WHEN** a Topic, Podcast, or Team Dashboard has a paragraph from Carl
- **THEN** the paragraph uses the same word-by-word presentation as Brews News

#### Scenario: The Popular card opens on a Specials page

- **WHEN** a reader can see the Popular card on a Topic, Podcast, or Team Dashboard
- **THEN** the card shows the coffee cup and “Brews News” at the upper left, on the same row as the card’s existing selector

#### Scenario: A crawler opens Specials

- **WHEN** a crawler opens Topic, Podcast, Team, or Weekly and Daily Specials with JavaScript disabled
- **THEN** all text the visitor may read appears immediately. An absent or access-restricted personal or Team paragraph adds no note or loading gap. Each public Specials window displays its count fallback when Carl's paragraph is missing.

#### Scenario: The browser can fetch a pending recap

- **WHEN** a browser finishes hydration and requests a recap for a visible news window
- **THEN** the existing pending state may appear during the request, and the permitted recap replaces it when it arrives.
