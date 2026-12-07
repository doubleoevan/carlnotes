# Spec Delta

## ADDED Requirements

### Requirement: An inspection Topic's page has no manual Scan control and no Journal button

An inspection Topic has no Scans and no Journal. Its page SHALL show no control that starts a manual Scan and no
Journal button, on the web and in the mobile app, as the `repository-inspections` and `topic-memories` capabilities
state. Each requirement of this capability that describes the manual Scan control, a manual Scan, or the Journal button
SHALL apply to a Topic that is not an inspection Topic.

#### Scenario: An inspection Topic's page offers no manual Scan and no Journal

- **WHEN** the owner opens an inspection Topic's page on the web or in the mobile app
- **THEN** the page shows no control that starts a manual Scan and no Journal button

#### Scenario: A Topic that is not an inspection Topic keeps both

- **WHEN** the owner opens the page of a Topic that is not an inspection Topic
- **THEN** the page shows the manual Scan control, and its Scan history shows the Journal button as before

### Requirement: An inspection Topic's Audit log lists its Inspections where the Brew diary would be

An inspection Topic's page SHALL show the Audit log in the Brew diary's place: its Inspections newest first, five to a
page, each with when it started, "Failed" for a failed one, the commit it read linked after a muted "at", a shimmering
"Inspecting…" after the commit while it runs, and its podcast episode's film pill before its audio pill. A row SHALL
show no counts of what changed. The Binder button sits beside its title. Both apps SHALL show the same.

#### Scenario: A finished Inspection's row

- **GIVEN** a succeeded Inspection that started on Dec 4 at 8:23 am at commit `08dcada`, whose podcast episode 1 has a
  ready film
- **WHEN** a member opens the Topic's page
- **THEN** its Audit log row reads "Dec 4 · 8:23 am at 08dcada", with "at" muted, then the film pill and the "E1" pill
- **AND** the row shows no new, fixed, still open, or reopened counts

#### Scenario: An Inspection under way

- **WHEN** a member opens the page while an Inspection runs at commit `60d5ef1`
- **THEN** its row reads "Dec 4 · 9:38 pm at 60d5ef1 Inspecting…", and "Inspecting…" shimmers as a running Scan's line
  does in the Brew diary

### Requirement: A Brew diary row shows its podcast episode's film pill before its audio pill

A Brew diary row whose Scan's podcast episode has a ready film SHALL show the film's pill before the podcast episode's
pill, on the web and in the mobile app. The film's pill SHALL open the film, and the podcast episode's pill SHALL play
its audio. A row whose podcast episode has no ready film SHALL show the audio pill alone. A search result's row keeps
its own Video button and SHALL NOT add this pill.

#### Scenario: A Scan whose podcast episode has a film

- **GIVEN** a Scan whose podcast episode 29 has a ready film
- **WHEN** a user opens the Topic's Brew diary
- **THEN** the Scan's row shows a film pill reading "E29" before the "E29" audio pill

#### Scenario: A Scan whose podcast episode has no film

- **GIVEN** a Scan whose podcast episode has no ready film
- **WHEN** a user opens the Topic's Brew diary
- **THEN** the Scan's row shows the audio pill alone
