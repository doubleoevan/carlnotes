## ADDED Requirements

### Requirement: Every admin route turns a request away the same way

Every admin route SHALL check its capability through one gate that asks `isAllowed` for the route's capability. A
signed-out request SHALL get 401 with `{ "error": "unauthorized" }`, and a user without the capability SHALL get 403
with `{ "error": "forbidden" }`. A report's resolution SHALL ask for the capability it needs. The console's routes SHALL
send `Cache-Control: private, no-store` on every response, a rejection included.

#### Scenario: A signed-out request is unauthorized

- **WHEN** a signed-out visitor calls an admin route
- **THEN** the api answers 401 with `{ "error": "unauthorized" }` and reads nothing the route returns

#### Scenario: A user without the capability is forbidden

- **WHEN** a signed-in user who is not an admin calls an admin route
- **THEN** the api answers 403 with `{ "error": "forbidden" }`

#### Scenario: Blocking a report's author asks for the admin block

- **WHEN** an admin resolves a report as blocked
- **THEN** the gate is asked for `admin:setAdminBlock`, and for a removed or cleared report it is asked for
  `admin:console`

#### Scenario: A console rejection is never cached

- **WHEN** the role picker's accounts route turns a request away
- **THEN** the response has `Cache-Control: private, no-store`

### Requirement: The role picker reads its users a page at a time

The Manage admins dialog SHALL read the admins, and the users its add menu offers, a page at a time in id order, at
most 100 users a page, with the cursor of the next page, null after the last. A request MAY ask for one role and a
search of email and username, and a cursor or role that is not well formed SHALL get 400. A user
SHALL include their avatar version, never the avatar's storage key or source. Each list SHALL show more while another
page follows.

#### Scenario: The first page is limited

- **GIVEN** 250 users
- **WHEN** an admin reads the role picker's accounts
- **THEN** the response holds the first 100 users in id order and the cursor of the next page

#### Scenario: The cursors return every user once

- **GIVEN** 250 users
- **WHEN** an admin follows each page's cursor until it is null
- **THEN** the pages hold 100, 100, and 50 users, and together every user once in id order

#### Scenario: A malformed page request is rejected

- **WHEN** an admin asks for the accounts with an empty cursor, a cursor past 128 characters, or an unknown role
- **THEN** the api answers 400

### Requirement: A team's topic count counts each topic once, and its spend counts the topics it owns

The teams table's topic count SHALL count each Topic once: the Topics the team owns and the Topics shared into it,
where a Topic the team owns and also shares into itself counts once. The team's spend this month SHALL count the scans
and chat of the Topics it owns and the chat of its own team room, never a Topic shared into it, whose spend stays with
the team or user that owns it.

#### Scenario: An owned topic also shared in counts once

- **GIVEN** a team that owns Topics A and B, with B also shared into it, and Topic C shared in from another team
- **WHEN** an admin opens the teams table
- **THEN** the team's topic count reads 3

#### Scenario: A shared-in topic's spend stays with its owner

- **GIVEN** that team, with this month's scans and chat on all three Topics and one turn in its team room
- **WHEN** an admin opens the teams table
- **THEN** the team's spend counts the scans and chat of A and B and its team room's turn, and none of C's

## MODIFIED Requirements

### Requirement: A topic's follower count opens its followers

In the console's topics subtable, a Topic's follower count SHALL open that Topic's followers beneath its row. Each
follower's row SHALL show, in the users table's order, their avatar and username linking to their profile, their email
linking to their activity page and their plan linking to their account page as the users table links them, their signup
date, and last login, then when they followed, whether the Topic's emails reach them, how many of the Topic's emails
they received, and when it last emailed them. The followers SHALL be the people the count counts: active subscriptions,
never the owner's own. They SHALL be read when the count is opened, through a route only an admin may call. The table
SHALL sort by any of its columns in either direction, newest follow first by default, and SHALL jump to any page, which
the route reads by page number, at most 100 followers a page. The route SHALL count the emails of the page's followers
alone, unless the sort is by Emailed or Last email, which reads them for every follower. The totals across every
follower SHALL come from one aggregate read with the default order's first page, once when the table opens. A Topic row
SHALL show one subtable at a time, its scan costs or its followers. The owner's own topics table SHALL keep a plain
follower count.

#### Scenario: A follower count opens the followers

- **WHEN** an admin activates a Topic's follower count in the console
- **THEN** a table of that Topic's followers renders beneath the row, and the count's marker shows it is open

#### Scenario: A follower's row counts the emails they received

- **GIVEN** a follower the Topic has emailed three times
- **WHEN** an admin opens the Topic's followers
- **THEN** that follower's row reads 3 under Emailed, and the date of the third under Last email

#### Scenario: The list matches the count

- **GIVEN** a Topic whose owner follows it, with two active followers and one who unfollowed
- **WHEN** an admin opens its followers
- **THEN** the count reads 2 and the table lists those two followers

#### Scenario: Followers load on demand

- **WHEN** the console opens a topics subtable
- **THEN** no follower has been read, and the first read happens when a follower count is opened

#### Scenario: A topic with no followers cannot be opened

- **WHEN** a Topic's follower count is zero
- **THEN** the count button is disabled

#### Scenario: Only an admin reads followers

- **WHEN** a signed-out visitor or a user who is not an admin calls the subscribers route
- **THEN** the visitor gets 401, the user gets 403, and no subscriber is read

#### Scenario: The owner's own table keeps a plain count

- **WHEN** a user views their own topics on their profile
- **THEN** the follower count is plain text that opens nothing

#### Scenario: The pages return every follower once, newest first

- **GIVEN** a Topic with 23 followers, four of them followed at the same moment across a page boundary
- **WHEN** an admin reads the five pages of five by page number, in any order
- **THEN** the pages hold every follower once, newest first, and only the first page holds the totals

#### Scenario: A sort by a column other than the emails reads no follower's emails

- **WHEN** an admin sorts a Topic's followers by username
- **THEN** the page read leaves the emails out, the emails are counted for the page's followers alone, and no totals
  are read again

#### Scenario: A sort by the emails reads every follower's emails

- **WHEN** an admin sorts a Topic's followers by Emailed
- **THEN** the page read orders every follower by the emails the Topic sent them
