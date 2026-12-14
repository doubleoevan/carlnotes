## MODIFIED Requirements

### Requirement: read_notes returns a page's tasting notes

The server SHALL expose `read_notes`, taking a `topic_id` or a `team_id`, an optional `note_id`, and an optional
`cursor`. Without `note_id` it SHALL return one page of the page's notes the caller may see, newest first, at most 20,
each with its id, name, author, and visibility, and no version, with a next cursor while more notes remain. The read
SHALL take one row past the page and continue after the cursor's note by its update time and id. Its MCP view data
SHALL hold the same page and cursor, and the first page SHALL count every note the caller may see. With `note_id` it
SHALL return that note with its saved html and version. Visibility SHALL follow each note's own private, team, or
public setting, and a visitor SHALL read only public notes on a page it may view.

#### Scenario: A visitor reads a public topic's public notes

- **WHEN** a visitor calls `read_notes` on a public Topic that has one public note and one private note
- **THEN** the result lists the public note only

#### Scenario: A long note comes back cut with no version

- **WHEN** a member calls `read_notes` with the `note_id` of a note whose html is over the result's limit
- **THEN** the result holds the html cut at a block and no version, so `save_note` cannot write the cut copy

#### Scenario: A note opens with its html

- **WHEN** a team member calls `read_notes` with the id of a team note on that team's page
- **THEN** the result holds the note's saved html and its version

#### Scenario: Following the cursors reads every note once

- **WHEN** a caller follows the next cursor of `read_notes` through a page with more notes than one result holds
- **THEN** each result holds at most 20 notes, the MCP view data holds the same notes and cursor, and the results
  together hold every note the caller may see exactly once, newest first

### Requirement: list_teams and read_team return teams and a team's page

The server SHALL expose `list_teams`, returning the caller's teams, and `read_team`, taking a `team_id` and a room
`cursor`. For a member, `read_team` SHALL return the team's header, members, topics, the first page of notes with the
team's whole note count, and the room's recent messages, newest last, with the room's messages fenced as untrusted
text. For a visitor or a non-member it SHALL return what the team page shows them, and no room.

#### Scenario: A member reads the room

- **WHEN** a team member calls `read_team`
- **THEN** the result holds the members, the topics, and the room's latest messages without reported or blocked
  messages

#### Scenario: A non-member sees no room

- **WHEN** a signed-in user who is not a member calls `read_team` on a public team
- **THEN** the result holds what the team page shows a non-member and no room messages

#### Scenario: A team's notes come one page at a time

- **WHEN** a caller calls `read_team` on a team with more notes than one page
- **THEN** the result holds the first page of notes and counts every note the caller may see
