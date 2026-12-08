## ADDED Requirements

### Requirement: Installed private repositories stay private

A valid grant SHALL permit an unarchived private repository through the same preview, confirmation, creation and access gates as URL creation. Lock visibility to private, including transfers. No private Topic, issue, Journal fact, episode or film SHALL enter public pages, site search, Specials, feeds, embeddings or public metadata.

#### Scenario: Visibility bypass

- **WHEN** an owner, team lead, MCP client or direct API request tries to widen visibility
- **THEN** refuse and keep the Topic private

#### Scenario: Canary across outputs

- **WHEN** an inspection includes a distinctive private title and code fragment
- **THEN** find neither in listings, dashboards, search, vectors, feeds, shares, sitemaps, anonymous media, captions or cached pages

#### Scenario: Public to private

- **WHEN** a formerly public repository becomes private
- **THEN** stop URL access, purge derivatives and require an authorized connection before resuming privately

### Requirement: Plan and kind determine cadence

The system SHALL resolve cadence from the plan and kind for previews, scheduled checks, estimates and push eligibility. Unbuilt kinds SHALL never start. A push kind on a public URL without an installation SHALL use weekly scheduling.

#### Scenario: Weekly slot

- **WHEN** a Growth Performance Topic is due at its chosen UTC weekday and time
- **THEN** start at most once in that UTC week apart from the existing failed-start retry

#### Scenario: No installation

- **WHEN** a push-enabled kind has only a public URL
- **THEN** show and use weekly until an active installation exists

#### Scenario: Push classification

- **WHEN** a verified push starts work
- **THEN** record scheduled trigger with push origin, using scheduled speech and mutual exclusion

### Requirement: Starts require a current funded estimate

Before starting the system SHALL check active repository entitlement and all payer allowances net of reservations. Price the selected read and guidance. Reserve its approved amount atomically. Retain the current start rules for legacy workflows.

#### Scenario: Refused manual start

- **WHEN** either allowance falls short
- **THEN** return the shortfall without charging or creating work

#### Scenario: Automatic shortfall

- **WHEN** a scheduled start cannot be funded
- **THEN** defer it, notify at most once per budget month and avoid duplicate reservations

## MODIFIED Requirements

### Requirement: A manual Inspection on an unchanged commit is refused

Except for an owner’s confirmed Full re-read, a manual start SHALL be refused if the default branch's commit equals the last succeeded Inspection's commit SHA and
the module paths are the ones that Inspection read, because it would cost the same and find the same. The refusal
SHALL write no row and charge nothing. If that Inspection recorded that its finding pass stopped at its Budget, the
start SHALL NOT be refused as unchanged.

#### Scenario: Nothing was pushed

- **GIVEN** a Topic whose last succeeded Inspection pinned `abc1234`, with the same module paths
- **WHEN** an editor asks for an ordinary manual Inspection while the default branch is at `abc1234`
- **THEN** the start is refused as unchanged, with no row and no charge

#### Scenario: A manual Inspection after a failed one

- **GIVEN** a Topic whose only Inspection at `abc1234` failed
- **WHEN** an editor asks for an ordinary manual Inspection while the default branch is at `abc1234`
- **THEN** the start is not refused as unchanged

#### Scenario: A new commit

- **WHEN** an editor asks for an ordinary manual Inspection and the default branch has a newer commit
- **THEN** the start is not refused as unchanged

#### Scenario: The last pass stopped at a limit

- **GIVEN** a Topic whose last succeeded Inspection pinned `abc1234` and recorded that its pass stopped at its Budget
- **WHEN** an editor asks for an ordinary manual Inspection while the default branch is at `abc1234`, with the same module paths
- **THEN** the start is not refused as unchanged

### Requirement: An inspection Topic is created from a public GitHub repository url and an inspection kind

This requirement and its scenarios apply to the public URL path. A user who passes `inspection:create` SHALL create an inspection Topic from a repository url and an inspection kind
from `inspectionKinds`, which holds `performance`. The create SHALL write the Topic with its `inspection_kind`, its
Inspection Repository, and its first Inspection together, or nothing. A visitor's create SHALL be refused with a 401.

#### Scenario: A user on the Enterprise plan creates a Performance inspection

- **GIVEN** a user on the Enterprise plan who inspects no repository
- **WHEN** they create an inspection Topic from `https://github.com/acme/shop` with the inspection kind `performance`
- **THEN** a Topic with `inspection_kind` `performance` is written
- **AND** its `topic_repositories` row holds GitHub's repository id, the GitHub owner `acme`, the name `shop`, the
  default branch, and the visibility `public`

#### Scenario: An unknown inspection kind is refused

- **WHEN** a create names an inspection kind that `inspectionKinds` does not hold
- **THEN** the create is refused and no Topic is written

#### Scenario: A refused create writes nothing

- **WHEN** a create is refused for any reason
- **THEN** no Topic, no Inspection Repository, and no Inspection is written

#### Scenario: A visitor is refused

- **WHEN** a visitor sends a create for `https://github.com/acme/shop`
- **THEN** the response is 401, and no request is sent to GitHub

### Requirement: Only a public repository that is not archived is inspected

This requirement and its scenarios apply to the public URL path. A create SHALL be refused if the repository reader reports the repository as archived, as not found, or with a
visibility that is not public. The GitHub reader's token reads a private repository as not found, as it reads a deleted
one, so a private repository SHALL be refused as not found. Each refusal SHALL name its reason, and no Topic SHALL be
written.

#### Scenario: A private repository is refused as not found

- **WHEN** GitHub returns not found to the reader's token for a private repository at the url's owner and name
- **THEN** the create is refused as not found, as the url of a deleted repository is

#### Scenario: A reader that reports a private repository

- **WHEN** a repository reader reports the repository's visibility as private
- **THEN** the create is refused as not public

#### Scenario: An archived repository is refused

- **WHEN** the repository reader reports the repository as archived
- **THEN** the create is refused as an archived repository

#### Scenario: A repository GitHub does not find is refused

- **WHEN** GitHub finds no repository at the url's owner and name
- **THEN** the create is refused as not found

### Requirement: An inspection Topic's visibility works like any Topic's

This requirement covers Topics created from public repositories. An inspection Topic SHALL start private, and its owner SHALL set its visibility as for any Topic, unless its inspection
kind fixes it, and `performance` fixes none. The one exception is an `unavailable` pause, which sets the Topic private
and refuses a change, by its own requirement. Its invites, Teams, and Subscriptions SHALL work as any Topic's do. A
public repository SHALL open nothing: a private inspection Topic SHALL get a 404 for everyone who may not view it.

#### Scenario: A private inspection Topic of a public repository

- **GIVEN** a private inspection Topic for the public repository `acme/shop`
- **WHEN** a non-member requests the Topic
- **THEN** the response is 404, identical to a Topic id that matches nothing

#### Scenario: The owner makes it public

- **WHEN** the owner sets a Performance inspection Topic's visibility to public
- **THEN** the Topic's visibility is public, and its own url opens for a visitor

#### Scenario: A new inspection Topic is private

- **WHEN** an inspection Topic is created
- **THEN** its visibility is private

#### Scenario: An unavailable pause is the one exception

- **GIVEN** a public inspection Topic whose Inspection Repository is paused as `unavailable`
- **WHEN** the owner sets its visibility to public
- **THEN** the change is refused while that pause lasts, where any other Topic's owner may change the visibility

### Requirement: The GitHub reader sends a token that is granted no permission

This requirement and its scenarios apply to the public URL path. The GitHub reader SHALL send its requests to the GitHub REST api with `GITHUB_PUBLIC_TOKEN`, a token that is granted no
permission. It SHALL NOT send the release sync's `GITHUB_TOKEN`. The token SHALL read what an anonymous request reads,
so a private repository SHALL return not found to it, as a deleted one does. With no `GITHUB_PUBLIC_TOKEN` set the
reader SHALL fail and SHALL send no request.

#### Scenario: No token is set

- **GIVEN** no `GITHUB_PUBLIC_TOKEN`
- **WHEN** a create or an Inspection asks the GitHub reader for a repository
- **THEN** the read fails, and no unauthenticated request is sent

#### Scenario: The token cannot read a private repository

- **WHEN** the GitHub reader reads a private repository with `GITHUB_PUBLIC_TOKEN`
- **THEN** the read returns not found, as an anonymous read would

#### Scenario: The release sync's token is not sent

- **GIVEN** an instance with `GITHUB_TOKEN` set and no `GITHUB_PUBLIC_TOKEN`
- **WHEN** an Inspection asks the GitHub reader for a repository
- **THEN** the read fails, and `GITHUB_TOKEN` is sent in no request

### Requirement: A Performance inspection is scheduled on a chosen weekday of a UTC month

A Topic with a monthly plan cadence for its inspection kind SHALL be scheduled at its
`scheduledTime` in UTC on the first, second, third, or last `scheduledDayOfWeek` of a UTC month, as its Topic
Repository's `scheduledWeekOfMonth` names, the first such moment after its last Inspection started, in a month with no
scheduled Inspection yet. A new one SHALL default to the first Monday at 09:00. Its `frequency` SHALL NOT be read.

#### Scenario: The second and last weekdays of a month

- **GIVEN** a Topic scheduled on the second Monday at 09:00 UTC, and another on the last Monday
- **WHEN** December 2026 is read, whose Mondays are the 7th, 14th, 21st, and 28th
- **THEN** the first is scheduled on Monday December 14 at 09:00 UTC and the second on Monday December 28

#### Scenario: A manual Inspection leaves the next scheduled one in place

- **GIVEN** a Topic scheduled on the first Monday at 09:00 UTC whose scheduled Inspection started on Monday December 7,
  2026
- **WHEN** an editor starts a manual Inspection on December 20
- **THEN** the Topic is next scheduled on Monday January 4, 2027 at 09:00 UTC

#### Scenario: A Topic created after its month's first scheduled weekday

- **WHEN** an inspection Topic scheduled on the first Monday at 09:00 UTC is created on December 10, 2026
- **THEN** its first Inspection starts at creation, and it is first scheduled on Monday January 4, 2027 at 09:00 UTC

#### Scenario: A later time picked after the month's scheduled Inspection

- **GIVEN** a Topic whose scheduled Inspection started on Monday December 7, 2026 at 09:00 UTC and succeeded
- **WHEN** its editor moves its scheduled time to 18:00
- **THEN** it is not scheduled again in December, and it is next scheduled on Monday January 4, 2027 at 18:00 UTC

#### Scenario: An inspection Topic takes no daily Topic

- **GIVEN** an inspection Topic, whose `frequency` column holds the default
- **WHEN** the owner's daily Topics are counted against their daily topic limit
- **THEN** the inspection Topic is not counted, and it is never shown as paused for that limit

### Requirement: A Topic of a monthly inspection kind has one scheduled Inspection in a UTC month

A Topic with a monthly plan cadence SHALL never be
scheduled for a second scheduled Inspection in one UTC month. The rule SHALL count a scheduled Inspection of that month
that succeeded or is under way. It SHALL NOT count a failed one, and it SHALL NOT count a `creation` or a manual
Inspection. Weekly cadence follows its UTC weekday independently.

#### Scenario: Never twice in a UTC month

- **GIVEN** a Performance inspection Topic whose scheduled Inspection started on Monday March 1, 2027 and succeeded
- **WHEN** the sweep reaches the Topic later in March
- **THEN** the Topic is not scheduled again in March, and it is scheduled on Monday April 5, 2027

#### Scenario: A failed scheduled Inspection does not count

- **GIVEN** a Topic whose scheduled Inspection started on March 1 and failed
- **WHEN** the sweep reaches the Topic on March 2
- **THEN** the month rule does not hold the Topic back, and its one retry starts in March

#### Scenario: A manual Inspection does not count

- **GIVEN** a Topic scheduled on the first Monday at 09:00 UTC whose last scheduled Inspection started on February 1,
  2027 and whose manual Inspection started on Monday March 1, 2027 at 08:00 UTC
- **WHEN** the sweep reaches the Topic at 09:00 that day
- **THEN** the month rule does not hold it back, because no scheduled Inspection has started in March

#### Scenario: A kind with a shorter frequency

- **WHEN** the plan gives an inspection kind weekly cadence
- **THEN** the month rule does not hold its Topics back, and each is scheduled on its chosen UTC weekday

### Requirement: A private repository and a deleted one are both unavailable

This requirement and its scenarios apply to the public URL path. A private repository and a deleted one both return not found to the reader's token. So the one pause reason
`unavailable` SHALL cover both, and no pause reason SHALL be `private` or `deleted`. Customer copy for `unavailable`
SHALL say that the repository "is private or was deleted".

#### Scenario: The repository is made private

- **WHEN** an Inspection's pin gets not found for a repository that its owner made private
- **THEN** the Inspection Repository is paused with the reason `unavailable`

#### Scenario: The repository is deleted

- **WHEN** a pin finds no repository for the stored GitHub repository id
- **THEN** the Inspection Repository is paused with the reason `unavailable`

#### Scenario: The copy names both

- **WHEN** the Topic's page or the pause notice says why an Inspection Repository is paused as `unavailable`
- **THEN** it says that the repository "is private or was deleted"

### Requirement: The new inspection dialog creates an inspection Topic on web and mobile

For a user who passes `inspection:create`, the New Topic dialog's "Inspection" choice SHALL open the shared
`NewInspectionDialog`, a dialog on the web and a sheet in the app, titled "Health Code Inspection". It SHALL show the
public URL and Cost estimate alongside Connect GitHub and an authorized picker, then after a preview the Title filled with the default name, Tags, the schedule, the
visibility (locked for private origins), the workspaces table with the estimate and the picked size, Cancel, and Start inspection. A refusal SHALL
show in place.

#### Scenario: A small repository

- **WHEN** a user on the Enterprise plan previews the url of a repository at or under the limit
- **THEN** the dialog shows the schedule, the visibility, and the workspaces table with every workspace off and the
  estimate under it, with Cancel and Start inspection in place of Cost estimate
- **AND** Start inspection with no pick takes the user to the new inspection Topic's page

#### Scenario: The title starts as the default name

- **WHEN** a user previews `doubleoevan/chatwar`
- **THEN** the Title field reads "Chatwar Performance", and a title the user types replaces it at the create

#### Scenario: A user picks a workspace of a repository under the limit

- **WHEN** the user switches on one workspace of a repository at or under the limit
- **THEN** the dialog previews again with that module path, shows its estimate, and creates with that module path

#### Scenario: A repository over the limit

- **WHEN** the user previews the url of a repository over the limit
- **THEN** the dialog shows the refusal, the workspaces table with each workspace's size and the running total, and
  Cost estimate alone
- **AND** it shows Cancel and Start inspection once the picked workspaces preview at or under the limit

#### Scenario: The workspaces table

- **WHEN** the dialog shows a repository's workspaces
- **THEN** a table titled "Workspaces" has a Workspace column and a Size column, with a switch on each row, and no
  button opens it

#### Scenario: The schedule and the visibility

- **WHEN** a preview returns
- **THEN** the Frequency reads "Monthly" with "Daily (soon)" and "Weekly (soon)" that can't be picked, then the week
  "First" of First, Second, Third, and Last, the day "Monday", and the time 9:00 AM, with no "UTC" beside it, and the
  visibility private
- **AND** Start inspection sends the picked time, week, day, and visibility as the new Topic's

#### Scenario: The dialog leaves out the rest

- **WHEN** the dialog shows a preview
- **THEN** it shows no max findings, no repository name under the url field, and no line about when a charge starts

#### Scenario: A refusal stays in the dialog

- **WHEN** the submitted url is refused as archived, not found, a duplicate, over the repository limit, or over 1 GB
- **THEN** the dialog shows that reason and keeps the url field

#### Scenario: The app draws the same dialog

- **WHEN** a user on the Enterprise plan picks "Inspection" in the app
- **THEN** a sheet shows the same title, the same url field, the same two steps, and the same workspaces table,
  schedule, and visibility

## REMOVED Requirements

### Requirement: An Inspection starts only if the owner's remaining monthly budget covers its estimate, never less than 3,000 cents

**Reason**: A single fixed start floor conflates two payers and two read sizes.

**Migration**: Use the funded estimate gate for new starts, retaining existing rules until approved values are active.

### Requirement: A Performance inspection that starts reserves up to 52,500 cents

**Reason**: Reserving the entire remaining allowance can block unrelated incremental work.

**Migration**: Use the read-specific reservation contract and retain outstanding reservations.
