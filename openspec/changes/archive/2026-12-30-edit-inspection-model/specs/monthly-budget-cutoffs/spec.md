## MODIFIED Requirements

### Requirement: Show an advisory Inspection Budget

An Inspection SHALL show the owner any shortfall. Keep one Run action. Check available funds before dispatch. A reminder alone does not block the run. Preserve the limits of the customer's own provider.

#### Scenario: A member starts after the reminder
- **WHEN** the owner has enough money remaining after open holds
- **THEN** reserve the selected work and keep the owner's balance private from other readers

#### Scenario: The first or scheduled read exceeds the remaining Budget
- **WHEN** available funds cannot cover the required start amount
- **THEN** refuse the start before a paid call, leave no new hold and start no workflow

### Requirement: The plans page shows each plan's cutoffs

The plans page SHALL show a "Feature windows" table in a card of its own, on its own row under the plan cards, with
every row on one page.

#### Scenario: Plan columns and cutoff rows

- **WHEN** the plans page displays Feature windows
- **THEN** It SHALL have a row for each cutoff kind in the kinds' order and a last row for the spent fund
at 100 percent, and a column for each plan headed by the plan's name. Each cell
SHALL read the plan's share from the plan config, "Always short" for full Podcast Episodes on the free plan, and "Moves
each day" for daily Scans. A cell of any other kind the plan has no share for SHALL be blank.
- **AND** The docs page on plans
and limits SHALL keep the same table in its markdown, so the docs search reads its numbers, and a test SHALL fail if
the two tables differ in any cell.
- **AND** The manual Inspections row SHALL read "Check the Budget before running an inspection" and sit between the daily
Scans row and the manual Scans row. All Enterprise columns SHALL show 80% for the inspection reminder. The Free, Plus, and Premium cells SHALL be blank in that row,
with no "None", and wherever else a table of the plans' cutoffs is drawn for a customer those cells SHALL be blank too.
The last row SHALL read "Brews and new inspections pause until the 1st".

#### Scenario: A changed share fails the docs check
- **GIVEN** a plan's Podcast Episodes share changed in the plan config
- **WHEN** the tests run before the docs table is updated
- **THEN** the docs table test fails and names the cell that differs

#### Scenario: The table needs no pagination
- **WHEN** a visitor opens the plans page on a phone
- **THEN** every row of the feature windows table shows, and the plan columns scroll beside the frozen first column

#### Scenario: The Enterprise column reads its shares

- **WHEN** the plans page renders the feature windows table
- **THEN** the Enterprise cutoff rows read 50%, 70%, 85%, "Moves each day", 80%, 90%, and 100% in order

#### Scenario: The other plans' cells are blank in the inspection row

- **WHEN** the plans page renders the feature windows table
- **THEN** the Free, Plus, and Premium cells are blank, with no "None", in the row "Check the Budget before running an inspection"

#### Scenario: A docs table with None in a blank cell fails the docs check

- **GIVEN** the docs page's table reads "None" in the Premium cell of the manual Inspections row
- **WHEN** the tests run
- **THEN** the docs table test fails and names that cell

#### Scenario: The last row names inspections

- **WHEN** the plans page renders the feature windows table
- **THEN** its last row reads "Brews and new inspections pause until the 1st" with 100% in every plan column

#### Scenario: A docs table without the Enterprise column fails the docs check

- **GIVEN** the docs page's table still has three plan columns and no inspection rows
- **WHEN** the tests run
- **THEN** the docs table test fails
