# Spec Delta

## MODIFIED Requirements

### Requirement: An inspection Topic's Clipboard card shows no prompt row, and its schedule line reads its schedule

An inspection Topic's Clipboard card SHALL take the place of the info card and the settings card. It SHALL show
"Inspection by" and the owner, the Schedule, "Workspaces · n of n" over the picked paths, then the visibility and the
cost row, with dashed lines between them. It SHALL show no Carl's Prompt row, no Sources, no Max results row, and no
team or follower counts. Its Schedule SHALL read the Topic's inspection schedule in the Topic's time zone and name that
time zone. Both apps SHALL match.

#### Scenario: The Clipboard card has no prompt row

- **WHEN** the owner opens an inspection Topic's page
- **THEN** the page shows the Clipboard card and no info card or settings card
- **AND** the Clipboard card reads "Inspection by" with the owner, and shows no Carl's Prompt row, no Sources, no
  Max results row, and no team or follower counts

#### Scenario: The Clipboard names the workspaces

- **GIVEN** an inspection Topic whose Inspection Repository has five workspaces and reads `apps/storefront` and
  `apps/checkout-api`
- **WHEN** a user views its page
- **THEN** the Clipboard card reads "Workspaces · 2 of 5" over the two paths, right before the visibility and cost row
- **AND** an Inspection Repository with no module paths reads "Workspaces · 5 of 5" over "Whole repository"

#### Scenario: The schedule line reads the Topic's monthly schedule

- **GIVEN** a `performance` inspection Topic scheduled on the first Monday at 09:00 in `UTC`
- **WHEN** a user whose browser is in `UTC` views its page
- **THEN** the Clipboard card's Schedule line reads "Monthly on the first Monday at 9:00 AM UTC", with no Scan
  frequency and no last Scan age

#### Scenario: The schedule line names another time zone

- **GIVEN** a `performance` inspection Topic scheduled on the first Monday at 09:00 in `America/Los_Angeles`
- **WHEN** a user in any time zone views its page
- **THEN** the Clipboard card's Schedule line reads "Monthly on the first Monday at 9:00 AM PT"

#### Scenario: A Topic that is not an inspection Topic keeps its rows

- **WHEN** the owner views a daily Topic that is not an inspection Topic
- **THEN** the page shows the info card with Carl's Prompt, the Sources, the Max results row, and the Schedule, and the
  settings card, as before

### Requirement: A Topic's cost this month counts its Inspections

The Cost this month row of a Topic's info card SHALL add the month's Inspection cost of the Topic to the month's Scan
cost, for whoever sees that row. A Scan's cost SHALL include the Podcast Episode and the film it led to, as an
Inspection's already does. The topic feed's month cost, the settings card's, the activity page's and the calendar's
SHALL come from the same one read. A Fix Prompt costs nothing and adds nothing.

#### Scenario: The cost row counts the Inspections

- **GIVEN** an inspection Topic whose Inspection cost $25.00 this month, and whose members read three Fix Prompts
- **WHEN** its owner views its page
- **THEN** the info card's Cost this month row reads $25.00

#### Scenario: A member of the owning team sees no cost row

- **WHEN** a member of the inspection Topic's owning team views its page
- **THEN** the info card shows no Cost this month row, as on a Topic that runs Scans

#### Scenario: A Scan's Podcast Episode and film count

- **GIVEN** a Topic whose two Scans this month cost $0.20 each, one of which led to a Podcast Episode that cost
  $0.30 and a film that cost $0.50
- **WHEN** its owner views its page, its activity row and its calendar breakdown
- **THEN** each reads $1.20 this month

