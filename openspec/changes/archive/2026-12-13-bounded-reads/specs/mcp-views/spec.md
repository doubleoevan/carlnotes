## MODIFIED Requirements

### Requirement: The note MCP view shows one note's saved html

The note MCP view SHALL show the notes `read_notes` returns as the team and topic pages list them, with the page's
whole note count in the section's header, and one note's name, author, visibility, and saved html as the note's page
shows it. While `read_notes` returned a next cursor, a "Load more notes" control below the notes SHALL call
`read_notes` with that cursor and add the page it returns below the notes shown; a failed read SHALL keep the notes
shown and say that the page did not load. Editing SHALL happen through `save_note`, and the view SHALL offer no
editor.

#### Scenario: A note renders its html

- **WHEN** the note MCP view opens a note with headings and a list in its html
- **THEN** the view shows the headings and the list as the note's page does

#### Scenario: A page's later notes load on request

- **WHEN** a user presses "Load more notes" in the note MCP view of a page with more notes than one read returns
- **THEN** the view calls `read_notes` with the page and the cursor and shows the notes it returns below the others

### Requirement: The team MCP view shows members, topics, notes, and the room

The team MCP view SHALL show the team's header, members, topics, the first page of notes with the team's whole note
count and a "Load more notes" control that reads the next page through `read_notes`, and, for a member, the room's
recent messages with a control that loads earlier messages through `read_team`. Posting SHALL happen through
`post_to_team_room`.

#### Scenario: A member loads earlier messages

- **WHEN** a member presses the control for earlier messages in the team view
- **THEN** the view calls `read_team` with the room cursor and shows the earlier messages above the recent ones

#### Scenario: A team's later notes load on request

- **WHEN** a user presses "Load more notes" in the team MCP view of a team with more notes than one read returns
- **THEN** the view calls `read_notes` with the team and the cursor and shows the notes it returns below the others
