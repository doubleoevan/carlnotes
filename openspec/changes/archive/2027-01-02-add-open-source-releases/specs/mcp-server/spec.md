# Spec Delta

## ADDED Requirements

### Requirement: Results name the kind of a Topic and the Skill of a Finding

Every tool result that carries a Topic's inspection kind or package SHALL carry `topicKind` beside them. A Finding whose
package has a public Skill Topic SHALL carry that Skill's title, url and package, and the result's text SHALL name it.

#### Scenario: An agent reads Open Source Releases

- **WHEN** a client without an account calls read_topic_feed for Open Source Releases
- **THEN** each Finding whose package has a public Skill carries the Skill's title, url and package, and the others
  carry none

#### Scenario: A private Skill

- **WHEN** the Skill of a Finding's package is private or deleted
- **THEN** no result names it, whoever asks

#### Scenario: An older client

- **WHEN** a client that knows only `inspectionKind` and `packageSkill` reads a result
- **THEN** both fields are there as before

### Requirement: An agent reads offers of a transfer and makes none

read_activity SHALL list the offers that the caller received and made, with their state, their end date and the
repository if the caller may see its name. No tool SHALL make, accept, decline or withdraw an offer, and the routes for
it SHALL refuse an agent's key.

#### Scenario: An agent looks for offers

- **WHEN** an agent of the recipient calls read_activity
- **THEN** the open offer is there with its page address, its end date and its state

#### Scenario: An agent tries to accept

- **WHEN** an agent sends the offer's id to respond_to_invite or its key to the route
- **THEN** both refuse, and nothing moves

## MODIFIED Requirements

### Requirement: The search tool runs the site's search
The server SHALL expose `search`, taking the same `q`, `kinds`, `sort`, `page`, and `size` the `/search` url takes,
validated by the same contract, and returning the site search's page for the caller: a visitor's public results, or a
user's results under their access. Include `skills` after `inspections` and `releases` after `skills` in the
accepted kinds.

#### Scenario: Return the authorized site search page

- **WHEN** a client calls search
- **THEN** Each row SHALL include its absolute url on the site, and the result SHALL include the absolute `/search` url
  of the same search. The tool SHALL count one hit against the search rate limit under the caller's rate limit key and
  SHALL return a message, not a result, to a caller past it. It SHALL be annotated `readOnlyHint: true`, and its text
  SHALL list each row's kind, name, and url.

#### Scenario: An agent finds a team by name
- **WHEN** an anonymous client calls `search` with `q: "orbit"` and `kinds: ["teams"]`
- **THEN** the result lists the public teams named "orbit" with their urls, the same rows `/search?q=orbit&kinds=teams`
  shows a visitor

#### Scenario: A user's search includes their private topics
- **WHEN** an authenticated client searches the name of the user's private Topic
- **THEN** that Topic is listed, and an anonymous client's same search does not list it

#### Scenario: The search tool is read-only
- **WHEN** a client lists tools
- **THEN** `search` has a read-only hint

#### Scenario: An agent selects Skills

- **WHEN** a visitor calls search with only skills
- **THEN** return the same ordered public Skill Topic results as the site, with package identity and canonical URLs,
  without exposing drafts or adding a write tool

#### Scenario: An agent selects Releases

- **WHEN** a visitor calls search with only releases
- **THEN** return the Open Source Releases Topic with its canonical URL, and nothing else
