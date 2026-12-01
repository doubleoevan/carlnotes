# Spec Delta

## MODIFIED Requirements

### Requirement: One panel rides every page and names every room

There SHALL be exactly one Coffee Talk panel, mounted in the app shell instead of on a page, so the
room it holds, its open state, and its size survive navigation. Its "…" menu SHALL list every room
the viewer may open — one per team they are on, one per topic those teams hold — each reading
"*name* chat" behind the avatar of the team the room belongs to, whose tooltip names that team, its
own mention badge, and a check on the room being read. The avatar SHALL be what tells apart two
rooms of one topic held by two of the viewer's teams, in place of naming the team in text. Picking a row switches to it and opens it. Picking a row that carries a mention badge SHALL
additionally load the earliest mention in that room the reader has not seen, instead of
its latest message, loading earlier pages until that message is loaded. Where the room runs out of
pages first, the reader SHALL be told the chat message is no longer in the room. Either way the room's
mentions SHALL be marked seen, so a badge always discharges.

A page SHALL be able to name the teams it is about, and the menu SHALL mark those teams' rooms and
their topics' rooms in the highlight color. A team page names itself; someone else's profile names
the teams the viewer shares with that person, which the Team Up rows already answer, so the mark
never reveals a team the viewer is not on. The viewer's own profile names nothing, since every team
there is already theirs.

Opening the panel — and only opening it — SHALL pick the closest match to the page. A Team's page
SHALL open that Team's own room, or the way into it. A Topic's page SHALL open that Topic's room
where the viewer is on a holding team, and their private chat about it where they are on none, ahead
of anything waiting elsewhere, since the Topic is what they came to read. A page that names teams
without being one SHALL open the busiest of those. Only a page about no conversation SHALL fall
through to the busiest room anywhere, and that fallback SHALL never reach a private chat, since no
private chat is about such a page. Where it runs, a Team's own room SHALL lead a Topic's unless the
page named the other order: the teams index leads with a Team's and a profile with a Topic's.
Busiest means the most unseen mentions, and a tie SHALL keep the earlier room, since the room list
already arrives latest first. A viewer on no team SHALL be offered the way to start a topic instead
of an empty menu.

The menu SHALL list its rooms in alphabetical order, with the private chat row ahead of all of them,
so a name is found where its spelling says it will be. The chat panel header SHALL show the selected chat room's full name as a link in a tooltip over the chat room switcher.
The tooltip SHALL show the names and avatars of active team members visible to the reader. For readers outside the team,
it SHALL also count members who keep their team membership private. A topic chat room SHALL name its holding team
when the team's name differs from the topic's. The tooltip SHALL open to the left of a docked panel and below a full-width panel.

#### Scenario: A reader inspects the selected chat room

- **WHEN** a reader hovers or focuses the selected chat room's name in the chat panel header
- **THEN** the tooltip shows the page link and visible members while the chat room picker stays closed
- **AND** Left Arrow focuses the link, Escape returns focus to the chat room name, and activating the header button opens the picker

#### Scenario: A reader inspects a team they can join

- **WHEN** a reader opens the selected chat room's tooltip for a team they can join
- **THEN** it shows the active members visible on that team's page and counts members who keep their team membership private
- **AND** it shows the count even when every member keeps their team membership private

#### Scenario: The panel keeps its room across pages

- **WHEN** a viewer opens a room and then navigates to another page
- **THEN** the same room is still open at the same size, and the new page does not remount the panel

#### Scenario: A profile marks the teams the viewer shares with that person

- **WHEN** a viewer opens the menu on someone else's profile
- **THEN** the rooms of the teams they are both on, and those teams' topics' rooms, are marked, and no team the viewer is not on appears

#### Scenario: A marked room with a mention opens before a busier one elsewhere

- **WHEN** a viewer opens the panel on a profile where a shared team has one unseen mention and an unmarked room has two
- **THEN** the shared team's room opens, and the unmarked room keeps its badge

#### Scenario: A team page marks its own room and its topics

- **WHEN** a viewer opens the menu on a team page
- **THEN** that team's own room and every topic it holds are marked, and the panel opened on the team's own room

#### Scenario: A mention badge opens the room at the mention

- **WHEN** a reader opens a room from a menu row carrying a mention badge
- **THEN** the room loads the earliest mention they have not seen, not the latest message

#### Scenario: One jump serves several mentions

- **WHEN** a room holds more than one unseen mention for the reader
- **THEN** the jump loads the earliest of them, so reading forward passes the rest in order

#### Scenario: A mention whose chat message is gone still clears

- **WHEN** the jump reaches the room's first chat message without finding the one the mention named
- **THEN** the reader is told it is no longer in the room, and the badge is cleared anyway
