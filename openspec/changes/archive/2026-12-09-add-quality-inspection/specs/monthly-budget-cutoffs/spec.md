# Spec Delta

## MODIFIED Requirements

### Requirement: The owner’s share of paid inspection cost counts toward monthly cutoffs

The free public repository allowance uses daily funding for reads and media. Exclude it from personal monthly spend, admission and scheduled reserves. For paid inspections, count only the platform-funded portion against this budget. Every cutoff check SHALL read the monthly spend sum that `subscription-billing` rules, which holds each Inspection's
cost in the month of the user it bills. That user is the Topic's owner, as `repository-inspections` rules. So an
Inspection's cost SHALL move its Topic owner's cutoffs, and never those of the member who started it.

#### Scenario: An Inspection's cost passes the spoken questions cutoff

- **GIVEN** a user on the Enterprise plan whose spend this month is $110 of a $250 budget
- **WHEN** their Inspection ends at a cost of $21
- **THEN** their spend is $131, and the spoken questions cutoff at $125 is passed

#### Scenario: A member's Inspection counts in the owner's month

- **GIVEN** an inspection Topic whose owning Team has a member who starts a manual Inspection that costs $21
- **WHEN** the cutoffs are read
- **THEN** the owner's monthly spend is $21 higher, and the member's is unchanged

#### Scenario: A deleted Topic's Inspection still counts

- **GIVEN** an owner whose Inspection cost $21 on December 2, and who deletes that inspection Topic on December 5
- **WHEN** the owner's cutoffs are read on December 6
- **THEN** the owner's monthly spend still includes the $21

### Requirement: Paid starts check the monthly budget before the manual cutoff and start gate

A paid manual or `creation` start SHALL be checked for a spent budget first, then the manual Inspections cutoff, then the
start gate that `repository-inspections` rules. At or past the whole budget it SHALL be refused as a spent budget and
not as paused. Each check SHALL read the monthly spend of the Topic's owner.

#### Scenario: A manual Inspection at a spent budget is not called paused

- **GIVEN** a user on the Enterprise plan whose spend this month is $250 of a $250 budget
- **WHEN** they start a manual Inspection
- **THEN** it is refused as a spent budget and not as paused, and no `inspections` row is written

#### Scenario: A start under the cutoff meets the start gate

- **GIVEN** a user on the Enterprise plan with 5350 cents left of a 25000 cent budget, whose Topic's scheduled
  Inspection of the month has succeeded, whose Topic's inspection estimate is 5400 cents, and whose default branch
  has moved since
- **WHEN** they start a manual Inspection
- **THEN** the spent budget check and the 80 percent cutoff both pass, and the start gate refuses the Inspection with
  a 402 as 50 cents short

### Requirement: Scheduled paid Inspections reserve their cost from manual Inspections

Every cutoff read SHALL return the lower of the plan’s manual Inspection share and one minus remaining scheduled cost divided by the monthly budget, with a floor of zero. For each unpaused paid Inspection Repository, multiply the Topic’s platform-funded estimate by its remaining scheduled Inspections before the UTC month ends. Sum those amounts and exclude customer-funded charges.

#### Scenario: One repository on a $250 budget pauses manual Inspections at 79 percent

- **GIVEN** a user on the Enterprise plan with a 25000 cent budget and one inspection Topic at the 5250 cent
  estimate, which will be scheduled on Monday December 7, 2026
- **WHEN** their cutoffs are read on December 3
- **THEN** the scheduled Inspection cents left are 5250, and the manual Inspections cutoff sits at 79 percent of the
  budget

#### Scenario: Once the scheduled Inspection is under way, the fixed share applies

- **GIVEN** that Topic's scheduled Inspection started on December 10 and is under way, with its `inspection`
  reservation open
- **WHEN** the user's cutoffs are read
- **THEN** the manual Inspections cutoff sits at 80 percent

#### Scenario: A manual Inspection pauses before the scheduled Inspection is skipped

- **GIVEN** a user on the Enterprise plan whose spend on December 3 is $197.50 of a $250 budget, with one inspection
  Topic at the 5250 cent estimate, which will be scheduled on December 10
- **WHEN** they start a manual Inspection
- **THEN** it is refused as paused, and the $52.50 left pays for the scheduled Inspection on December 10

#### Scenario: A paused Inspection Repository reserves nothing

- **GIVEN** a user on the Enterprise plan whose one Inspection Repository is paused with the reason `archived`
- **WHEN** their cutoffs are read
- **THEN** the scheduled Inspection cents left are zero, and the manual Inspections cutoff sits at 80 percent

#### Scenario: The spend meter reads the lowered share

- **GIVEN** a user on the Enterprise plan whose manual Inspections cutoff the reserve has lowered to 79 percent
- **WHEN** the spend meter reads the user's cutoffs
- **THEN** the cutoff is returned at 79 percent

#### Scenario: A share never goes below zero

- **GIVEN** a user on the Enterprise plan with a $20 budget override and one inspection Topic at the 2400 cent
  estimate that is in the reserve
- **WHEN** their cutoffs are read
- **THEN** the manual Inspections cutoff sits at 0 percent, and it is not negative

### Requirement: A paid monthly inspection Topic reserves one scheduled Inspection per UTC month

For a paid inspection Topic whose plan and inspection kind specify monthly frequency, the reserve's count for a Topic
SHALL be 1 if no scheduled Inspection of it that started this UTC month has succeeded or is under way and it will be
scheduled before the month ends, and 0 otherwise. So a Topic SHALL leave the reserve once its scheduled Inspection of
the month is under way or succeeded, and a failed one SHALL put it back. A Topic whose commit has not moved SHALL
stay in the reserve.

#### Scenario: A Topic whose commit has not moved stays in the reserve

- **GIVEN** a scheduled inspection Topic at the 2400 cent estimate, whose default branch is still at its last
  succeeded Inspection's commit SHA, so the sweep has started nothing for it this month
- **WHEN** its owner's cutoffs are read
- **THEN** the scheduled Inspection cents left are 2400, because the commit may move before the month ends

#### Scenario: A Topic reserves for one scheduled Inspection a month

- **GIVEN** a `performance` inspection Topic scheduled on the first Monday whose scheduled Inspection started on Monday
  December 7, 2026 and succeeded
- **WHEN** its owner's cutoffs are read on December 15
- **THEN** the scheduled Inspection cents left are zero, because a Topic of a monthly inspection kind is never
  scheduled a second time in one UTC month

#### Scenario: A scheduled Inspection under way is out of the reserve

- **GIVEN** an inspection Topic at the 2400 cent estimate whose scheduled Inspection started an hour ago and is under
  way
- **WHEN** its owner's cutoffs are read
- **THEN** the scheduled Inspection cents left are zero, and the Inspection's `inspection` reservation holds what it
  may still spend

#### Scenario: A failed scheduled Inspection puts its Topic back in the reserve

- **GIVEN** an inspection Topic at the 2400 cent estimate whose scheduled Inspection started and failed on Monday
  December 7, 2026, so the Topic is scheduled again on December 8
- **WHEN** its owner's cutoffs are read after the failure
- **THEN** the scheduled Inspection cents left are 2400, and they are zero once the retry is under way or has
  succeeded

#### Scenario: A retry that fails too takes the Topic out of the month's reserve

- **GIVEN** a `performance` inspection Topic scheduled on the first Monday whose scheduled Inspection failed on Monday
  December 7, 2026 and whose retry failed on December 8, so the Topic is next scheduled on Monday January 4, 2027
- **WHEN** its owner's cutoffs are read on December 9
- **THEN** the scheduled Inspection cents left are zero, because the Topic will not be scheduled before the month ends

#### Scenario: A manual Inspection moves the Topic out of the month's reserve

- **GIVEN** an inspection Topic whose December 7 moment started nothing because its commit had not moved, and a manual
  Inspection of it that started on December 20, so the Topic is next scheduled on Monday January 4, 2027
- **WHEN** its owner's cutoffs are read on December 21
- **THEN** the scheduled Inspection cents left are zero

## RENAMED Requirements

- FROM: `### Requirement: Inspection cost counts toward every cutoff`
- TO: `### Requirement: The owner’s share of paid inspection cost counts toward monthly cutoffs`

- FROM: `### Requirement: A manual start meets the spent budget check, then the cutoff, then the start gate`
- TO: `### Requirement: Paid starts check the monthly budget before the manual cutoff and start gate`

- FROM: `### Requirement: Scheduled Inspections reserve their cost from manual Inspections`
- TO: `### Requirement: Scheduled paid Inspections reserve their cost from manual Inspections`

- FROM: `### Requirement: A Topic of a monthly inspection kind is in the reserve for one scheduled Inspection a UTC month`
- TO: `### Requirement: A paid monthly inspection Topic reserves one scheduled Inspection per UTC month`
