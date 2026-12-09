# Spec Delta

## MODIFIED Requirements

### Requirement: An inspection Topic is created from a public GitHub repository url and an inspection kind

This requirement and its scenarios apply to the public URL path. A user who passes `inspection:create` SHALL create an inspection Topic from a repository url and an inspection kind
from `inspectionKinds`, which includes `performance` and `quality`. The create SHALL write the Topic with its `inspection_kind`, its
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

### Requirement: inspection:create is asked with no repository known

The new inspection dialog's opening, the preview, and the create SHALL each ask `inspection:create`, which
`authorization` rules, with the requested entitlement and no repository. The repositories a user already inspects SHALL NOT change its result. A
user who fails it SHALL be refused as a plan without inspections, and no request SHALL be sent to GitHub for them.

#### Scenario: A user on the Premium plan is refused

- **GIVEN** a user on the Premium plan, who requests paid Performance and fails `inspection:create`
- **WHEN** they send a preview or a create
- **THEN** it is refused as a plan without inspections, and no request is sent to GitHub

#### Scenario: A user who already inspects a repository still opens the dialog

- **GIVEN** a user on the Enterprise plan who owns an inspection Topic for `acme/shop`
- **WHEN** they open the new inspection dialog
- **THEN** `inspection:create` is asked with no repository and passes, and the dialog shows its url field

### Requirement: Paid inspection creation checks the repository limit after lookup

Exclude Topics that use the free public repository allowance from this paid limit and from active paid repository choices. The repositories a user pays to inspect SHALL be the distinct GitHub repository ids across the paid inspection Topics they own now,
and one repository under several inspection kinds SHALL count once. Once the repository is known, the preview and the
create SHALL refuse a non-admin as over the repository limit if those Topics already name `repositoryLimit` distinct
repositories and none of them is this one. An admin SHALL NOT be refused for the repository limit.

#### Scenario: A second repository is refused

- **GIVEN** a user on the Enterprise plan, whose `repositoryLimit` is 1, who owns an inspection Topic for `acme/shop`
- **WHEN** they submit the url of `acme/billing` in the new inspection dialog
- **THEN** the preview is refused as over the repository limit, and the dialog shows that reason and keeps its url field

#### Scenario: The limit is asked again at the create

- **GIVEN** a user whose preview of `acme/billing` passed while they inspected no repository
- **WHEN** they create an inspection Topic for `acme/shop` in another tab and then send the create for `acme/billing`
- **THEN** the create is refused as over the repository limit, and nothing is written

#### Scenario: A repository the user already inspects is not over the limit

- **GIVEN** a user on the Enterprise plan who owns a Performance inspection Topic for `acme/shop`
- **WHEN** they submit the url of `acme/shop` again
- **THEN** the preview is not refused as over the repository limit
- **AND** it is refused as a duplicate, because they already own a Performance inspection Topic for `acme/shop`

#### Scenario: Two inspection kinds of one repository count once

- **WHEN** an owner's inspection Topics of two inspection kinds name one GitHub repository id
- **THEN** the owner inspects one repository

#### Scenario: A deleted inspection Topic frees its repository

- **GIVEN** a user on the Enterprise plan who deleted their one inspection Topic, which was for `acme/shop`
- **WHEN** they submit the url of `acme/billing`
- **THEN** the preview is not refused as over the repository limit, because the limit counts the Topics they own now

#### Scenario: An admin is not refused for the limit

- **GIVEN** an admin who owns an inspection Topic for `acme/shop`
- **WHEN** the admin creates an inspection Topic for `acme/billing`
- **THEN** the create is not refused as over the repository limit

### Requirement: A paid inspection Topic counts against the Topic limit

A paid inspection Topic SHALL count against its owner's `topicLimit` like any Topic, and a create by an owner at their
topic limit SHALL be refused as any Topic's create is.

#### Scenario: An owner at the topic limit is refused

- **GIVEN** a user on the Enterprise plan who owns as many Topics as their `topicLimit`
- **WHEN** they create an inspection Topic
- **THEN** the create is refused for the topic limit

#### Scenario: An inspection Topic takes one of the owner's Topics

- **WHEN** an owner creates an inspection Topic
- **THEN** the Topics they have left to create go down by one

### Requirement: Leaving Enterprise stops paid inspections and preserves read access

If the owner leaves the Enterprise plan, their paid inspection Topics SHALL stay, and their podcast episodes, Inspection
Findings, and Fix Prompts SHALL stay readable as before. No scheduled Inspection SHALL start for them, and a manual
start SHALL be refused as a plan without inspections. Nothing SHALL be deleted.

#### Scenario: The owner moves to the Premium plan

- **GIVEN** an owner with an inspection Topic whose plan changes from Enterprise to Premium
- **WHEN** 30 days have passed since the Topic's last Inspection started
- **THEN** the sweep starts nothing for it, and the Topic's page still shows its podcast episodes and findings

#### Scenario: A manual start after leaving

- **WHEN** an editor asks for a manual Inspection of a Topic whose owner's plan allows no inspection
- **THEN** the gate rejects `inspection:start`, and the start is refused as a plan without inspections

#### Scenario: The owner comes back

- **WHEN** the owner's plan allows inspections again
- **THEN** the Topic is scheduled again by the 30 day rule

### Requirement: A file is inspectable by its module, its size, and its extension

Quality also admits its scoped rulebook and other text source languages under the same byte limit. A file SHALL be inspectable only if it belongs to a picked repository module or the Inspection Repository has no module
paths, it is at most 200,000 bytes, and its extension is on a fixed list of source, config, and schema extensions or
it is a `README` at the root or at a repository module's root.

#### Scenario: A large source file is left out

- **WHEN** a source file is 250,000 bytes
- **THEN** it is not inspectable

#### Scenario: An image is left out

- **WHEN** a file's extension is not on the list and it is not a `README`
- **THEN** it is not inspectable

#### Scenario: A README at a module's root is kept

- **WHEN** a picked repository module has a `README` at its root
- **THEN** the `README` is inspectable

#### Scenario: A file outside the picked modules is left out

- **GIVEN** an Inspection Repository whose module paths hold `packages/api`
- **WHEN** a source file is at `packages/web/src/cart.ts`
- **THEN** it is not inspectable

### Requirement: Quality reads selected tests for duplicated fixtures and setup

For Quality only, admit selected tests for fixture and setup duplication. The following exclusions apply to other kinds. A file SHALL NOT be inspectable if it is under a `test`, `tests`, or `__tests__` folder or its name holds `.test.` or
`.spec.`, because a slow test is not an Inspection Finding.

#### Scenario: A test beside its source

- **WHEN** a file is named `cart.test.ts`
- **THEN** it is not inspectable

#### Scenario: A tests folder

- **WHEN** a source file is under a `tests` folder
- **THEN** it is not inspectable

### Requirement: A snapshot's key holds the module paths and the version of the inspectable rules

The key SHALL also distinguish the kind’s file policy. The last segment of a snapshot's key SHALL be a hash of the module paths and of the one version constant of the
inspectable rules. A change to an inspectable rule SHALL raise that constant, so a later Inspection at an unchanged
commit writes a new snapshot and reuses none that holds the old rules' files.

#### Scenario: Two picks of one commit

- **WHEN** two Topics inspect one repository at `abc1234`, one with the module path `packages/api` and one with none
- **THEN** each reads a snapshot of its own, at a key with its own last segment

#### Scenario: An inspectable rule changes

- **GIVEN** a stored snapshot of `abc1234` written under the inspectable rules' version 1
- **WHEN** an Inspection pins `abc1234` under version 2 with the same module paths
- **THEN** it writes a new snapshot and does not read the old one

### Requirement: Paid manual and creation starts check the budget, cutoff and start gate in order

A paid manual or `creation` start SHALL be checked for a spent budget first, then the `manualInspections` cutoff, which
`monthly-budget-cutoffs` rules, then the start gate. The first check that fails SHALL name the refusal, and each refusal
SHALL be a 402, as a paused manual Scan's is. A scheduled start SHALL ask the start gate alone.

#### Scenario: A start past the cutoff is refused as paused, not as short

- **GIVEN** an owner on the Enterprise plan with 1500 cents of a 25000 cent monthly budget left, which is past the
  `manualInspections` cutoff
- **WHEN** an editor asks for a manual Inspection of a Topic whose inspection estimate is 2400 cents
- **THEN** the response is 402, the start is refused as paused, and no amount short is returned

#### Scenario: A spent budget is refused first

- **GIVEN** an owner whose monthly budget is spent
- **WHEN** an editor asks for a manual Inspection
- **THEN** the response is 402, and the start is refused as a spent budget

#### Scenario: A scheduled start asks no cutoff

- **GIVEN** an owner past the `manualInspections` cutoff with 3200 cents left, and a scheduled inspection Topic whose
  commit has moved and whose inspection estimate is 1500 cents
- **WHEN** the sweep reaches it
- **THEN** the cutoff is not asked, the start gate passes, and the scheduled Inspection starts

### Requirement: A paid Inspection bills the Topic's owner, whoever started it

Every paid Inspection SHALL bill the Topic's owner, whoever started it: a `creation`, a scheduled, and a manual one alike. A
manual Scan bills whoever started it, and a manual Inspection SHALL NOT, because `inspection:start` needs the owner's
plan and a member on the free plan has a 200 cent budget. The spent budget check, the cutoff, the start gate, and the
reservation SHALL all read the owner's budget.

#### Scenario: A member of the owning Team starts a manual Inspection

- **GIVEN** an inspection Topic in a Team, and an active member of that Team on the free plan who passes
  `inspection:start`
- **WHEN** the member starts a manual Inspection
- **THEN** the start gate reads the owner's remaining budget, the reservation is the owner's, and the Inspection's cost
  counts in the owner's month
- **AND** the member's remaining budget does not change

#### Scenario: A manual Scan still bills whoever started it

- **WHEN** a member starts a manual Scan of another Topic of that Team
- **THEN** the Scan bills the member, as before

### Requirement: The new inspection dialog shows the inspection estimate, and nothing is charged until the user confirms

For free public Quality show the owner cost as Free and the monthly schedule, retaining the same confirmation requirement. The dollar labels apply to paid work. Before the create, the dialog SHALL show the inspection estimate of what is picked that the preview returned, as "About
$24.30", or "Minimum $5.00" at the minimum estimate, under the workspaces table with the picked size at the right, in
both apps. Nothing
SHALL be charged or reserved, and no Inspection SHALL start, until the user confirms the create in the dialog that shows
that estimate. Opening, previewing, picking, and closing the dialog SHALL charge, reserve, and start nothing.

#### Scenario: The estimate shows before the create

- **GIVEN** a preview that returned an inspection estimate of 2430 cents
- **WHEN** the dialog shows its create control
- **THEN** it reads "About $24.30" before the user creates the inspection Topic

#### Scenario: CarlNotes's estimate

- **GIVEN** a preview of a repository of 14,800,000 measured bytes with no module picked
- **WHEN** the dialog shows its create control
- **THEN** it reads "About $181.60"

#### Scenario: Closing the dialog charges nothing

- **GIVEN** a dialog that shows an estimate of 2430 cents
- **WHEN** the user closes it without confirming
- **THEN** nothing is written, reserved, or charged, and no Inspection starts

#### Scenario: A pick that changes the estimate is shown before the create

- **GIVEN** a dialog that showed "About $181.60" for the whole repository of 14,800,000 measured bytes
- **WHEN** the user picks `apps/api` alone, 3,000,000 bytes
- **THEN** the dialog shows "About $40.00" before the create control confirms anything
- **AND** "About" reads muted, and the price flashes once as it changes in both apps, as the visitors count does

#### Scenario: An estimate at the minimum reads Minimum

- **GIVEN** a dialog whose pick of 50,000 bytes has the minimum estimate of 500 cents
- **WHEN** the dialog shows its create control
- **THEN** it reads "Minimum $5.00", with "Minimum" muted
- **AND** a pick whose estimate rises above 500 cents reads "About" and its price again

### Requirement: The dialog offers enabled inspection kinds

The dialog SHALL offer eligible enabled kinds, including Quality. Preview and create SHALL carry the same selected kind and entitlement. Changing either invalidates the estimate. When Quality is disabled, the dialog offers Performance to eligible accounts.

#### Scenario: One inspection kind

- **GIVEN** Quality is disabled and the account can start a paid Performance inspection
- **WHEN** a user creates an inspection Topic from the dialog
- **THEN** the dropdown offers "Performance" and shows "Quality" disabled without a suffix. The preview and creation name the inspection kind
  `performance`

#### Scenario: The kinds to come can't be picked

- **WHEN** the user opens the kind dropdown
- **THEN** Security and Tech Stack stay disabled until each ships

#### Scenario: Free public choice

- **WHEN** a signed-in user selects free Quality
- **THEN** both requests carry quality and use the public URL path

### Requirement: The Inspection choice follows account eligibility

Both apps SHALL offer Inspection to signed-in users eligible for public Quality. Restrict paid and installed choices to authorized accounts. Keep checkout out of iOS and Android.

#### Scenario: A user on the Premium plan on the web

- **WHEN** a Premium user selects Inspection
- **THEN** the public Quality dialog opens without checkout

#### Scenario: A user on the Premium plan in the app

- **WHEN** a Premium user opens New Topic
- **THEN** Inspection opens the same eligible choices without a purchase path

### Requirement: Plan and kind determine frequency

Free public Quality and future free Tech Stack always use monthly frequency. For paid work, Quality follows Performance. The system SHALL resolve frequency from the plan and kind for previews, scheduled checks, estimates and push eligibility. Web, mobile, API and MCP SHALL use `frequency` for the inspection schedule in previews and repository details. Unbuilt kinds SHALL never start. A push kind on a public URL without an installation SHALL use weekly scheduling.

#### Scenario: Weekly slot

- **WHEN** a Growth Performance Topic is due at its chosen UTC weekday and time
- **THEN** start at most once in that UTC week apart from the existing failed-start retry

#### Scenario: No installation

- **WHEN** a push-enabled kind has only a public URL
- **THEN** show and use weekly until an active installation exists

#### Scenario: Push classification

- **WHEN** a verified push starts work
- **THEN** record scheduled trigger with push origin, using scheduled speech and mutual exclusion

## ADDED Requirements

### Requirement: The free public repository allowance follows the monthly schedule

Each signed-in owner SHALL have one free monthly Quality inspection for a public GitHub repo. The Topic defaults to private and follows ordinary visibility rules. The platform funds the inspection under daily limits. It uses no ordinary Topic slot and remains monthly after a plan downgrade. A paused Topic keeps its allowance. Require a public GitHub URL and pause on loss of public access.

#### Scenario: The first inspection

- **WHEN** the owner chooses a free inspection on any plan, including Growth and Scale
- **THEN** start with a full read and use monthly UTC scheduling thereafter

#### Scenario: A changed default branch

- **WHEN** the monthly check sees a new commit
- **THEN** use an incremental read against the last success subject to the existing full-read safety rules

#### Scenario: An unchanged default branch

- **WHEN** the monthly check sees the last successful commit
- **THEN** skip work, reservation, model calls and publication

#### Scenario: Tech Stack ships later

- **WHEN** free public Tech Stack becomes available
- **THEN** give it its own identical monthly schedule without consuming the Quality allowance

#### Scenario: No duplicate conversion

- **WHEN** an owner wants paid Quality on the same repository
- **THEN** offer explicit conversion after paid checks, showing the paid frequency and preserving Topic history, weekday, time and visibility while releasing the free allowance

### Requirement: Quality scopes every snapshot and read

Quality SHALL admit selected source text across languages, including unfamiliar text source extensions, and applicable ancestor rules. Use identical selection for measurement, archive, cache and incremental planning. Keep existing size, binary, generated, vendor, link and archive exclusions. Record missing evidence. Keep documentation outside the score denominator.

#### Scenario: Rules change

- **WHEN** a governing file changes while the code stays unchanged
- **THEN** invalidate dependent guidance and reassess all affected modules, escalating if incremental evidence is insufficient

#### Scenario: Distinct snapshots

- **WHEN** Performance and Quality inspect the same selection and commit
- **THEN** each uses its own file policy and cached snapshot

## RENAMED Requirements

- FROM: `### Requirement: An inspection Topic counts against the topic limit`
- TO: `### Requirement: A paid inspection Topic counts against the Topic limit`

- FROM: `### Requirement: A user who leaves the Enterprise plan keeps reading and starts nothing`
- TO: `### Requirement: Leaving Enterprise stops paid inspections and preserves read access`

- FROM: `### Requirement: An Inspection bills the Topic's owner, whoever started it`
- TO: `### Requirement: A paid Inspection bills the Topic's owner, whoever started it`

- FROM: `### Requirement: The new inspection dialog sends the Performance kind, and its kind dropdown offers no other`
- TO: `### Requirement: The dialog offers enabled inspection kinds`

- FROM: `### Requirement: The Inspection choice leads a user without inspections to the plans page`
- TO: `### Requirement: The Inspection choice follows account eligibility`

- FROM: `### Requirement: The repository limit is a refusal of its own once the repository is known`
- TO: `### Requirement: Paid inspection creation checks the repository limit after lookup`

- FROM: `### Requirement: Test files are not inspectable`
- TO: `### Requirement: Quality reads selected tests for duplicated fixtures and setup`

- FROM: `### Requirement: A manual or creation start is checked for a spent budget, then the cutoff, then the start gate`
- TO: `### Requirement: Paid manual and creation starts check the budget, cutoff and start gate in order`

- FROM: `### Requirement: Plan and kind determine cadence`
- TO: `### Requirement: Plan and kind determine frequency`
