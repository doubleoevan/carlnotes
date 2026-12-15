# Spec Delta

## MODIFIED Requirements

### Requirement: The console has an Inspections section with a row for each inspection kind and UTC week

The console SHALL show an Inspections section with a table of one row for each inspection kind and UTC week, for the
latest 12 UTC weeks, the current week included. A UTC week SHALL start on Monday at 00:00 UTC. Each row SHALL show its
week, its inspection kind, the Inspections started, their cost, the false positive share, and the confirmed fixed
share. Each row SHALL also expose the means and sample counts of its stage and source measurements in the existing weekly details. The section's read SHALL go through `isAllowed(user, "admin:console")`.

#### Scenario: One inspection kind shows twelve rows

- **GIVEN** the inspection kinds are `performance` alone and the time is 12:00 UTC on Thursday 2026-12-03
- **WHEN** an admin opens the Inspections section
- **THEN** the table holds 12 rows for `performance`, from the week of 2026-11-30 back to the week of 2026-09-14

#### Scenario: A week with no Inspection still has its row

- **GIVEN** no Inspection started in the week of 2026-11-09
- **WHEN** an admin opens the Inspections section
- **THEN** that week's row shows 0 Inspections started, a cost of 0 dollars, and no share in either share column

#### Scenario: A non-admin cannot read the section

- **WHEN** a visitor or a user who is not an admin requests the Inspections section's data
- **THEN** the visitor gets 401, the user gets 403, and no Inspection, cost, or Inspection Finding Event is read

## ADDED Requirements

### Requirement: Each weekly mean has its own measured count

For each inspection kind and Monday UTC start week the console SHALL average each measured stage duration and numeric source reading field over the Inspections that recorded it. Include measured zeros and available measurements from failed, stopped and deleted-Topic Inspections. Missing data SHALL contribute no sample. Keep partial observations distinguishable. Never weight an Inspection by retries, model calls or finding count.

#### Scenario: Three Inspections have different measurements

- **WHEN** three Inspections of one kind in one week report parsed counts of 0, 10 and missing, and durations of 10, 20 and 30 milliseconds
- **THEN** the parsed mean is 5 from two samples and the duration mean is 20 milliseconds from three
- **AND** an Inspection in another week or of another kind affects neither mean

#### Scenario: A partial read is the only observation

- **WHEN** a killed child has elapsed time but returns no map or memory measurement
- **THEN** the elapsed mean includes its sample and the missing measures show a dash with zero samples
- **AND** the weekly details identify the failed read without exposing repository or file data

#### Scenario: The console receives historical rows

- **WHEN** every Inspection in a week predates the numeric fields or no Inspection started
- **THEN** counts, costs and shares retain their existing definitions and the new means show no measurements

### Requirement: Inspection weeks retain their layout and access rules

The existing admin-only Inspection weeks SHALL display each mean, unit and sample count with the current table, detail buttons, aligned columns, symmetric gaps and insets. The new numbers SHALL remain absent from public and non-admin responses.

#### Scenario: An admin expands a week

- **WHEN** an admin opens details by keyboard or pointer at narrow or wide widths
- **THEN** stage and source means have readable units, aligned counts and equal spacing with no clipped controls
- **AND** the week, cost, shares and existing details remain accessible

#### Scenario: An admin opens a single Inspection

- **WHEN** the admin activates the Inspection name by pointer or keyboard
- **THEN** a modal dialog shows the selected run's Repository, Modules and Commit as labeled values when available
- **AND** Model Calls shows a paginated list of expandable attempts or “None recorded” for an empty history
- **AND** expanding a call highlights its row and displays labeled model, timing, usage, cache and tool details without horizontal scrolling
- **AND** hovering or focusing the name alone requests neither the repository nor the model calls
- **AND** closing the dialog returns focus to the name and keeps the week open with its current sort order

#### Scenario: A non-admin asks for weekly measurements

- **WHEN** an unauthenticated or unauthorized caller requests weekly details
- **THEN** the permission check rejects the request before reading any weekly measurements
