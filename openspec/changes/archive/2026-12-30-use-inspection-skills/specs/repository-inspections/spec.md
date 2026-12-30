# Spec Delta

## MODIFIED Requirements

### Requirement: The inspection Topic's page shows the repository, the Inspection Findings, and the media

The topic page of an inspection Topic SHALL show the repository line as its header's description, with the commit and
no stage, then the "Health Code film" section, the "Health Code podcast" player, and the Inspection
Findings list with a status filter. It SHALL hide the Sources, the Scan button, the Findings feed, the
podcast switch, the private chat panel, and the Journal. The web page and the mobile screen SHALL show and hide the
same sections from shared components.

#### Scenario: A member opens the page

- **WHEN** a member opens an inspection Topic's page
- **THEN** the header's description reads GitHub's icon and the repository's `owner/name` at the last Inspection's
  short commit SHA
- **AND** the page shows the "Health Code film" section, then the "Health Code podcast" player, then the findings list

#### Scenario: The Scan sections are absent

- **WHEN** anyone opens an inspection Topic's page
- **THEN** it shows no Sources, no Scan button, no Findings feed, no podcast switch, no private chat panel, and no
  Journal button

#### Scenario: An Inspection under way

- **WHEN** a member opens the page while an Inspection is under way
- **THEN** the header's repository line shows no stage, and the button's place reads "Carl is inspecting…"

#### Scenario: The mobile screen matches

- **WHEN** the same Topic is opened in the app
- **THEN** the screen shows and hides the same sections

### Requirement: The inspection Topic's page offers Inspect, its stop, and the pause to its editors

The page SHALL offer an "Inspect" button at its top right, in both apps, to a user who passes `inspection:start`. A
press SHALL open the read choices and their estimates for the saved workspaces. Only confirmation starts a manual Inspection. While a read is queued, show “Waiting to read the repository…”. Once the read starts the button's
place SHALL read "Carl is inspecting…", with a pause icon, "Stop this inspection", for that user. No MCP tool SHALL
start an Inspection of an existing Topic. The page SHALL explain the pause and offer Check again if readable
or Connect GitHub if access was lost.

#### Scenario: A user who passes the gate sees Inspect

- **WHEN** a user who passes `inspection:start` opens the page and presses "Inspect"
- **THEN** the reader sees the available estimates for the saved workspaces and can confirm a choice through the start gate

#### Scenario: An Inspection under way

- **WHEN** a member opens the page while an Inspection runs
- **THEN** the button's place reads "Carl is inspecting…"
- **AND** a user who passes `inspection:start` sees the pause icon beside it, and a member who does not sees none

#### Scenario: A subscriber sees no start control

- **WHEN** a subscriber who passes neither `inspection:start` nor `topic:edit` opens the page
- **THEN** it shows no "Inspect" and no pause reason

#### Scenario: An editor of a paused Inspection Repository

- **GIVEN** an Inspection Repository paused as `archived`
- **WHEN** an editor opens the page
- **THEN** it says that the repository was archived and offers "Check again"

#### Scenario: An editor of an unavailable repository

- **GIVEN** an Inspection Repository paused as `unavailable`
- **WHEN** an editor opens the page
- **THEN** it names the known reason and offers the permitted recovery action

#### Scenario: A refused manual start says why

- **WHEN** an editor's Inspect is refused as unchanged, as already under way, as short of budget, or as paused
- **THEN** the page shows that reason, and for a short budget the amount

#### Scenario: No MCP tool starts one

- **WHEN** an AI Agent lists the MCP tools
- **THEN** `create_inspection` starts the first Inspection of a new inspection Topic, and no tool starts an Inspection
  of an existing one

### Requirement: The new inspection dialog shows the inspection estimate, and nothing is charged until the user confirms

Both apps SHALL show the preview estimate below the workspaces table with the selected size at right. Show Free and the monthly schedule for free public Quality. For paid work show the whole-dollar estimate or measured range. Opening, previewing, selecting and closing SHALL incur no charge or reservation and start no Inspection. Only confirmation in the dialog showing that estimate may start work or reserve or charge funds.

#### Scenario: The estimate shows before the create

- **GIVEN** a preview that returned an inspection estimate of 2430 cents
- **WHEN** the dialog shows its create control
- **THEN** it reads "Estimate: $24" before the user creates the inspection Topic

#### Scenario: CarlNotes's estimate

- **GIVEN** a preview of a repository of 14,800,000 measured bytes with no module picked
- **WHEN** the dialog shows its create control
- **THEN** it reads "Estimate: $182"

#### Scenario: Closing the dialog charges nothing

- **GIVEN** a dialog that shows an estimate of 2430 cents
- **WHEN** the user closes it without confirming
- **THEN** nothing is written, reserved, or charged, and no Inspection starts

#### Scenario: A pick that changes the estimate is shown before the create

- **GIVEN** a dialog that showed "Estimate: $182" for the whole repository of 14,800,000 measured bytes
- **WHEN** the user picks `apps/api` alone, 3,000,000 bytes
- **THEN** the dialog shows "Estimate: $40" before the create control confirms anything
- **AND** "Estimate" reads muted, and the price flashes once as it changes in both apps, as the visitors count does

#### Scenario: An estimate at the minimum reads Minimum

- **GIVEN** a dialog whose pick of 50,000 bytes has the minimum estimate of 500 cents
- **WHEN** the dialog shows its create control
- **THEN** the minimum amount reads "Estimate: $5" using the same whole-dollar format as any other estimate
- **AND** a pick whose estimate rises above 500 cents shows its updated estimate

### Requirement: The inspection Topic's page names the feature and its schedule, and shows no prompt

The page SHALL label the Topic "Health Code Inspection", or "Health Code" on a badge where space is tight. Its
Clipboard card SHALL show no prompt row, and its schedule line SHALL read its schedule. Its Topic Posts section SHALL
be titled "Changelog 🚀" and its notes section SHALL retain the kind’s display name followed by lowercase "notes". Use "Inspection notes" for an unknown kind. Its delete dialog SHALL count its Inspection Findings
and its Inspections. Both apps SHALL show the same.

#### Scenario: The info card

- **WHEN** anyone opens a Performance inspection Topic's page
- **THEN** it reads "Health Code Inspection", its Clipboard card shows no prompt row, and its schedule line reads
  "Monthly on the first Monday at 9:00 AM UTC"

#### Scenario: The section titles

- **WHEN** anyone opens a Performance inspection Topic's page
- **THEN** its Topic Posts section reads "Changelog 🚀" and its notes section reads "Performance notes"
- **AND** an ordinary Topic and a profile keep "Open Mic 🎤", and that Topic keeps "Tasting notes"

#### Scenario: The delete dialog

- **GIVEN** an inspection Topic with 7 Inspection Findings and 3 Inspections
- **WHEN** its owner opens the delete dialog
- **THEN** the dialog counts 7 findings and 3 inspections
