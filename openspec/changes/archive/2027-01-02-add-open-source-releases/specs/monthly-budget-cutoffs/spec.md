# Spec Delta

## ADDED Requirements

### Requirement: An Inspection's cost counts in the month of the person who pays

Each cutoff SHALL use the monthly spend from `subscription-billing`. The platform-funded cost of an Inspection SHALL
count in the month of the user that it bills: whoever started it on the platform's models, and the Topic's owner for a
scheduled Inspection or one on the owner's own key. Reads and media under the free public repository allowance use daily
funding and SHALL count in nobody's month.

#### Scenario: An Inspection's cost passes the spoken questions cutoff

- **GIVEN** a user on the Enterprise plan whose spend this month is $110 of a $250 budget
- **WHEN** their Inspection ends at a cost of $21
- **THEN** their spend is $131, and the spoken questions cutoff at $125 is passed

#### Scenario: A teammate's Inspection counts in the teammate's month

- **GIVEN** an inspection Topic on the platform's models, and a teammate who starts an Inspection that costs $21
- **WHEN** the cutoffs are read
- **THEN** the teammate's monthly spend is $21 higher, and the owner's is unchanged
- **AND** the pages that show the owner what a Topic cost this month leave the $21 out

#### Scenario: A deleted Topic's Inspection still counts

- **GIVEN** an owner whose Inspection cost $21 on December 2, and who deletes that inspection Topic on December 5
- **WHEN** the owner's cutoffs are read on December 6
- **THEN** the owner's monthly spend still includes the $21

### Requirement: The manual Inspections share leaves room for the scheduled ones

Every cutoff read SHALL return the lower of the plan's manual Inspection share and one minus the remaining scheduled
cost divided by the monthly budget, and never less than zero. The remaining scheduled cost SHALL be the sum, over the
owner's unpaused paid Inspection Repositories, of the platform-funded estimate times the scheduled Inspections left in
the UTC month. The share SHALL be a reminder on the account page and SHALL refuse no start.

#### Scenario: One repository on a $250 budget lowers the share to 79 percent

- **GIVEN** a user on the Enterprise plan with a 25000 cent budget and one inspection Topic at the 5250 cent estimate,
  which will be scheduled on Monday December 7, 2026
- **WHEN** their cutoffs are read on December 3
- **THEN** the scheduled Inspection cents left are 5250, and the manual Inspections cutoff sits at 79 percent of the
  budget

#### Scenario: Once the scheduled Inspection is under way, the fixed share applies

- **GIVEN** that Topic's scheduled Inspection started on December 10 and is under way, with its `inspection` reservation
  open
- **WHEN** the user's cutoffs are read
- **THEN** the manual Inspections cutoff sits at 80 percent

#### Scenario: A manual Inspection past the share

- **GIVEN** a user on the Enterprise plan past the manual Inspections cutoff whose Budget still covers the estimate
- **WHEN** they start a manual Inspection
- **THEN** it starts, and a scheduled Inspection that the rest of the Budget can't cover is skipped with its notice

#### Scenario: A paused Inspection Repository reserves nothing

- **GIVEN** a user on the Enterprise plan whose one Inspection Repository is paused with the reason `archived`
- **WHEN** their cutoffs are read
- **THEN** the scheduled Inspection cents left are zero, and the manual Inspections cutoff sits at 80 percent

#### Scenario: The spend meter reads the lowered share

- **GIVEN** a user on the Enterprise plan whose manual Inspections cutoff the reserve has lowered to 79 percent
- **WHEN** the spend meter reads the user's cutoffs
- **THEN** the cutoff is returned at 79 percent

#### Scenario: A share never goes below zero

- **GIVEN** a user on the Enterprise plan with a $20 budget override and one inspection Topic at the 2400 cent estimate
  that is in the reserve
- **WHEN** their cutoffs are read
- **THEN** the manual Inspections cutoff sits at 0 percent, and it is not negative

## MODIFIED Requirements

### Requirement: Show an advisory Inspection Budget

An Inspection SHALL show the person who would pay any shortfall. Keep one Run action. Check available funds before
dispatch. A reminder alone does not block the run. Preserve the limits of the customer's own provider.

#### Scenario: A member starts after the reminder
- **WHEN** the member has enough money remaining after open holds
- **THEN** reserve the selected work on the member's Budget
- **AND** on the owner's own key reserve it on the owner's Budget and keep the owner's balance private

#### Scenario: The first or scheduled read exceeds the remaining Budget
- **WHEN** available funds cannot cover the required start amount
- **THEN** refuse the start before a paid call, leave no new hold and start no workflow

## REMOVED Requirements

### Requirement: The owner’s share of paid inspection cost counts toward monthly cutoffs

**Reason**: The cost counts in the month of the person who started the Inspection.

**Migration**: "An Inspection's cost counts in the month of the person who pays" replaces it.

### Requirement: Scheduled paid Inspections reserve their cost from manual Inspections

**Reason**: Its scenario "A manual Inspection pauses before the scheduled Inspection is skipped" contradicts "Show an
advisory Inspection Budget", where a passed share refuses no start.

**Migration**: "The manual Inspections share leaves room for the scheduled ones" keeps its numbers.
