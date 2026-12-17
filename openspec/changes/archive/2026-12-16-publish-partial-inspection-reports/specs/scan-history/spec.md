# Spec Delta

## ADDED Requirements

### Requirement: The Inspection log shows coverage and available media

Web and mobile SHALL show “Audit log” in place of the Brew diary, with “Audit log pages” as the accessible pagination label and the Binder beside the title. List five Inspections per page, newest first. Show start time, linked commit after a muted “at”, status and available film then audio pills. Keep change counts out of rows. Components, types, copy keys, routes, tests and specs SHALL retain their Inspection log names.

#### Scenario: A finished Inspection's row

- **GIVEN** a succeeded Inspection that started on Dec 4 at 8:23 am at commit `08dcada`, whose podcast episode 1 has a
  ready film
- **WHEN** a member opens the Topic's page
- **THEN** its Inspection log row reads "Dec 4 · 8:23 am at 08dcada", with "at" muted, then the film pill and the "E1" pill
- **AND** the row shows no new, fixed, still open, or reopened counts

#### Scenario: An Inspection under way

- **WHEN** a member opens the page while an Inspection runs at commit `60d5ef1`
- **THEN** its row reads "Dec 4 · 9:38 pm at 60d5ef1 Inspecting…", and "Inspecting…" shimmers as a running Scan's line
  does in the Brew diary

#### Scenario: Partial success

- **WHEN** an Inspection skips two rechecks and finishes without media
- **THEN** explain the skipped rechecks and reason in the row, with no Failed label, empty media link, warning or new dialog

#### Scenario: Static checks are incomplete

- **WHEN** the static checks are incomplete
- **THEN** the report and the Inspection log show “Static checks did not finish” on web and mobile

#### Scenario: A failed read

- **WHEN** there is no publishable result and the Inspection fails
- **THEN** show Failed and keep restricted failure details behind existing permissions

## REMOVED Requirements

### Requirement: An inspection Topic's Audit log lists its Inspections where the Brew diary would be

**Reason**: The requirement now uses the internal Inspection log name and includes partial results.

**Migration**: Use “The Inspection log shows coverage and available media”. The customer heading stays “Audit log”.
