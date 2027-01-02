# Spec Delta

## MODIFIED Requirements

### Requirement: One search function returns every kind of result

The api SHALL hold one search function that takes the caller, a query, the result kinds, a sort, a page, and a page
size, and returns that page of rows with the row count, the page, the page count, and the page size. The kinds SHALL be
the Filters menu's `topics`, `inspections`, `skills`, `releases`, `podcastEpisodes`, `topicPosts`, `findings`, `teams`,
and `users`, all of them if none are named, and a `users` row SHALL be a profile. The sort SHALL be one of the sort
menu's `relevant`, `newest`, and `trending`, `relevant` if none is named. The page SHALL count from 1, and the page size
SHALL be one of the table's page sizes, 10 if none is named. The view `unread` or `bookmarked` SHALL search Findings
alone, the one kind with either mark, and tags a result must have SHALL leave out teams and profiles, which have none. A
query shorter than `SEARCH_MIN_CHARS` SHALL return no rows, and one shorter than three characters SHALL find no Finding,
since the title index narrows nothing shorter. `GET /api/search` SHALL serve it, and the search bar, the `/search` page,
and the MCP `search` tool SHALL each call it, with no other search route for these kinds.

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

#### Scenario: The Releases kind finds the Releases Topic

- **WHEN** a visitor searches "open source" with the kind `releases`
- **THEN** the page holds the Open Source Releases Topic alone, and the kind `topics` does not return it

### Requirement: With the Relevance sort, kinds rank by how the name matches

Each row SHALL take a match tier from its name and the query, both lowercased: 1 if the name is the query, 2 if it
starts with the query, 3 if a word in it starts with the query, 4 if it contains the query, and 5 for a row matched
another way, a Podcast Episode by its description or meaning or a Finding by its url. A name SHALL be a Topic's or a
team's name, a Podcast Episode's title, a Finding's title, and a username. Rows SHALL order by tier, then by kind in the
order topics, inspections, skills, releases, podcasts, posts, findings, teams, users, then by the shorter name, then by
id.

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

### Requirement: The search reads every kind under that kind's view rules

Each kind SHALL be read under the rule its pages apply: a Topic through the topic view filter, a Podcast Episode
through the podcast episode view rules, a Topic Post on a Topic the caller may view, a Finding only on a Topic the
caller may view and, on an invite Topic, only from the caller's subscription's activation on, a team if it is public or
the caller is an active member, and a profile by its public username. An admin SHALL find every Topic that runs Scans
with its Podcast Episodes, Topic Posts, and Findings. The admin role SHALL find nothing of an Inspection that the same
person couldn't view without it. An Inspection of a repository that isn't public SHALL be found by nobody, and neither
SHALL its Podcast Episodes and Topic Posts. A visitor SHALL find only public results. `GET /api/search` SHALL sit behind
`searchRateLimiter`.

#### Scenario: A visitor finds only public results

- **GIVEN** Topics named "orbit" that are public, invite, and private, each with a Finding titled "orbit" and a
  published Podcast Episode titled "orbit", and a private team named "orbit"
- **WHEN** a visitor searches "orbit"
- **THEN** only the public Topic, its Finding, and its Podcast Episode are listed

#### Scenario: A member finds their own private team

- **WHEN** an active member of a private team named "orbit" searches "orbit"
- **THEN** that team is listed, and it is not listed for any other user

#### Scenario: An invite subscriber finds only the later findings

- **GIVEN** an invite Topic with one Finding titled "orbit" from before a user's subscription activated and one from
  after
- **WHEN** that user searches "orbit"
- **THEN** only the later Finding is listed

#### Scenario: A search past the limit is rejected

- **WHEN** one caller sends more searches in a minute than `searchRateLimiter` allows
- **THEN** the requests past it are rejected with 429 and read nothing

#### Scenario: A former owner finds nothing of an Inspection that they handed over

- **GIVEN** an admin who handed a Security Inspection over to another account
- **WHEN** they search for its name, the title of its podcast episode or the title of its Topic Post, on the site or
  through the MCP `search` tool
- **THEN** the search returns none of the three
