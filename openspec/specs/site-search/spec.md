# site-search Specification

## Purpose
Define one permission-aware search over Topics, Findings, and Podcast Episodes for the site and MCP tools, with consistent ranking, pagination, and result navigation.

## Requirements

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

### Requirement: Findings are searched on the server by title

A Finding SHALL match if its Resource's title, or its url if it has no title, contains the query, case-insensitively,
with the query's characters escaped so none acts as a wildcard. The match SHALL read a trigram GIN index on the
lowercased title or url, bounded by the per-kind limit. A Resource found on two Topics SHALL be two rows, each naming
its Topic.

#### Scenario: A finding on a topic the page did not load is found

- **WHEN** a user on the homepage searches the title of a Finding on a Topic they follow but that the page did not load
- **THEN** the Finding is listed with its Topic's name

#### Scenario: The finding match plans through the trigram index

- **WHEN** the finding match is planned with sequential and plain index scans off
- **THEN** the plan scans `resources_title_or_url_lower_trgm`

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

### Requirement: Newest and Trending sort by each kind's own value

The `newest` sort SHALL order by a Topic's creation, a Podcast Episode's publish date, and a Finding's publish date,
else its fetch date. The `trending` sort SHALL order by a Topic's viewer count, a Podcast Episode's listener count,
and a Finding's view count. Teams and profiles SHALL follow the dated or counted rows under both sorts, in relevance
order, and ties SHALL fall back to relevance order.

#### Scenario: Newest puts the latest first

- **WHEN** a visitor searches with the `newest` sort
- **THEN** the dated rows read newest first, and the team and profile rows follow them

#### Scenario: Trending puts the most viewed first

- **GIVEN** two public Topics matching a query, one with more viewers
- **WHEN** a visitor searches with the `trending` sort
- **THEN** the Topic with more viewers is listed first

### Requirement: The search pages over a bounded union of the kinds

The search SHALL read each requested kind up to 50 rows, rank and sort the union, and return the page the page number
and page size name, with the row count and page count of the union. A page past the last SHALL return no rows and the
union's counts.

#### Scenario: The second page continues the first

- **GIVEN** a query with 23 matching rows
- **WHEN** a caller searches it with page size 10, pages 1, 2, and 3
- **THEN** the pages hold 10, 10, and 3 rows in one order with none repeated, and each says 23 rows over 3 pages

#### Scenario: A page past the end is empty

- **WHEN** a caller asks for page 9 of a search with 3 pages
- **THEN** the result has no rows and still says 3 pages

### Requirement: Enter opens one result or the search page

The search bar SHALL send one debounced search per query, show the first page of 10 rows in rank order with each kind's
row, and end the list with a See all results row if the search has more rows than it shows. Enter SHALL open the
highlighted row; else, if the search returned exactly one row, that row; else, for a query of at least
`SEARCH_MIN_CHARS`, the `/search` page with the query, the bar's kinds, and the Relevance sort. A search still pending
SHALL count as more than one row.

#### Scenario: Enter opens the only result

- **WHEN** a user types a query whose search returns one Topic and presses Enter with nothing highlighted
- **THEN** that Topic's page opens

#### Scenario: Enter with several results opens the search page

- **WHEN** a user types "orbit", whose search returns four rows, and presses Enter with nothing highlighted
- **THEN** `/search?q=orbit` opens with the bar's kinds

#### Scenario: Enter opens the highlighted row

- **WHEN** a user arrows to the third row and presses Enter
- **THEN** that row's page opens, however many rows there are

### Requirement: The search page keeps its search in the url

`/search` SHALL read every value of the search from its url: the query `q`, the kinds `kinds`, the Filters menu's
resource kinds `resourceKinds`, view `view`, and tag match `tagMatch`, the tags `tags`, the sort `sort`, the page
`page`, and the page size `size`, so the same url always opens the same search. The search bar on that page SHALL show
and change them: the input the query, the Filters menu the kinds, resource kinds, view, and tag match, and the Sort menu
the sort, and the page's Tags picker SHALL change the tags. A change to any of them but the page SHALL start at page 1,
and every change SHALL add a history entry, so the back button returns to the search before it. A url value the
contract rejects SHALL fall back to its default.

#### Scenario: A shared url opens the same page

- **WHEN** a visitor opens `/search?q=orbit&kinds=topics,podcastEpisodes&sort=newest&page=2`
- **THEN** the page shows the second page of Topics and Podcast Episodes matching "orbit", newest first, and the bar
  shows "orbit", only Topics and Podcasts on, and Newest

#### Scenario: A shared url keeps its filters and tags

- **WHEN** a visitor opens `/search?q=orbit&resourceKinds=read,listen&view=unread&tags=ai,space&tagMatch=all`
- **THEN** the search reads those resource kinds, that view, and both tags matched all at once

#### Scenario: Back returns to the last search

- **WHEN** a user on `/search?q=orbit` turns Teams off and then presses back
- **THEN** the url and the results are the search with Teams on again

#### Scenario: Sorting starts at page one

- **WHEN** a user on page 3 picks Trending in the Sort menu
- **THEN** the url's sort is `trending` and its page is 1

### Requirement: The search page lists its results as the feed lists its findings

The page SHALL start with the home page's row of the Tags picker and the New Topic button, then a title naming how many
results the search found, such as 25 search results for "test", then the results as numbered rows in the feed's list
card, numbered across pages, with the numbered pages under them. Each row SHALL show its kind and link to its page on
the site: a Topic with its viewers and followers, the viewers labeled visitors, a Podcast Episode with its Topic, how
long ago it was published, and its listeners, a team with its topics and members, and a profile. A Topic row with a
published Podcast Episode, and a Podcast Episode row, SHALL have the play pill the feed uses. A Finding row SHALL be the
feed's own row, with its Topic after its age, and a click on it SHALL open the Finding's note, with Carl's notes, the
link to its page, and the rating, bookmark, and read controls the Finding's Topic allows the user, each change shown on
the row at once. While a new search loads, the page SHALL show skeleton rows; while another page of the same search
loads, the title's count and the page row SHALL stay, and the list SHALL show one skeleton row per result that page
holds. A search with no rows SHALL say so and name the kinds turned off. At 375 pixels wide the list SHALL fit with no
sideways scroll.

#### Scenario: A row links to its page

- **WHEN** a visitor clicks a team row on the search page
- **THEN** the team's page opens

#### Scenario: A finding opens its note

- **WHEN** a signed-in user who owns a Finding's Topic clicks the Finding's row and then Bookmark in its note
- **THEN** the note shows Carl's notes and the link to the Finding's page, and the row shows the bookmark at once

#### Scenario: The next page keeps the count

- **WHEN** a user on the first page of 14 results opens page 2
- **THEN** the title still says 14 search results while 4 skeleton rows show, and the rows are numbered 11 to 14

#### Scenario: A tag narrows the results

- **WHEN** a user picks a tag in the page's Tags picker
- **THEN** the url's tags hold it, the page starts at 1, and the results are on Topics with that tag

#### Scenario: An empty search says so

- **WHEN** a visitor opens `/search?q=zzzz&kinds=teams`
- **THEN** the page says nothing matched and that Topics, Podcasts, Findings, and Profiles are turned off

#### Scenario: The list fits a phone

- **WHEN** the search page renders at 375 pixels wide
- **THEN** the page has no horizontal scroll, and each row shows its name and kind

#### Scenario: A Topic row counts visitors

- **WHEN** a search returns a public Topic with 9 viewers and 2 followers
- **THEN** its row reads "9 visitors · 2 followers"

### Requirement: The logo opens the bar's search, and leaves the search page with an empty bar

The search bar SHALL show the search page's query while the search page is open, and SHALL keep its text when the user
leaves the search page any way but the logo. On any other page, while the bar holds text long enough to search, the
header's logo SHALL open the search page for that text, and with no such text the home page. On the search page the logo
SHALL empty the bar and open the home page. While the typeahead's first rows load, its dropdown SHALL show the loading
mug.

#### Scenario: The logo clears the search

- **WHEN** a user on the search page for "speed" clicks the logo
- **THEN** the home page opens with an empty search bar

#### Scenario: The logo returns to the search

- **WHEN** a user on a topic page with "speed" in the search bar clicks the logo
- **THEN** the search page for "speed" opens

#### Scenario: A result keeps the search

- **WHEN** a user on the search page for "speed" opens a topic row
- **THEN** the topic page opens with "speed" still in the search bar

### Requirement: The search page renders for a visitor and is never indexed

`/search` SHALL render on the server for a request without a session cookie, over the results a visitor may see, and in
the browser for a signed-in user, as the other public routes do. It SHALL declare `noindex, follow` and SHALL NOT be
listed in the sitemap, `llms.txt`, or `llms-full.txt`.

#### Scenario: A visitor's search renders on the server

- **WHEN** a visitor's browser without JavaScript opens `/search?q=orbit`
- **THEN** the html holds the public results

#### Scenario: The search page is not indexed

- **WHEN** a crawler fetches `/search?q=orbit`
- **THEN** the page declares `noindex, follow`, and neither the sitemap nor the llms files name any `/search` url

### Requirement: A search result shows its icon where a Finding shows its favicon

A search result that is not a Finding SHALL start at its title, level with a Finding's title, on the search page, on
mobile, and in the search MCP view. Its kind's icon, or a team's or profile's avatar, SHALL sit first on its metadata
line, where a Finding shows its favicon.

#### Scenario: A Topic row puts its icon on its line

- **WHEN** a search returns a Topic and a Finding
- **THEN** both titles start at the same inset, and the Topic's icon sits on its metadata line where the Finding's
  favicon sits

### Requirement: A Topic result carries its image

A Topic row in a search result SHALL include the Topic's image urls, and the search page, the mobile search screen,
and the search MCP view SHALL show the image at the row's left through the shared image component.

#### Scenario: A result shows its image

- **WHEN** a search lists a Topic with an image
- **THEN** its row shows the image before its title

### Requirement: A Podcast Episode result carries its own image and ends with its Topic

A Podcast Episode row in a search result SHALL include the Podcast Episode's own image urls, and the search page and the
mobile search screen SHALL show its image at the row's left through the shared image component, or the podcast
icon until its image is drawn. The row's line SHALL read `Podcast · age · listeners · Topic` with the Topic's name
last, before the play pill, and a Finding row's line SHALL end with `· Topic` the same way, before its chapter pill.
The dot SHALL stay with the Topic's name when the line wraps.

#### Scenario: A podcast result shows its own image

- **WHEN** a search lists a Podcast Episode with its own image
- **THEN** its row shows that image at the `thumbnail` size and the line `Podcast · 1w ago · 2 listeners · Home
  espresso` before its play pill

#### Scenario: A finding result ends with its Topic

- **WHEN** a search lists a Finding
- **THEN** its line reads the source, the age, then `· ` and the Topic's name, with no "in"

### Requirement: A Topic result's row opens the Topic's note

A click or a tap on a Topic result's row, anywhere but its title and its image, SHALL open that Topic's note, the note
the Topic page's header opens, in a popover on the web and a sheet in the mobile app. The Topic SHALL load when the
note opens. The row SHALL hold a note button that opens the same note from a keyboard and a screen reader. The title
and the image SHALL open the Topic's page.

#### Scenario: A row click opens the note

- **WHEN** a user clicks a Topic result's row beside its title
- **THEN** the Topic's note opens over the results, and the search page stays open

#### Scenario: The image opens the Topic

- **WHEN** a user clicks a Topic result's image
- **THEN** the Topic's page opens, as it does from the title

### Requirement: Published Topic Posts are a kind of search result

The site search SHALL find published Topic Posts as the kind `topicPosts`, after `podcastEpisodes` in the kind order,
by a match on the title, the summary, or the body's text. A draft SHALL never be found. A Topic Post SHALL be read
under its Topic's view rules, as a Finding is, and tags SHALL narrow it by its Topic's tags. Its date SHALL be its
published time, and it SHALL have no count, so it follows the counted rows under the `trending` sort.

#### Scenario: A published post matches on its text

- **GIVEN** a published Topic Post on a public Topic whose body holds "orbit" and whose title does not
- **WHEN** a visitor searches "orbit"
- **THEN** the page holds the Topic Post's row with the kind `topicPost`, ranked after every name match

#### Scenario: A draft is never found

- **GIVEN** a draft titled "Orbit notes"
- **WHEN** its author searches "orbit"
- **THEN** the page holds no row for the draft

#### Scenario: A private Topic's post is hidden

- **GIVEN** a published Topic Post titled "Orbit" on a private Topic
- **WHEN** a visitor, or a user with no access to the Topic, searches "orbit"
- **THEN** the page holds no row for the Topic Post, and the Topic's owner finds it

#### Scenario: A post ties after a podcast

- **GIVEN** a Podcast Episode, a published Topic Post, and a Finding that each start with "Orbit"
- **WHEN** a visitor searches "orbit"
- **THEN** the rows read the Podcast Episode, the Topic Post, then the Finding

### Requirement: The Filters menu turns posts on and off

The web Filters menu's Search for group SHALL list Posts after Podcasts with the notebook-pen icon, and turning it
off SHALL leave `topicPosts` out of the search's kinds and its url. The search bar's placeholder and label SHALL name
posts after podcasts on the web and in the mobile app. The MCP `search` tool SHALL take `topicPosts` among its kinds
and return Topic Post rows as the site search does.

#### Scenario: Posts turned off

- **WHEN** a user turns Posts off in Filters on the search page
- **THEN** the url's kinds leave out `topicPosts`, and the page holds no Topic Post row

#### Scenario: An empty search names Posts

- **WHEN** a search with Posts turned off finds nothing
- **THEN** the empty state lists Posts among the kinds turned off in Filters

### Requirement: A Topic Post result shows its image and ends with its Topic

A Topic Post row SHALL include the post's page path, its Topic's id and name, its author, its summary, and its own
image urls, or its Topic's until its own is drawn. The search page, the mobile search screen, and the search MCP view
SHALL show that image at the `thumbnail` size where a Topic row shows its image, or the notebook-pen icon with no
image, the title linking to the post's page, and the line `Post · age · Topic` with the Topic's name linking to the
Topic.

#### Scenario: A post result shows its own image

- **WHEN** a search lists a published Topic Post with its own image
- **THEN** its row shows that image at the `thumbnail` size and the line `Post · 1w ago · Home espresso`

#### Scenario: A post without an image shows its Topic's

- **WHEN** a search lists a Topic Post whose image is not drawn yet, on a Topic with an image
- **THEN** its row shows the Topic's image

#### Scenario: The title opens the post

- **WHEN** a user clicks a Topic Post result's title
- **THEN** the post's page opens, on the web and in the mobile app

### Requirement: A search never waits more than two seconds on the query's embedding

The search function SHALL return its Topics, Findings, teams, and people without waiting more than two seconds on the
embedding of the query that the Podcast Episode search asks for. A search whose embedding takes longer SHALL return the
Podcast Episodes' title and description matches alone, as the podcast-episode-search capability states, with a 200
status.

#### Scenario: A slow embedding leaves the other kinds on time

- **WHEN** a visitor searches "orbit" while the embedding provider takes ten seconds to return
- **THEN** the search returns within about two seconds of its text matches being ready, with its Topic, Finding, team,
  and profile rows and the Podcast Episodes that match by title or description

#### Scenario: The bar, the page, and the tool get the same bound

- **WHEN** the search bar, the `/search` page, and the MCP `search` tool search a new query while embeddings are slow
- **THEN** each gets the text matches after the same two-second limit, and none waits for the embedding

### Requirement: Inspections are their own kind of search result

The search SHALL find inspection Topics as the kind `inspections`, after `topics`, which leaves them out. Their rows
keep the row kind `topic`. The web Filters menu SHALL list Inspections after Topics with the inspection icon. The row
SHALL show that icon and read "Inspection" first, and their podcast episodes' rows SHALL read "Inspection" in the place
of "Podcast". The MCP `search` tool SHALL take `inspections` among its kinds.

#### Scenario: An inspection Topic is found as an Inspection

- **GIVEN** an inspection Topic named "Chatwar Performance" and a Topic named "Chatwar news"
- **WHEN** a user searches "chatwar"
- **THEN** the inspection Topic's row shows the inspection icon and reads "Inspection" first, and the other row reads
  "Topic"

#### Scenario: Inspections turned off

- **WHEN** a user turns Inspections off in Filters and searches "chatwar"
- **THEN** the url's kinds leave out `inspections`, and the page holds no inspection Topic's row

#### Scenario: An inspection podcast episode reads Inspection

- **GIVEN** a published podcast episode of an inspection Topic
- **WHEN** a user finds it in the search
- **THEN** its details line reads "Inspection", how long ago it was published, and its listeners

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

### Requirement: The card filters last until a reload and touch only cards

The kinds SHALL stay set as the reader moves between pages, and a reload SHALL restore every kind. The tables, the
news, and the notes SHALL not be filtered. The mobile app and the MCP views SHALL show every card.

#### Scenario: Kinds kept across pages

- **WHEN** a reader turns Posts off on the home page and opens a profile page
- **THEN** the profile page hides its Topic Post section

#### Scenario: Tables stay whole

- **WHEN** a reader turns Topics and Inspections off on a profile page
- **THEN** the All Topics table still lists every topic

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

### Requirement: Skills follow Inspections in search

The search and its Filters menu SHALL list Skills after Inspections with a distinct package icon. Exclude both special kinds from topics. A Skill result SHALL keep its topic row shape. Its own row and its Podcast Episode rows SHALL read Skill first in the details, including compact, mobile and MCP views.

#### Scenario: A package has an episode

- **WHEN** a reader searches with Skills alone, then Podcasts alone
- **THEN** the first search shows only the Skill Topic, and the second includes the eligible episode labeled Skill

#### Scenario: Removing a mark

- **WHEN** an admin clears a public Skill and it is still eligible for search
- **THEN** its rows revert to ordinary labels and the Topic returns to topics
