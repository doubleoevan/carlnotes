## ADDED Requirements

### Requirement: The team page reads its Topics one page at a time

The team page read SHALL hold one page of six House pick topics cards and one page of fifty All Topics rows, the
team's own Topics first and then the oldest first, each with its page and the count of its whole list. The read SHALL
leave out the Topics the reader may not see before it limits the rows. Each later page SHALL be read from
`GET /api/teams/:id/topic-cards` or `GET /api/teams/:id/topics`. House pick podcasts SHALL still draw from every Topic
the reader may see.

#### Scenario: A large team's page holds one page of each

- **GIVEN** a team with 70 Topics, some private
- **WHEN** a member opens the team page
- **THEN** the read holds six cards and fifty table rows in order, the All Topics title counts 70, and the table's page
  buttons read each later page from the server

#### Scenario: A reader who is not a member gets a full page of public Topics

- **GIVEN** a team with 70 Topics, 60 of them public
- **WHEN** a signed-in user who is not a member opens the team page
- **THEN** the table holds fifty public Topics and a count of 60, and no private Topic

#### Scenario: A pending invitee still sees every Topic in the table

- **WHEN** a user with a pending invite opens a team that holds one public Topic and one private Topic
- **THEN** the table lists both, and the cards show the public Topic's alone
