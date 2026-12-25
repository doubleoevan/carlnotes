## ADDED Requirements

### Requirement: Every inspection Topic's frequency is Monthly, Weekly or On push

The frequency select of an inspection Topic's edit form and of the schedule card SHALL list Monthly, then Weekly if the
owner's plan runs the kind weekly or on a push, then On push for every kind if the owner is on Enterprise Scale or is an
admin and the GitHub App is installed for the repository. With On push picked the field SHALL hide its week, day and
time selects. The new inspection dialog SHALL offer Monthly and Weekly alone.

#### Scenario: A Tech Stack Topic switches to On push

- **GIVEN** a weekly Tech Stack Topic on Enterprise Scale whose repository has the GitHub App
- **WHEN** its owner picks On push in the edit form and saves
- **THEN** the repository's scheduled frequency is `push`, the next push to the default branch starts an Inspection,
  and no weekly slot shows on the calendar

#### Scenario: No GitHub App

- **GIVEN** a Topic whose repository was added by its public url
- **WHEN** an editor opens its frequency select
- **THEN** it lists Monthly and Weekly and no On push

#### Scenario: A plan below Enterprise Scale

- **GIVEN** a Tech Stack Topic on Enterprise Growth whose repository has the GitHub App
- **WHEN** an editor opens its frequency select
- **THEN** it lists Monthly and Weekly and no On push

#### Scenario: An admin tests On push

- **GIVEN** a Tech Stack Topic on Premium owned by an admin, whose repository has the GitHub App
- **WHEN** the admin opens its frequency select
- **THEN** it lists Monthly, Weekly and On push

### Requirement: A saved frequency falls back to what the plan and the GitHub App allow

A save SHALL store the choice as the repository's scheduled frequency: `monthly`, `weekly` or `push`. A saved Weekly
SHALL run monthly while the owner's plan allows no weekly schedule. A saved On push SHALL run at the weekly or monthly
schedule the plan allows while the GitHub App is not installed, or while its owner is neither on Enterprise Scale nor an
admin. A request to save On push for such an owner SHALL save the weekly or monthly choice instead.

#### Scenario: A saved push loses the GitHub App

- **GIVEN** a Tech Stack Topic saved On push whose GitHub App installation is removed
- **THEN** it runs weekly on its scheduled day and time

### Requirement: A push starts at most one Inspection a Topic a day

A push to an inspection Topic's default branch SHALL start its Inspection after the quiet period and the deadline the
push window sets, and no sooner than a day after the Topic's last Inspection a push started.

#### Scenario: Two pushes in one afternoon

- **GIVEN** an On push Topic whose push Inspection started at 1:00 PM
- **WHEN** another commit is pushed at 3:00 PM
- **THEN** the next Inspection starts no sooner than 1:00 PM the next day

## MODIFIED Requirements

### Requirement: Plan and kind determine frequency

Free public Quality and future free Tech Stack always use monthly frequency. For paid work, Quality follows Performance.
The system SHALL resolve frequency from the plan and kind for previews, scheduled checks, estimates and push
eligibility, unless the owner or an editor saved a choice. An owner whose plan includes no inspections SHALL read the
Enterprise plan's frequencies. Only a schedule read with no plan SHALL keep its kind's interval of days. Web, mobile,
API and MCP SHALL use `frequency` for the inspection schedule in previews and repository details. Unbuilt kinds SHALL
never start. No plan SHALL start a kind on a push by default: a Topic starts on a push only once it is saved On push.
A Topic saved On push on a public URL without an installation SHALL use weekly scheduling.

#### Scenario: Weekly slot

- **WHEN** a Growth Performance Topic is due at its chosen weekday and time in its Topic's time zone
- **THEN** start at most once in that Sunday to Saturday week of the Topic's time zone apart from the existing
  failed-start retry

#### Scenario: No installation

- **WHEN** a Topic saved On push has only a public URL
- **THEN** show and use weekly until an active installation exists

#### Scenario: Push classification

- **WHEN** a verified push starts work
- **THEN** record scheduled trigger with push origin, using scheduled speech and mutual exclusion

#### Scenario: A Premium Tech Stack Topic with no saved choice

- **GIVEN** a Premium owner's Tech Stack Topic with no saved frequency, scheduled for Monday at 9:00 AM
- **THEN** the edit form, the calendar and the sweep all read Weekly, and it starts on Mondays at 9:00 AM
