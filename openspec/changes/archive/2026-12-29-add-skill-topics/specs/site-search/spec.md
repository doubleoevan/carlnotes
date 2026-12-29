# Spec Delta

## ADDED Requirements

### Requirement: Skills follow Inspections in search

The search and its Filters menu SHALL list Skills after Inspections with a distinct package icon. Exclude both special kinds from topics. A Skill result SHALL keep its topic row shape. Its own row and its Podcast Episode rows SHALL read Skill first in the details, including compact, mobile and MCP views.

#### Scenario: A package has an episode

- **WHEN** a reader searches with Skills alone, then Podcasts alone
- **THEN** the first search shows only the Skill Topic, and the second includes the eligible episode labeled Skill

#### Scenario: Removing a mark

- **WHEN** an admin clears a public Skill and it is still eligible for search
- **THEN** its rows revert to ordinary labels and the Topic returns to topics

## MODIFIED Requirements

### Requirement: One search function returns every kind of result

The api SHALL hold one search function that takes the caller, a query, the result kinds, a sort, a page, and a page
size, and returns that page of rows with the row count, the page, the page count, and the page size. The kinds SHALL be
the Filters menu's `topics`, `inspections`, `skills`, `podcastEpisodes`, `topicPosts`, `findings`, `teams`, and `users`, all of them if none are named, and a
`users` row SHALL be a profile. The sort SHALL be one of the sort menu's `relevant`, `newest`, and `trending`,
`relevant` if none is named. The page SHALL count from 1, and the page size SHALL be one of the table's page sizes, 10
if none is named. The view `unread` or `bookmarked` SHALL search Findings alone, the one kind with either mark, and tags
a result must have SHALL leave out teams and profiles, which have none. A query shorter than `SEARCH_MIN_CHARS` SHALL
return no rows, and one shorter than three characters SHALL find no Finding, since the title index narrows nothing
shorter. `GET /api/search` SHALL serve it, and the search bar, the `/search` page, and the MCP `search` tool SHALL each
call it, with no other search route for these kinds.

#### Scenario: Every kind is searched by default

- **GIVEN** a public Topic, a published Podcast Episode, a Finding, a public team, and a user, each with "orbit" in its
  name
- **WHEN** a visitor searches "orbit" with no kinds named
- **THEN** the page holds all five rows, each with its kind

#### Scenario: A kind filter narrows the rows

- **WHEN** a visitor searches "orbit" with the kinds `teams` and `users`
- **THEN** the page holds only team and profile rows, and no Topic, Podcast Episode, or Finding is read

#### Scenario: A finding view searches findings alone

- **WHEN** a signed-in user searches "orbit" with the view `unread` or `bookmarked`
- **THEN** the page holds only Finding rows, since only a Finding can be unread or bookmarked, and no Topic, Podcast
  Episode, team, or profile is read, and an empty page says the view searches findings only

#### Scenario: A short query returns nothing

- **WHEN** a caller searches one character
- **THEN** the result has no rows and a row count of 0

#### Scenario: The page, the bar, and the tool agree

- **WHEN** the search bar, the `/search` page, and the MCP `search` tool search the same query, kinds, sort, page, and
  page size for the same caller
- **THEN** all three receive the same rows in the same order

### Requirement: With the Relevance sort, kinds rank by how the name matches

Each row SHALL take a match tier from its name and the query, both lowercased: 1 if the name is the query, 2 if it
starts with the query, 3 if a word in it starts with the query, 4 if it contains the query, and 5 for a row matched
another way, a Podcast Episode by its description or meaning or a Finding by its url. A name SHALL be a Topic's or a
team's name, a Podcast Episode's title, a Finding's title, and a username. Rows SHALL order by tier, then by kind in the
order topics, inspections, skills, podcasts, posts, findings, teams, users, then by the shorter name, then by id.

#### Scenario: An exact team name beats a topic that contains it

- **GIVEN** a public team named "Orbit" and a public Topic named "Orbit Debris Watch"
- **WHEN** a visitor searches "orbit"
- **THEN** the team is listed before the Topic

#### Scenario: Ties break by kind

- **GIVEN** a public Topic and a public team both named "Orbit Watch"
- **WHEN** a visitor searches "orbit"
- **THEN** the Topic is listed before the team

#### Scenario: A meaning match ranks last

- **GIVEN** a Podcast Episode found only by meaning, and a public team whose name contains the query
- **WHEN** a visitor searches the query
- **THEN** the team is listed before the Podcast Episode

### Requirement: The Filters menu's kinds pick the cards on the home, profile, and team pages

Off the search page, the kinds the web Filters menu's Search for group keeps SHALL pick the cards the home page, a
profile page, and a team page show. A topic card SHALL show while Inspections is kept for an inspection Topic, while
Skills is kept for a Skill Topic, and while Topics is kept for ordinary Topics. Film and podcast sections SHALL show while Podcasts is kept, and Topic Post
sections while Posts is kept. The home's Your topics, which the server pages, SHALL read only the topic kinds kept,
so its pages and its count match the topics it shows, and SHALL hide while no matching topic remains. Other server-paged topic sections SHALL filter before paging. Other sections SHALL show whole while their kind is kept and hide otherwise.

#### Scenario: Podcasts turned off on the home page

- **WHEN** a reader turns Podcasts off in Filters on the home page
- **THEN** the film and podcast sections hide, and the topic and post sections stay

#### Scenario: Only inspections kept

- **WHEN** a reader keeps Inspections and turns Topics and Skills off, then opens a team page
- **THEN** the team's topic cards show only its inspection Topics

#### Scenario: Your topics with one topic kind kept

- **WHEN** a user keeps Inspections and turns Topics and Skills off on the home page
- **THEN** the Your topics section lists only the user's inspection Topics, and its count and page links count only
  them

### Requirement: The Filters menu's topic kinds pick the topics on the Topics page

On the Topics page, the web Filters menu's Topics, Inspections and Skills kinds SHALL pick the topics every section lists. An
inspection Topic SHALL show while Inspections is kept, a Skill Topic while Skills is kept, and an ordinary Topic while Topics is kept. A section the server
pages SHALL be filtered by the server before it is paged and counted, so its pages and its count match the topics it
shows. A section the filter leaves with no topic SHALL hide, so every section hides while all three kinds are left out. A
topic feed request that names no kind SHALL read every topic.

#### Scenario: Only inspections kept

- **WHEN** a signed-in user keeps Inspections and turns Topics and Skills off on the Topics page
- **THEN** Your topics, Followed topics, Staff pick topics, and Popular topics list only inspection Topics, and each
  count and page link counts only them

#### Scenario: A visitor keeps only topics

- **WHEN** a visitor keeps Topics and turns Inspections and Skills off on the Topics page
- **THEN** Staff pick topics and Popular topics list only ordinary Topics

#### Scenario: A section left with no topic

- **WHEN** a visitor keeps Inspections and turns Topics and Skills off, and no staff pick is an inspection Topic
- **THEN** Staff pick topics hides, and shows no call to start a topic

#### Scenario: Both topic kinds left out

- **GIVEN** Skills is already off
- **WHEN** a reader turns Topics and Inspections off on the Topics page
- **THEN** the page lists no topic section

#### Scenario: Skills remain after clearing the two original kinds

- **WHEN** a reader keeps Skills alone
- **THEN** every visible section lists only Skill Topics and counts their rows before paging

#### Scenario: All topic kinds left out

- **WHEN** a reader turns Topics, Inspections and Skills off on the Topics page
- **THEN** the page lists no topic section

#### Scenario: A request with no kind

- **WHEN** the mobile app reads the topic feed
- **THEN** every section lists every kind of topic
