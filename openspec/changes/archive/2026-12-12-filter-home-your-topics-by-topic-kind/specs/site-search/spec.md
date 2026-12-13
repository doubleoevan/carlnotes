## MODIFIED Requirements

### Requirement: The Filters menu's kinds pick the cards on the home, profile, and team pages

Off the search page, the kinds the web Filters menu's Search for group keeps SHALL pick the cards the home page, a
profile page, and a team page show. A topic card SHALL show while Inspections is kept for an inspection Topic, and
while Topics is kept for any other topic. Film and podcast sections SHALL show while Podcasts is kept, and Topic Post
sections while Posts is kept. The home's Your topics, which the server pages, SHALL read only the one topic kind kept,
so its pages and its count match the topics it shows, and SHALL hide while that kind has none. Any other section the
server pages SHALL show whole while its kind is kept and hide otherwise.

#### Scenario: Podcasts turned off on the home page

- **WHEN** a reader turns Podcasts off in Filters on the home page
- **THEN** the film and podcast sections hide, and the topic and post sections stay

#### Scenario: Only inspections kept

- **WHEN** a reader keeps Inspections and turns Topics off, then opens a team page
- **THEN** the team's topic cards show only its inspection Topics

#### Scenario: Your topics with one topic kind kept

- **WHEN** a user keeps Inspections and turns Topics off on the home page
- **THEN** the Your topics section lists only the user's inspection Topics, and its count and page links count only
  them
