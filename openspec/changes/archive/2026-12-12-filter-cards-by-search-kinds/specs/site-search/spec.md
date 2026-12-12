## ADDED Requirements

### Requirement: The Filters menu's kinds pick the cards on the home, profile, and team pages

Off the search page, the kinds the web Filters menu's Search for group keeps SHALL pick the cards the home page, a
profile page, and a team page show. A topic card SHALL show while Inspections is kept for an inspection Topic, and
while Topics is kept for any other topic. Film and podcast sections SHALL show while Podcasts is kept, and Topic Post
sections while Posts is kept. A section the server pages SHALL show whole while its kinds are kept and hide otherwise.

#### Scenario: Podcasts turned off on the home page

- **WHEN** a reader turns Podcasts off in Filters on the home page
- **THEN** the film and podcast sections hide, and the topic and post sections stay

#### Scenario: Only inspections kept

- **WHEN** a reader keeps Inspections and turns Topics off, then opens a team page
- **THEN** the team's topic cards show only its inspection Topics

#### Scenario: Your topics with one topic kind kept

- **WHEN** a user keeps Inspections and turns Topics off on the home page
- **THEN** the Your topics section shows whole

### Requirement: The card filters last until a reload and touch only cards

The kinds SHALL stay set as the reader moves between pages, and a reload SHALL restore every kind. The tables, the
news, and the notes SHALL not be filtered. The mobile app and the MCP views SHALL show every card.

#### Scenario: Kinds kept across pages

- **WHEN** a reader turns Posts off on the home page and opens a profile page
- **THEN** the profile page hides its Topic Post section

#### Scenario: Tables stay whole

- **WHEN** a reader turns Topics and Inspections off on a profile page
- **THEN** the All Topics table still lists every topic
