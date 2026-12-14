## MODIFIED Requirements

### Requirement: The team page has the team's own room

Each Team SHALL have one room of its own on its team page, docked bottom-right for members, stored
as a room with no topic and reached at `/teams/:id/room` with the same transcript, stream, post,
mentions-seen, leader-only clear, and shared-file routes a topic's room has. Membership alone opens
it. Carl's turn in it SHALL read across the topics the team holds, up to 100 of them, the team's own
topics first and then the shared ones, each group in topic id order — each topic's whole name and prompt,
their findings labeled by topic, up to 1,000 of their sources in source id order, and their scan notes —
through its own prompt template, and the turn bills its poster with the team named on the chat turn row
so team spend counts it. A read that finds more rows than its limit SHALL log one warning that names the limit and no
content, and the turn SHALL go on with the topics and sources it read. Unseen mentions in it SHALL badge
the team's name on the teams index, linking to the team page with the panel still closed, and repeat on
the team page's title, whose click opens the room in place, and on the panel's pill. Opening the room —
from its pill or the title badge — is what clears every badge for it at once; an index link never opens
it.

#### Scenario: Carl answers from the whole topic set

- **WHEN** a member addresses Carl in the own room of a team holding no more than 100 topics
- **THEN** his reply is written from every held topic's material with findings labeled by topic, and the turn's chat
  turn row names the team

#### Scenario: A team over the limit reads its first topics

- **WHEN** a member addresses Carl in the own room of a team holding 250 topics, with more than 1,000 ready sources
  among its first 100
- **THEN** the turn reads the team's own topics first, then the shared ones, up to 100 topics with their whole prompts
  and the first 1,000 of their sources
- **AND** one warning is logged for the topics and one for the sources, naming no topic or source, and Carl still
  replies

#### Scenario: The badge leads to the team page

- **WHEN** a member is mentioned in the team's own room and visits their teams index
- **THEN** the team's name shows the mention badge, its link opens the team page with the panel closed and the badge
  on the title and the pill, and opening the room from its pill or the title badge clears every badge for it

#### Scenario: An outsider has no team room

- **WHEN** anyone who is not an active member calls the team room's routes
- **THEN** every one of them answers 404

## ADDED Requirements

### Requirement: The room list names each team's members once

`GET /api/rooms` SHALL list each team's active members once, on that team's own room, in username order. Every topic
room of the team SHALL send an empty member list, and the client SHALL give each topic room its team's member list, so
the menu and the chat panel's tooltip show the same members they did. Adding a topic to a team SHALL add no member
entries to the response. The list SHALL keep accepting the `sharedMembers` query flag that app version 0.1.0 sends.

#### Scenario: A large team's members are listed once

- **WHEN** a member of one team with 200 members and 28 topics reads the room list
- **THEN** the team's own room lists the 200 members in username order, and none of the 28 topic rooms repeats them
- **AND** the client shows the 200 members on each of the team's topic rooms

#### Scenario: A new topic adds no member entries

- **WHEN** a team with 50 members goes from 1 topic to 20
- **THEN** the room list still holds 50 member entries
