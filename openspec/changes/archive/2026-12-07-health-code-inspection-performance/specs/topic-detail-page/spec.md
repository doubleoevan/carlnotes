# Spec Delta

## ADDED Requirements

### Requirement: An inspection Topic's page leaves out the Scan sections and the private chat panel

An inspection Topic has no Sources, no Scans, no Findings, and no private chat panel, and its frequency is never read.
The `repository-inspections` capability states what its page shows and hides. Each requirement of this capability that
describes a Scan, a Source, a Finding, the chat panel, the Topic's frequency, or its max results, which limit its
Findings, SHALL apply to a Topic that is not an inspection Topic, on the web and in the mobile app.

#### Scenario: The Scan sections are absent from an inspection Topic's page

- **WHEN** the owner opens an inspection Topic's page
- **THEN** the page shows no Scan button, no Sources section, and no Findings list

#### Scenario: An inspection Topic's page has no private chat panel

- **WHEN** a user who may edit an inspection Topic opens its page on a wide screen
- **THEN** the page shows no private chat panel, open or collapsed

#### Scenario: An inspection Topic shows no web search line

- **GIVEN** an inspection Topic, which has no search Source
- **WHEN** a user views its page
- **THEN** the page shows no Sources section and no muted web search line marked off

#### Scenario: A Topic that is not an inspection Topic keeps its sections

- **WHEN** the owner views a Topic that is not an inspection Topic, with Sources and a finished Scan
- **THEN** the page shows the Scan button, the Sources section, the Findings list, and the chat panel as before

### Requirement: An inspection Topic's Clipboard card shows no prompt row, and its schedule line reads its schedule

An inspection Topic's Clipboard card SHALL take the place of the info card and the settings card. It SHALL show
"Inspection by" and the owner, the Schedule, "Workspaces · n of n" over the picked paths, then the visibility and the
cost row, with dashed lines between them. It SHALL show no Carl's Prompt row, no Sources, no Max results row, and no
team or follower counts. Its Schedule SHALL read the Topic's monthly schedule in UTC. Both apps SHALL match.

#### Scenario: The Clipboard card has no prompt row

- **WHEN** the owner opens an inspection Topic's page
- **THEN** the page shows the Clipboard card and no info card or settings card
- **AND** the Clipboard card reads "Inspection by" with the owner, and shows no Carl's Prompt row, no Sources, no
  Max results row, and no team or follower counts

#### Scenario: The Clipboard names the workspaces

- **GIVEN** an inspection Topic whose Topic Repository has five workspaces and reads `apps/storefront` and
  `apps/checkout-api`
- **WHEN** a user views its page
- **THEN** the Clipboard card reads "Workspaces · 2 of 5" over the two paths, right before the visibility and cost row
- **AND** a Topic Repository with no module paths reads "Workspaces · 5 of 5" over "Whole repository"

#### Scenario: The schedule line reads the Topic's monthly schedule

- **GIVEN** a `performance` inspection Topic scheduled on the first Monday at 09:00
- **WHEN** a user views its page
- **THEN** the Clipboard card's Schedule line reads "Monthly on the first Monday at 9:00 AM UTC", with no Scan
  frequency and no last Scan age

#### Scenario: A Topic that is not an inspection Topic keeps its rows

- **WHEN** the owner views a daily Topic that is not an inspection Topic
- **THEN** the page shows the info card with Carl's Prompt, the Sources, the Max results row, and the Schedule, and the
  settings card, as before

### Requirement: A Topic's cost this month counts its Inspections

The Cost this month row of a Topic's info card SHALL add the month's Inspection cost of the Topic to the month's Scan
cost, for whoever sees that row. The topic feed's month cost SHALL count the same. A Fix Prompt costs nothing and adds
nothing.

#### Scenario: The cost row counts the Inspections

- **GIVEN** an inspection Topic whose Inspection cost $25.00 this month, and whose members read three Fix Prompts
- **WHEN** its owner views its page
- **THEN** the info card's Cost this month row reads $25.00

#### Scenario: A member of the owning team sees no cost row

- **WHEN** a member of the inspection Topic's owning team views its page
- **THEN** the info card shows no Cost this month row, as on a Topic that runs Scans

### Requirement: The topic page read tells a signed-in user what they may do with an inspection

The page read of an inspection Topic SHALL include three optional fields in the read that is built for a signed-in
user, and never in the copy that every visitor shares: whether the user may read a Fix Prompt, by `fixPrompt:read`,
whether the user may update the Topic's Inspection Findings, by `inspectionFinding:update`, and whether the user may
start an Inspection, by `inspection:start`. The podcast episode page's read holds the first two. The read SHALL hold no
Fix Prompt.

#### Scenario: A user who passes all three may do all three

- **GIVEN** a user who passes `fixPrompt:read`, `inspectionFinding:update`, and `inspection:start` on an inspection
  Topic
- **WHEN** the user reads the Topic's page
- **THEN** the read says the user may read a Fix Prompt, may update Inspection Findings, and may start an Inspection

#### Scenario: A member of a Team the Topic is only shared into may do none

- **GIVEN** a public inspection Topic that a user shared into their own Team, which is not the Topic's owning Team
- **WHEN** a member of that Team reads the Topic's page
- **THEN** all three fields are false

#### Scenario: A visitor's read has none of the fields

- **WHEN** a visitor reads a public inspection Topic's page
- **THEN** the read is the shared copy, and it holds none of the three fields

#### Scenario: The read holds no Fix Prompt

- **WHEN** a user who passes `fixPrompt:read` reads the page of an inspection Topic with four `open` findings
- **THEN** the read holds no Fix Prompt for any finding

### Requirement: A signed-in refresh shows the loading state of the page asked for

A page request that brings a session cookie renders in the browser, so its html SHALL hold the loading state of the
page asked for: the topic feed's skeleton for the home and `/topics`, the steeping line for an inspection Topic's page,
the Topic skeleton for another Topic's page, and the steeping line for any other page. An inspection Topic's page SHALL
steep until its read returns and never show the Topic skeleton. The app tells it from its slug, which ends in its kind.

#### Scenario: A refresh of an inspection Topic's page

- **WHEN** a signed-in user refreshes `/topics/<id>/acme-shop-performance-inspection`
- **THEN** the html shows the steeping line at the page's width and no skeleton
- **AND** the page keeps steeping until the Topic's read returns

#### Scenario: A refresh of another Topic's page

- **WHEN** a signed-in user refreshes the page of a Topic that runs Scans
- **THEN** the html shows the Topic skeleton, which the page keeps until its read returns

#### Scenario: A refresh of the home

- **WHEN** a signed-in user refreshes the home
- **THEN** the html shows the topic feed's skeleton
