# Spec Delta

## ADDED Requirements

### Requirement: Estimate and fund only due Skill work
The single Inspection estimate SHALL include the additional review cost for applicable entries and the files using each dependency, net of valid reuse. Preserve ordinary work, protected finishing funds, the existing overage rule, Stop and the runaway guard. An estimate alone SHALL neither limit progress nor authorize additional spend.

#### Scenario: A warm estimate
- **WHEN** a workspace has three matching files and two entries and one pair has already been reviewed
- **THEN** price five due pairs at the appropriate rates, accounting for batching and reuse
- **AND** show one price or range with the same actions and no extra notice

#### Scenario: A limit interrupts work
- **WHEN** a new call cannot fit the remaining funded pass Budget, Stop is pressed, access is revoked or the runaway guard trips
- **THEN** start no further review, settle prior attempts once, preserve verified issues, report unfinished coverage and protect the prior complete baseline

#### Scenario: No applicable Skill
- **WHEN** the repository has no skilled package, or none of its entries applies
- **THEN** preserve the original prompts, tool schemas, call sequence, estimates, holds and customer charges across both paths and read modes
- **AND** add no empty section or new model call

#### Scenario: Advice changes after preview
- **WHEN** the catalog or completed work changes before confirmation
- **THEN** verify the plan against the authorized selection, never silently enlarge a confirmed reservation and record any work that cannot be completed

### Requirement: Show the observed spread
New and start dialogs SHALL show an estimate rounded to whole dollars on web and mobile for each option. Use a measured range when at least five dollars wide. Use comparable Topic error ratios after three finished runs, else the measured spread by kind where available. Keep one underlying amount for reservations, confirmed estimates, guards and calendar totals.

#### Scenario: Performance measurement
- **WHEN** variable work including reviews corresponds to the $361.11 sample
- **THEN** show “Estimate: between $266 and $467” alone and scale both bounds on incremental work

#### Scenario: Little variation or insufficient data
- **WHEN** a $12 estimate has a narrower spread or no measured spread
- **THEN** show “Estimate: $12”

## MODIFIED Requirements

### Requirement: Every start explains the read

The system SHALL show and persist mode, reason, base and target commits, measured share and applicable cost before charging. The Inspect dialog SHALL show Incremental inspection and Full inspection with one estimate or measured range per available option. Only an owner may confirm a full inspection.

#### Scenario: First inspection

- **WHEN** there is no successful baseline
- **THEN** choose full and record first inspection internally. The Inspection log shows “Full read” without a redundant first-inspection sentence

#### Scenario: Ordinary week

- **WHEN** the SHA changes and no full trigger applies
- **THEN** start incrementally from the last complete SHA and identify both commits on the info card

#### Scenario: Explicit request

- **WHEN** an owner chooses Full re-read on any commit, including an unchanged commit
- **THEN** show the full estimate and reserve nothing before confirmation

#### Scenario: Unchanged work

- **WHEN** the SHA and selection match the previous complete read
- **THEN** refresh external evidence for a due weekly Tech Stack inspection and permit a confirmed owner Full re-read

#### Scenario: Stale estimate

- **WHEN** the pin, selection, mode, payer or amount changes after preview
- **THEN** request fresh confirmation before manual spend

### Requirement: Estimate the relevant read

All kinds SHALL use the same relevant file selection for estimates, limits, snapshots, maps and reads, count exclusions separately, and present one estimated price or measured range. Worker contention shall queue work.

#### Scenario: A broad subject needs more time

- **WHEN** the estimate is exhausted and eligible files remain
- **THEN** continue within the measured runaway guard, share unused funds and preserve verification funds

#### Scenario: Estimate calculation fails

- **WHEN** a live estimate fails
- **THEN** use the default and show one Run button with an overage line where needed
