# Spec Delta

## ADDED Requirements

### Requirement: An Inspection keeps its payer when its Topic changes hands

An Inspection and its podcast episode SHALL keep the person who paid for them when their Topic gets another owner. Work
on them that starts afterwards SHALL bill the owner that the Topic has at that time, a film or an image that is made or
repaired for an old episode included. An image or a repeated film that is at work during the change SHALL keep its
payer. The rule SHALL hold after a second takeover, and after any of these people closed their account.

#### Scenario: The next Inspection

- **WHEN** the new owner starts an Inspection after a takeover
- **THEN** its models, its podcast episode and its film bill the new owner, and the old owner's month stays the same

#### Scenario: A film for an old episode

- **WHEN** a film is made after the takeover for an episode from before
- **THEN** it bills the new owner and counts against their monthly limit

#### Scenario: Two takeovers and a closed account

- **GIVEN** an episode that the first owner paid for, and a Topic that was taken over twice
- **WHEN** the second owner closes their account and the episode's film is made again
- **THEN** it bills the third owner and not the first

#### Scenario: A price from before the takeover

- **WHEN** a start uses a price that was worked out for the old owner
- **THEN** the start is refused, and no Inspection is written

### Requirement: Whoever starts an Inspection pays for it

On the platform's models a manual Inspection SHALL bill the person who starts it, a full one included, with its podcast
episode and film. A scheduled one and one that a push starts SHALL bill the Topic's owner. On the owner's own key every
Inspection SHALL bill the owner, and only the owner may start a full one. No other person's key SHALL read the Topic's
code. The baseline, the file notes and the Journal SHALL stay with the Topic, whoever paid.

#### Scenario: A teammate starts a full Inspection

- **GIVEN** a Topic on the platform's models whose owner has no Budget left, and a teammate on an Enterprise plan who
  passes `inspection:start`
- **WHEN** the teammate confirms a full Inspection
- **THEN** it starts, its hold and its cost are the teammate's, and the owner's month doesn't change

#### Scenario: The owner's next Inspection stays small

- **GIVEN** a full Inspection that a teammate paid for
- **WHEN** one file changes and the owner starts the next Inspection
- **THEN** only that file, its neighbors and the architecture are read, and the owner pays for these requests alone

#### Scenario: A scheduled Inspection

- **WHEN** the sweep starts an Inspection after one that a teammate started
- **THEN** it bills the Topic's owner

#### Scenario: The owner's own key

- **GIVEN** a Topic whose owner's own key pays for the model calls
- **WHEN** a teammate opens the Inspect window
- **THEN** it offers the next Inspection on the owner's key and at the owner's cost
- **AND** a full one is refused, and the window says that only the owner can start it on their own key

#### Scenario: A teammate with a key of their own

- **WHEN** a teammate who uses an own key for their own Topics starts an Inspection of a Topic on the platform's models
- **THEN** it runs on the platform's models, bills the teammate's Budget and leaves that key unused

#### Scenario: An interrupted Inspection that somebody else paid for

- **WHEN** a teammate's Inspection goes on with one that was interrupted and that the owner paid for
- **THEN** the teammate pays only for the new steps

### Requirement: A start checks the plan and the Budget of the person who pays

A start SHALL check that inspections are switched on, that the plans of the Topic's owner and of the payer cover it,
that the repository isn't paused, that a manual start has something new to read, and that the payer's Budget covers the
estimate. The first failed check SHALL name the refusal. A passed `manualInspections` cutoff SHALL refuse no start.
Anybody but the owner SHALL confirm a price first. An estimate SHALL check the payer's plan before it reads the
repository.

#### Scenario: A teammate without an Enterprise plan

- **WHEN** a teammate on the free plan opens the Inspect window of a Topic on the platform's models
- **THEN** it says that an inspection needs Enterprise, and no estimate is worked out

#### Scenario: A plan that ends after the estimate

- **WHEN** the payer's plan ends between the estimate and the start
- **THEN** the start is refused, no row is written and nothing is charged

#### Scenario: A short Budget

- **WHEN** the payer's Budget can't cover the estimate
- **THEN** the start is refused as short with the missing amount, whatever the owner has left

#### Scenario: A start without a price

- **WHEN** a person who isn't the owner sends a start without a confirmed estimate
- **THEN** the start is refused and asks for a new estimate

### Requirement: The Inspect window offers the models and names who pays

On web and mobile the window SHALL show the AI model select left of its buttons, with the Topic's saved model chosen.
Another model SHALL show the estimating line and then its prices, and the choice between incremental and full SHALL
stay. The model SHALL count for that Inspection alone. Security SHALL offer Claude Opus 5.6 alone, and a Topic on its
owner's own key SHALL show no select. The window SHALL say whose money the Inspection costs, or how far its price is
over the person's Budget.

#### Scenario: Another model

- **WHEN** a person picks Fable in the window of a Topic that is saved on Opus, with the full Inspection chosen
- **THEN** the estimating line shows and then both prices on Fable, and the full Inspection stays chosen
- **AND** the Inspection runs on Fable while the saved model stays Opus

#### Scenario: A late price

- **WHEN** the price of an earlier choice arrives after a newer choice
- **THEN** the window ignores it

#### Scenario: An app without the select

- **WHEN** an app that names no model asks for an estimate and starts
- **THEN** both use the Topic's saved model

#### Scenario: A model outside the list

- **WHEN** a request names an unknown model, or another model than Opus for Security
- **THEN** it is refused and nothing starts

#### Scenario: The person who pays

- **WHEN** the window shows a price on the platform's models that the person's Budget covers
- **THEN** it reads "Your coffee fund pays for this inspection."

## MODIFIED Requirements

### Requirement: An Inspection records the repository's visibility, its GitHub owner, and who started it

The Inspection Repository and each `inspections` row SHALL store the repository's visibility and its GitHub owner as
read at that time. Each `inspections` row SHALL store `started_by_user_id`, null for the sweep, beside the billed user.

#### Scenario: A user who is not the owner starts an Inspection

- **WHEN** a user who passes `inspection:start` and does not own the Topic starts a manual Inspection
- **THEN** the row's `started_by_user_id` is that user, and so is its billed user on the platform's models
- **AND** on the owner's own key its billed user is the Topic's owner

#### Scenario: The sweep starts an Inspection

- **WHEN** the sweep starts a scheduled Inspection
- **THEN** the row's `started_by_user_id` is null, and its billed user is the Topic's owner

#### Scenario: The repository changes owner later

- **GIVEN** an Inspection that read a repository owned by `acme`
- **WHEN** the repository is transferred to `globex`
- **THEN** that Inspection's row still holds the GitHub owner `acme`

### Requirement: A manual Inspection on an unchanged commit is refused

Except for a confirmed full Inspection, a manual start SHALL be refused without a row or charge when the latest
successful inspection fully covered the same commit and module paths. A previous budget stop or incomplete read SHALL
allow another inspection. Web and mobile SHALL label incomplete reads **Partial read**.

#### Scenario: Nothing was pushed

- **WHEN** a completed inspection covered the same commit and module paths
- **THEN** refuse an ordinary manual start as unchanged without writing a row or charging

#### Scenario: A manual Inspection after a failed one

- **WHEN** only a failed inspection exists for the current commit
- **THEN** allow another inspection

#### Scenario: A new commit

- **WHEN** the default branch advances
- **THEN** allow another inspection

#### Scenario: The last pass stopped at a limit

- **WHEN** the latest successful inspection stopped at its budget
- **THEN** allow another inspection at the same commit and selection

#### Scenario: Guidance or rechecks were incomplete

- **WHEN** an inspection publishes verified results with an incomplete read
- **THEN** allow a manual inspection at the same commit
- **AND** that inspection judges no file again if the read had finished, and makes the missed checks

## REMOVED Requirements

### Requirement: A paid Inspection bills the Topic's owner, whoever started it

**Reason**: Whoever presses Inspect sees the price and confirms it, so that person pays, as for a manual Scan.

**Migration**: "Whoever starts an Inspection pays for it" replaces it. Inspections from before keep their payer.

### Requirement: Paid manual and creation starts check the budget, cutoff and start gate in order

**Reason**: It reads the owner's Budget for every start. It also lets the `manualInspections` cutoff refuse a start,
which no start does since "Show an advisory Inspection Budget".

**Migration**: "A start checks the plan and the Budget of the person who pays" replaces it.
