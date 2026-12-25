## MODIFIED Requirements

### Requirement: Month-to-date variable cost is observed from the Scan budget
Month-to-date variable cost SHALL be observed, never estimated. A user row's cost SHALL be the live spend of the user's
key at the LiteLLM proxy, read in one request a page, and SHALL be unknown if that read fails or lists no such key. The
cost sort and the cost total SHALL use the month's recorded spend. The cost SHALL be described as covering only what
flows through the budget (models, Firecrawl, and, once ingestion tracking lands, Exa and the paid sources), and SHALL be
labelled "Cost this month", never presented as the user's full cost to serve.

#### Scenario: Cost matches the budget spend
- **WHEN** a user's month-to-date variable cost is rendered
- **THEN** it equals the live spend of the user's key at the proxy, labelled "Cost this month"

#### Scenario: The proxy cannot be read
- **WHEN** the proxy does not answer a page's spend read
- **THEN** each row of the page shows its cost as unknown, and the rows still sort by the month's recorded spend

### Requirement: Inspection weeks retain their layout and access rules

The existing admin-only Inspection weeks SHALL display each mean, unit and sample count with the current table, detail
buttons, aligned columns, symmetric gaps and insets. A week SHALL list its Inspections 100 a page, newest first, with
"Show more inspections" while more remain. The new numbers SHALL remain absent from public and non-admin responses.

#### Scenario: An admin expands a week

- **WHEN** an admin opens details by keyboard or pointer at narrow or wide widths
- **THEN** stage and source means have readable units, aligned counts and equal spacing with no clipped controls
- **AND** the week, cost, shares and existing details remain accessible

#### Scenario: An admin opens a single Inspection

- **WHEN** the admin activates the Inspection name by pointer or keyboard
- **THEN** a modal dialog shows the selected run's Repository, Modules and Commit as labeled values when available
- **AND** Model Calls shows a paginated list of expandable attempts or “None recorded” for an empty history
- **AND** expanding a call highlights its row and displays labeled model, timing, usage, cache and tool details without
  horizontal scrolling
- **AND** hovering or focusing the name alone requests neither the repository nor the model calls
- **AND** closing the dialog returns focus to the name and keeps the week open with its current sort order

#### Scenario: A non-admin asks for weekly measurements

- **WHEN** an unauthenticated or unauthorized caller requests weekly details
- **THEN** the permission check rejects the request before reading any weekly measurements
