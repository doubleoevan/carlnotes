## ADDED Requirements

### Requirement: The Filters menu's topic kinds pick the topics on the Topics page

On the Topics page, the web Filters menu's Topics and Inspections kinds SHALL pick the topics every section lists. An
inspection Topic SHALL show while Inspections is kept, and any other topic while Topics is kept. A section the server
pages SHALL be filtered by the server before it is paged and counted, so its pages and its count match the topics it
shows. A section the filter leaves with no topic SHALL hide, so every section hides while both kinds are left out. A
topic feed request that names no kind SHALL read every topic.

#### Scenario: Only inspections kept

- **WHEN** a signed-in user keeps Inspections and turns Topics off on the Topics page
- **THEN** Your topics, Followed topics, Staff pick topics, and Popular topics list only inspection Topics, and each
  count and page link counts only them

#### Scenario: A visitor keeps only topics

- **WHEN** a visitor keeps Topics and turns Inspections off on the Topics page
- **THEN** Staff pick topics and Popular topics list no inspection Topic

#### Scenario: A section left with no topic

- **WHEN** a visitor keeps Inspections and turns Topics off, and no staff pick is an inspection Topic
- **THEN** Staff pick topics hides, and shows no call to start a topic

#### Scenario: Both topic kinds left out

- **WHEN** a reader turns Topics and Inspections off on the Topics page
- **THEN** the page lists no topic section

#### Scenario: A request with no kind

- **WHEN** the mobile app reads the topic feed
- **THEN** every section lists every kind of topic
