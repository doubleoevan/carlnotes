## MODIFIED Requirements

### Requirement: What sits past the first screen stays a read of its own

A page read SHALL NOT hold a comment thread past its first page, a later page of a list, a chart selection other than
the default, a team's notes, or the day's recap. Each SHALL stay a read of its own, started if the reader reaches it. A
page read SHALL hold one page of each long list it pages, and SHALL NOT select more rows of that list than the page. The
counts that a page refreshes on a timer, the layout's reads, and the page's view count SHALL stay their own requests
too.

#### Scenario: A later page of comments is its own read

- **WHEN** a reader opens the second page of a Topic Post's comment thread
- **THEN** the page sends the comments read for that page, and the page read is not sent again

#### Scenario: The recap never holds a page read

- **WHEN** a signed-in user's home loads while the day's recap waits on its model call
- **THEN** the home's read returns without the recap, and the recap arrives from its own read

#### Scenario: A later page of a team's or a profile's Topics is its own read

- **WHEN** a reader opens the second page of a team's or a profile's topic cards or topics table
- **THEN** the page sends that list's page read alone, and the page read is not sent again

### Requirement: Each page read has a query budget, a request budget, and a concurrent query bound

A visitor's cold page read SHALL send at most its page's query budget, counted on a fixture that returns a row to every
branch of the read, and a warm one SHALL send none. Each page's server render SHALL send one api request. The statements
a page read has in progress at once SHALL stay under a bound that the same test holds, so one page read never takes most
of a replica's connection pool.

#### Scenario: The profile, the team page, and the home

- **WHEN** the budget test reads each cold as a visitor
- **THEN** the profile sends at most 15 statements, the team page 12, and the home 10

#### Scenario: The topic, the podcast episode, and the Topic Post pages

- **WHEN** the budget test reads each cold as a visitor
- **THEN** the topic page sends at most 24 statements, the podcast episode page 19, and the Topic Post page 8

#### Scenario: A Dashboard page

- **WHEN** the budget test reads a Dashboard's page read cold as a visitor
- **THEN** it sends at most 4 statements

#### Scenario: A signed-in home

- **WHEN** the budget test reads the home as a signed-in user
- **THEN** it sends at most 21 statements, and at most 11 once the home's shared ids are cached

#### Scenario: A new query or request fails the test

- **WHEN** a change adds a statement to a page read past its budget, or a second api request to a page's render
- **THEN** that page's budget test fails

#### Scenario: Too many concurrent queries fail the test

- **WHEN** a change starts more statements at once in a page read than its bound allows
- **THEN** that page's budget test fails
