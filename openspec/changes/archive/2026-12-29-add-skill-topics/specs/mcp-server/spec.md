# Spec Delta

## MODIFIED Requirements

### Requirement: The search tool runs the site's search
The server SHALL expose `search`, taking the same `q`, `kinds`, `sort`, `page`, and `size` the `/search` url takes,
validated by the same contract, and returning the site search's page for the caller: a visitor's public results, or a
user's results under their access. Include `skills` after `inspections` in the accepted kinds.

#### Scenario: Return the authorized site search page

- **WHEN** a client calls search
- **THEN** Each row SHALL include its absolute url on the site, and the result SHALL include the absolute `/search` url of the same search. The tool SHALL count one hit against the search rate limit under the caller's rate limit key and SHALL return a message, not a result, to a caller past it. It SHALL be annotated `readOnlyHint: true`, and its text SHALL list each row's kind, name, and url.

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
- **THEN** return the same ordered public Skill Topic results as the site, with package identity and canonical URLs, without exposing drafts or adding a write tool
