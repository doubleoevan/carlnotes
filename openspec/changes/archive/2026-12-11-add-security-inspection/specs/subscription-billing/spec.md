# Spec Delta

## MODIFIED Requirements

### Requirement: Enterprise tiers inherit Premium and differ by repositories and frequency

Enterprise, Enterprise Growth and Enterprise Scale SHALL rank 3, 4 and 5 and include every built inspection kind. Count
distinct active paid GitHub IDs across kinds. Free public slots are separate. Use Performance, Security, Tech Stack and
Quality in copy. Security SHALL stay disabled behind its availability flag until its findings evaluation passes.

#### Scenario: Enterprise

- **WHEN** the owner has one active repository
- **THEN** allow multiple kinds for it, with monthly Performance, Quality and Security and weekly Tech Stack

#### Scenario: Growth

- **WHEN** an owner buys Growth
- **THEN** allow three repositories and weekly frequency for all paid kinds

#### Scenario: Scale

- **WHEN** an owner buys Scale
- **THEN** allow ten repositories, weekly Performance, Quality and Tech Stack, and Security on default-branch pushes
  with weekly URL fallback

### Requirement: Enterprise card text follows availability

Enterprise cards SHALL lead with “Health Code Inspections”, the catalog's monthly coffee fund and the repository line.
List Performance, Security, Tech Stack and Code Quality with frequency first, then “Carl learns your codebase over time”
and “Use your own Anthropic, OpenAI, Bedrock or Vertex key”. Append “ (soon)” to Security in cards and Feature windows
until its availability flag turns on.

#### Scenario: Enterprise first lines

- **WHEN** Security is available
- **THEN** show “Carl reads your code.” below the plan name
- **AND** show “Health Code Inspections”, “$250 coffee fund a month”, “1 repo, public or private”,
  “Monthly performance inspections”, “Monthly security inspections”, “Monthly or weekly tech stack inspections” and
  “Monthly code quality inspections” as the first seven checked items in order

#### Scenario: Growth first lines

- **WHEN** Security is available
- **THEN** show “Carl reads more of your code.” below the plan name
- **AND** show “Health Code Inspections”, “$650 coffee fund a month”, “Up to 3 repos, public or private”,
  “Monthly or weekly performance inspections”, “Weekly security inspections”,
  “Monthly or weekly tech stack inspections” and “Monthly or weekly code quality inspections” as the first seven
  checked items in order

#### Scenario: Scale first lines

- **WHEN** Security is available
- **THEN** show “Carl reads all of your code.” below the plan name
- **AND** show “Health Code Inspections”, “$1,600 coffee fund a month”, “Up to 10 repos, public or private”,
  “Monthly or weekly performance inspections”, “On every push to the default branch · security inspections”,
  “Monthly or weekly tech stack inspections” and “Monthly or weekly code quality inspections” as the first seven
  checked items in order

#### Scenario: Kind enabled

- **WHEN** Security's availability flag turns on
- **THEN** remove its suffix on the cards and in Feature windows in the same release, and a rollback that turns the flag
  off marks Security again

### Requirement: Quality availability agrees across plan cards and the Feature windows table

Free, Plus and Premium cards SHALL add “1 free monthly Quality inspection for a public repo”. Feature windows SHALL show
a Quality inspections row with “1 public repo monthly” on those plans and the paid frequency on each Enterprise tier.
Explain that the free public repository allowance applies on every plan. Show Quality without a suffix, including when
new runs are paused.

#### Scenario: Compare plan cards with Feature windows

- **WHEN** Quality ships
- **THEN** show Quality without a suffix in the picker, on cards and in Feature windows. Mark Security as coming soon
  until its availability flag turns on and match the plans documentation
