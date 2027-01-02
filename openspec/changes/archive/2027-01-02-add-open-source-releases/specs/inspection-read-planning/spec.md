# Spec Delta

## ADDED Requirements

### Requirement: A model switch is no reason for a full read

The next read SHALL be the read that it would have been without a change of model or provider, and SHALL run on the
model that was saved last. A switch SHALL leave the baseline, the findings, the history and the schedule as they are.
The same SHALL hold when a setting names a newer model and when a customer with an own key changes the model or the
provider.

#### Scenario: One changed file after a switch

- **GIVEN** a full read on Opus
- **WHEN** the owner saves Fable and one file changes
- **THEN** the next read is incremental, runs on Fable and sends only that file and its neighbors
- **AND** every other finding keeps its status, and no paid call rechecks it

#### Scenario: Every pair and several switches

- **WHEN** an owner switches between Opus, Fable and both GPT models, once or several times in a row, for Performance,
  Code Quality or Tech Stack
- **THEN** each next read is incremental on the model saved last, as it would have been without a switch

#### Scenario: The last read left file notes and the new model can't use them

- **GIVEN** a full read on Opus that left file notes
- **WHEN** the owner saves another model and a changed file has direct neighbors of any size, or other workspaces are
  picked
- **THEN** the next read is incremental on that model, as it would have been on Opus
- **AND** it takes the changed and newly selected files, their direct neighbors and the files that its finder needs as
  evidence

#### Scenario: Another reason holds

- **WHEN** the first read, the owner's choice, other workspaces, a baseline that can't be used, 90 days, a change of
  more than 30% or wider coverage would ask for a full read without the switch too
- **THEN** the read is full, runs on the saved model and names that reason and no model

#### Scenario: The commit did not change

- **WHEN** an owner switches the model and the repository has no new commit
- **THEN** an incremental read has nothing to do and only Full is offered, as without a switch

#### Scenario: An earlier save removed the baseline

- **WHEN** a save before this release left a Topic without a usable baseline
- **THEN** its next read is full with the reason `baseline`, and later switches need no other one

### Requirement: An earlier model's findings stay

A finding that an earlier model reported SHALL stay until its code changes or a recheck removes it by the rule that
holds for every finding, with a concrete contradiction in the pinned code. That the new model did not report it SHALL
never remove it.

#### Scenario: The new model is silent

- **WHEN** an incremental read on Fable covers a file with an open finding of Opus and does not report it
- **THEN** the finding stays open unless its recheck names the contradiction in the code

#### Scenario: A file outside the read

- **WHEN** a finding's file is outside the incremental read
- **THEN** the finding and its status stay, whichever model reported it

### Requirement: Estimate the next read on the chosen model

All kinds SHALL use the same relevant file selection for estimates, limits, snapshots, maps and reads, count exclusions
separately, and present one estimated price or measured range. The price SHALL be that of the next read on the chosen
model: an incremental price when an incremental read comes next. Past costs SHALL come only from the same model and
mode, and the formula SHALL give the price otherwise. Worker contention shall queue work.

#### Scenario: A broad subject needs more time

- **WHEN** the estimate is exhausted and eligible files remain
- **THEN** continue within the measured runaway guard, share unused funds and preserve verification funds

#### Scenario: Estimate calculation fails

- **WHEN** a live estimate fails
- **THEN** use the default and show one Run button with an overage line where needed

#### Scenario: A new Inspection uses a qualified reader
- **WHEN** the owner chooses Opus in New inspection
- **THEN** use the measured file count and bytes for the shared read and include applicable reviews before computing the
  range
- **AND** use the same cents at confirmation and creation

#### Scenario: The owner chooses another model

- **WHEN** an owner picks Fable in Edit inspection on a Topic that was read on Opus and has one changed file
- **THEN** Edit inspection, the Inspect window and the read that starts agree on incremental, on Fable and on the price
- **AND** the save retires the estimates made for Opus

#### Scenario: An old report names a changed model

- **WHEN** a reader opens a report from before this release that was full because of its model
- **THEN** it still shows “The inspection model changed.”, and no new read stores that reason

### Requirement: A new owner continues the last read

After a takeover the next read SHALL use the baseline, the snapshot, the file notes and the finished Skill reviews of
the last one. A change of owner SHALL be no reason for a full read. Changed rules SHALL be a reason of their own, with
the text "The rules for this inspection changed."

#### Scenario: Nothing changed

- **WHEN** the new owner inspects a repository that did not change, on the same model
- **THEN** no file is sent to a model, and no finished Skill review is repeated

#### Scenario: One changed file

- **WHEN** one file changed since the last read
- **THEN** that file and its neighbors are read, as for the old owner before the takeover

#### Scenario: Reasons that remain

- **WHEN** the rules changed, the last full read is 90 days old, more than three tenths of the code changed or the
  baseline can't be used
- **THEN** the next read is full, and its price and reason show before it starts

## MODIFIED Requirements

### Requirement: Every start explains the read

The system SHALL show and persist mode, reason, base and target commits, measured share and applicable cost before
charging. The Inspect dialog SHALL show Incremental inspection and Full inspection with one estimate or measured range
per available option. Whoever may start an Inspection may confirm a full one, and pays for it. On the owner's own key
only the owner may.

#### Scenario: First inspection

- **WHEN** there is no successful baseline
- **THEN** choose full and record first inspection internally. The Inspection log shows “Full read” without a redundant
  first-inspection sentence

#### Scenario: Ordinary week

- **WHEN** the SHA changes and no full trigger applies
- **THEN** start incrementally from the last complete SHA and identify both commits on the info card

#### Scenario: Explicit request

- **WHEN** a person chooses the full Inspection on any commit, including an unchanged commit
- **THEN** show the full estimate and reserve nothing before confirmation

#### Scenario: Unchanged work

- **WHEN** the SHA and selection match the previous complete read
- **THEN** refresh external evidence for a due weekly Tech Stack inspection and permit a confirmed full Inspection

#### Scenario: Stale estimate

- **WHEN** the pin, selection, mode, payer or amount changes after preview
- **THEN** request fresh confirmation before manual spend

### Requirement: The full-read boundary is reproducible

The system SHALL compare the sum of larger old or new inspectable bytes for each changed path to the larger total
selected tree size. It SHALL count a matched rename once and exclude uninspectable files.

#### Scenario: Threshold

- **WHEN** a 1,000-byte selection changes by 300 bytes or 301 bytes
- **THEN** choose incremental at 300 and full at 301, absent other triggers

#### Scenario: Removed files

- **WHEN** a file disappears and generated files grow
- **THEN** count the deleted inspectable bytes and ignore generated bytes

#### Scenario: Alias change

- **WHEN** the read alias or effective model differs from the last full baseline
- **THEN** keep the baseline, choose the mode that every other trigger gives and record no model change

#### Scenario: Age

- **WHEN** 90 UTC days elapsed since the last full read despite a recent incremental success
- **THEN** choose full and record age

#### Scenario: Missing context

- **WHEN** the selection, the shared read rules or a Code Quality read's list of guides changes, ancestry breaks, or
  complete baseline evidence cannot be recovered
- **THEN** require a freshly priced full read and identify the reason
- **AND** a changed version of one scanner is none of these

### Requirement: Evidence policy versions travel with the read

The system SHALL record file, subject scope and individual scanner rules versions with the subject roster and selection.
Bind preview, confirmation, pinned evidence and baseline compatibility to that policy. A new Inspection that goes on
with an interrupted one SHALL need the same versions of the scopes, the file rules and the source reader, and not of the
scanners. A scope change SHALL retain complete baseline coverage and add only newly uncovered files to the incremental
read. Only narrow subjects whose every finding type is covered. Preserve the unchanged-commit rule and explicit Full
inspection option.

#### Scenario: One scanner changes

- **WHEN** a Cleanup rules version changes while the commit and module paths stay the same
- **THEN** reject an old confirmation before manual spend but reuse prior complete coverage and read only newly
  uncovered files plus normal changes
- **AND** an already running Inspection continues under its pinned policy

#### Scenario: A reader model changes

- **WHEN** a Topic moves from Fable to Opus
- **THEN** use the incremental evidence on the new model without a fresh full read

#### Scenario: A compatible retry loses its checkpoint

- **WHEN** the same authorized read resumes using committed progress after the checkpoint disappears
- **THEN** recover its scope, findings, reads, elapsed allowance and charges once without expanding the evidence or
  renewing the Budget

## REMOVED Requirements

### Requirement: Estimate the relevant read

**Reason**: Its scenario "A model change needs a full read" no longer holds. A change of model keeps the baseline, so
the next read stays incremental.

**Migration**: "Estimate the next read on the chosen model" keeps the rest of the requirement and its other scenarios. A
stored reason `model` of an earlier read stays readable.
