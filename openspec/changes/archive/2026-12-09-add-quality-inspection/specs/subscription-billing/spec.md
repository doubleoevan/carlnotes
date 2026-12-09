# Spec Delta

## MODIFIED Requirements

### Requirement: Monthly spend is the sum of scan, chat, podcast episode, and Inspection spend

The account meter and all manual scan, chat, voice, Podcast Episode and Inspection gates and cutoffs SHALL use recorded platform spend for the UTC month. Sum Scans, chat turns including voice, Podcast Episodes and Inspections. Exclude customer-paid model charges and the entire free Quality read and media. Count an inspection’s podcast and video once under Podcast Episodes. Retain inspection costs after Topic deletion.

#### Scenario: Chat spend counts toward the monthly budget

- **WHEN** a user has recorded chat turn cost this month
- **THEN** that cost is included in the monthly spend figure that the manual-scan gate reads

#### Scenario: A budget spent on Scans stops chat

- **WHEN** a user's Scan cost alone reaches their monthly budget
- **THEN** further chat turns are rejected

#### Scenario: Podcast Episode spend counts toward the monthly budget

- **WHEN** a user has recorded Podcast Episode cost this month
- **THEN** that cost is included in the monthly spend figure that the chat gate and the account meter read

#### Scenario: Voice spend counts as chat spend
- **WHEN** a user's recording is transcribed and the reply is spoken
- **THEN** the monthly spend sum rises by both, read by every gate alike

#### Scenario: Inspection spend counts toward the monthly budget

- **WHEN** an Inspection that bills a user has recorded cost this month
- **THEN** that cost is included in the monthly spend figure that every gate and the account meter read for that user

#### Scenario: An Inspection's podcast episode counts as Podcast Episode spend

- **GIVEN** an Inspection that cost 2100 cents, whose podcast episode and topic video cost 240 cents
- **WHEN** the owner's monthly spend is read
- **THEN** it rises by 2340 cents, with 2100 as Inspection cost and 240 as Podcast Episode cost

#### Scenario: A deleted inspection Topic's cost stays in the month

- **GIVEN** an owner whose Inspection cost 2100 cents this month
- **WHEN** the owner deletes the inspection Topic
- **THEN** the owner's monthly spend still includes the 2100 cents

#### Scenario: A budget spent on Inspections stops chat

- **WHEN** a user's Inspection cost reaches their monthly budget
- **THEN** further chat turns are rejected

### Requirement: Enterprise tiers inherit Premium and differ by repositories and frequency

Enterprise, Enterprise Growth and Enterprise Scale SHALL rank 3, 4 and 5 and include every built inspection kind. Count distinct active paid GitHub IDs across kinds. Free public slots are separate. Use Performance, Security, Tech Stack and Quality in copy. The future Security and upgrades kinds SHALL remain disabled until built.

#### Scenario: Enterprise

- **WHEN** the owner has one active repository
- **THEN** allow multiple kinds for it, with monthly Performance, Quality and Security and weekly Tech Stack

#### Scenario: Growth

- **WHEN** an owner buys Growth
- **THEN** allow three repositories and weekly frequency for all paid kinds

#### Scenario: Scale

- **WHEN** an owner buys Scale
- **THEN** allow ten repositories, weekly Performance, Quality and Tech Stack, and Security on default-branch pushes with weekly URL fallback

### Requirement: Verified private inspection returns open the repository picker

Every public inspection page SHALL offer “Inspect your private repo” on web. Web signup and Enterprise checkout SHALL preserve signed intent to open the authorized picker. Respect purchase restrictions on iOS and Android.

#### Scenario: Visitor conversion

- **WHEN** a visitor signs up and payment is verified
- **THEN** show the picker first with Connect GitHub inline and require confirmation before inspecting

#### Scenario: Existing customer

- **WHEN** an eligible member opens the private repository picker
- **THEN** open the picker without repeat checkout

#### Scenario: Unverified return

- **WHEN** checkout is canceled or the signed return belongs to another account
- **THEN** grant no entitlement or repository access

#### Scenario: A free inspection owner

- **WHEN** the owner selects the offer on web
- **THEN** preserve the signed intent through Enterprise checkout, then show authorized GitHub App selection without starting work

#### Scenario: Purchase restrictions on iOS and Android

- **WHEN** the owner opens the topic on mobile
- **THEN** show no checkout or portal link

### Requirement: Enterprise card text follows availability

Each Enterprise card SHALL lead its checklist with “Health Code Inspections” and put frequency first for every kind. Append “Monthly quality inspections” on Enterprise or “Weekly quality inspections” on Growth and Scale after Tech Stack. The next two lines SHALL be “Carl learns your codebase over time” and “Use your own Anthropic, OpenAI, Bedrock or Vertex key”. The last checked line SHALL show the monthly coffee fund from the catalog at either billing interval. Generate the suffix “ (soon)” for each unbuilt kind in both cards and Feature windows.

#### Scenario: Enterprise first lines

- **WHEN** Performance and Quality ship together
- **THEN** show “Carl reads your code.” below the plan name
- **AND** show “Health Code Inspections”, “1 repo, public or private”, “Monthly performance inspections”, “Monthly security inspections (soon)” and “Weekly tech stack inspections (soon)” as the first five checked items in order

#### Scenario: Growth first lines

- **WHEN** Performance and Quality ship together
- **THEN** show “Carl reads more of your code.” below the plan name
- **AND** show “Health Code Inspections”, “Up to 3 repos, public or private”, “Weekly performance inspections”, “Weekly security inspections (soon)” and “Weekly tech stack inspections (soon)” as the first five checked items in order

#### Scenario: Scale first lines

- **WHEN** Performance and Quality ship together
- **THEN** show “Carl reads all of your code.” below the plan name
- **AND** show “Health Code Inspections”, “Up to 10 repos, public or private”, “Weekly performance inspections”, “On every push to main · security inspections (soon)” and “Weekly tech stack inspections (soon)” as the first five checked items in order

#### Scenario: Kind enabled

- **WHEN** a future kind becomes executable
- **THEN** remove its suffix in both places automatically and keep other unbuilt kinds marked

## ADDED Requirements

### Requirement: Quality availability agrees across plan cards and the Feature windows table

Free, Plus and Premium cards SHALL add “1 free monthly Quality inspection for a public repo”. Feature windows SHALL show a Quality inspections row with “1 public repo monthly” on those plans and the paid frequency on each Enterprise tier. Explain that the free public repository allowance applies on every plan. Show Quality without a suffix, including when new runs are paused.

#### Scenario: Compare plan cards with Feature windows

- **WHEN** Quality ships
- **THEN** show Quality without a suffix in the picker, on cards and in Feature windows. Mark Security and Tech Stack as coming soon and match the plans documentation

## RENAMED Requirements

- FROM: `### Requirement: Enterprise tiers inherit Premium and differ by repositories and cadence`
- TO: `### Requirement: Enterprise tiers inherit Premium and differ by repositories and frequency`
