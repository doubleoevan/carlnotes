## REMOVED Requirements

### Requirement: The inspection email holds the repository, the commit, the counts, and three Inspection Findings

**Reason**: The inspection email now follows the topic scan email's layout and lists five Inspection Findings linked
to their lines on GitHub. The two requirements added below replace it.

**Migration**: None. Only the inspection email reads its props.

## ADDED Requirements

### Requirement: The inspection email is laid out like the topic scan email

The inspection email's heading SHALL name the inspection kind and the repository's name as capitalized words. Its
intro SHALL give the counts and link the Topic's page. It SHALL show the podcast episode with its cover, link the
repository and the pinned commit under "Carl's notes", and end with a line that links the podcast episode's page. It
SHALL link no audio file and no video file.

#### Scenario: The heading names the inspection kind and the repository

- **GIVEN** a Performance Inspection of the repository `doubleoevan/carlnotes`
- **WHEN** its email is built
- **THEN** its heading reads "Health Code Performance Inspection of Carlnotes", and its subject starts with the same
  words

#### Scenario: A later Inspection gives the counts

- **GIVEN** a Topic's second Inspection, whose comparison set three Inspection Findings to `fixed`, found one new, and
  left two still open
- **WHEN** its email is built
- **THEN** its intro reads "Carl's inspection found 1 new issue worth your time on", then the Topic's name, then
  "with 2 still open and 3 fixed."

#### Scenario: Carl's notes link the repository and the commit

- **GIVEN** an Inspection pinned at a commit whose subject is "docs: show fixed issues"
- **WHEN** its email is built
- **THEN** Carl's notes link the repository and the commit's short SHA on GitHub, followed by the commit's subject

#### Scenario: An Inspection with no Inspection Findings still sends its email

- **GIVEN** an Inspection that reported no Inspection Finding and whose podcast episode has published
- **WHEN** its email is built
- **THEN** its intro says Carl found nothing new, it lists no Inspection Finding, and it links the podcast episode's
  page

#### Scenario: The email links no media

- **WHEN** a recipient reads the inspection email
- **THEN** its podcast episode links open the podcast episode's page, and no link opens the MP3 or the topic video's
  file

### Requirement: The inspection email lists five Inspection Findings linked to GitHub

The inspection email SHALL list the first five Inspection Findings in chapter order among those the comparison left
`open` or `reopened`. Each SHALL show its title, or its symbol without one, linked to its lines on GitHub at the
commit that last saw it, with its file path and impact under the title and its mechanism under them.

#### Scenario: An Inspection with more than five Inspection Findings lists five

- **GIVEN** an Inspection that left two `high`, three `medium`, and two `low` Inspection Findings open, none ranked
- **WHEN** its email is built
- **THEN** it lists the two `high` and the three `medium` Inspection Findings, and the counts say how many there are
  in all

#### Scenario: Carl's ranks are listed first

- **GIVEN** an Inspection whose `low` Inspection Finding Carl ranked first, whose `high` one Carl ranked second, and
  whose other `high` one Carl did not rank
- **WHEN** its email is built
- **THEN** it lists the ranked `low` one, then the ranked `high` one, then the unranked one

#### Scenario: A fixed or dismissed Inspection Finding is not listed

- **GIVEN** an Inspection whose comparison set one `high` Inspection Finding to `fixed`, left one `high` one
  `dismissed`, left one `medium` one `open`, and set one `low` one to `reopened`
- **WHEN** its email is built
- **THEN** it lists the `medium` one and then the `low` one, and neither `high` one

#### Scenario: A listed Inspection Finding links its lines on GitHub

- **GIVEN** an open `high` Inspection Finding in `src/orders.ts` at lines 10 to 20, last seen at commit `older123` of
  `acme/shop`
- **WHEN** its email is built
- **THEN** its title links `https://github.com/acme/shop/blob/older123/src/orders.ts#L10-L20`, and the line under it
  reads "src/orders.ts · High impact"
