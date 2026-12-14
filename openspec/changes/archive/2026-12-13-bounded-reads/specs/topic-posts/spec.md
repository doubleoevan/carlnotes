## REMOVED Requirements

### Requirement: A list of Topic Posts pages on the server if the request asks

**Reason**: A read that did not ask for pages held every Topic Post card, so one request could read a Topic's, a
person's, or a team's whole list. Every list read now holds one page, and the requirement added below states it.

**Migration**: A read that names no page gets the first page of six cards and the count of all of them, in the fields
the released contract already reads. A later page is read by its page number. The MCP tools page their own reads.

## ADDED Requirements

### Requirement: Every list read of Topic Posts holds one page

A read of a Topic's, a person's, or a team's Topic Posts SHALL get one page of six cards and the count of all of them,
the first page if the read names none, and each later page SHALL be requested from the server. No list read SHALL hold
a post's body, and no list read SHALL select more than one page of rows.

#### Scenario: A Topic's page read holds one page of posts

- **GIVEN** a Topic with 30 published Topic Posts
- **WHEN** the web reads the Topic's page
- **THEN** the payload holds six Topic Post cards and a count of 30, and the section's title counts 30

#### Scenario: A profile's Signature posts keeps its whole count

- **WHEN** the web reads the profile of a person with fourteen published Topic Posts
- **THEN** Signature posts holds the first six cards, featured ones first, reads "14 posts", and requests each later
  page from the server

#### Scenario: A read that names no page holds the first page

- **GIVEN** a Topic with 30 published Topic Posts
- **WHEN** a released app lists the Topic's Topic Posts without asking for pages
- **THEN** it holds the first six cards and a count of 30, and none holds a body
