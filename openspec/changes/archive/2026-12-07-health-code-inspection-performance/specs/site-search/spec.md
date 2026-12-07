## ADDED Requirements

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
