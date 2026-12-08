## ADDED Requirements

### Requirement: Estimates compare similar reads

Estimates SHALL account for full or incremental work, its reason, estimated provider cost, platform costs and payer. Include cached and uncached reads, accuracy, rechecks, fix guidance, scripts and media. Use up to three comparable successful observations by mode and selection size with measured defaults for missing data.

#### Scenario: Confirm a manual inspection

- **WHEN** an owner compares inspection options
- **THEN** show one estimated cost per available option and identify model costs paid with a connected key
- **AND** check reservations at start and explain any shortfall then

#### Scenario: First incremental read

- **WHEN** only full-read costs exist
- **THEN** use the measured incremental schedule for changed evidence, dependency allowance and outstanding issues

#### Scenario: Forced full read

- **WHEN** three recent incremental successes precede a Full re-read
- **THEN** use a comparable full-read estimate and show its separate cost before confirmation

### Requirement: Forecasts reflect active cadence

For scheduled work the system SHALL protect only platform costs from manual platform spend. Count remaining active slots in the UTC month by plan and kind. Track customer model limits separately. Exclude paused repositories and avoid counting an active reservation twice.

#### Scenario: Weekly instead of monthly

- **WHEN** a plan change leaves three weekly slots this month
- **THEN** forecast three starts at their expected read modes

#### Scenario: Push schedule

- **WHEN** several deliveries merge into one eligible head
- **THEN** reserve once for the pending head and respect the owner’s monthly limit

## MODIFIED Requirements

### Requirement: Inspection cost counts toward every cutoff

Only the platform-funded portion counts toward this budget. Every cutoff check SHALL read the monthly spend sum that `subscription-billing` rules, which holds each Inspection's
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

### Requirement: A Topic's inspection estimate scales its size's default by its last three succeeded Inspections

Apply the historical formula to comparable reads within one mode and payer, using that mode’s calibrated default. An inspection Topic's estimate SHALL be its kind's default for its measured size, times the mean of what each of up to
its last three succeeded Inspections cost, with its podcast episode and topic video, against the default for the size
that Inspection read, never under 500 cents. With no succeeded Inspection it SHALL be the default. A failed
Inspection's cost SHALL never count. The scheduled reserve, the start gate, and both dialogs SHALL read it.

#### Scenario: The last three succeeded Inspections set the estimate

- **GIVEN** an inspection Topic with four succeeded Inspections that each read the size it has now, whose latest three
  cost $22.10, $23.40, and $25.00 with their podcast episodes and topic videos, and whose oldest cost $30.00
- **WHEN** its inspection estimate is read
- **THEN** it is $23.50

#### Scenario: One succeeded Inspection sets the estimate

- **GIVEN** an inspection Topic whose one succeeded Inspection read the size it has now and cost $19.00 with its
  podcast episode and topic video
- **WHEN** its inspection estimate is read
- **THEN** it is $19.00

#### Scenario: A smaller pick scales the estimate down

- **GIVEN** an inspection Topic whose one succeeded Inspection read 6,000,000 bytes, a $76.00 default, and cost $38.00
- **WHEN** its pick drops to 3,000,000 bytes, a $40.00 default
- **THEN** its inspection estimate is $20.00, half the new default as the last one cost half of its own

#### Scenario: A low mean is held at 500 cents

- **GIVEN** an inspection Topic whose last three succeeded Inspections read the size it has now and cost $3.00, $4.00,
  and $5.00 with their podcast episodes and topic videos
- **WHEN** its inspection estimate is read
- **THEN** it is 500 cents, not the $4.00 mean

#### Scenario: A failed Inspection is left out

- **GIVEN** an inspection Topic whose latest Inspection failed after $9 of model calls
- **WHEN** its inspection estimate is read
- **THEN** the $9 is not in the mean

### Requirement: A Topic with no succeeded Inspection is estimated from its measured size

The original size formula applies to legacy full reads until approved measurements replace it. An inspection kind's default estimate SHALL come from the size last measured, the Inspection Repository's
`inspectable_bytes`: for `performance`, 400 cents and 1,200 cents a megabyte of 1,000,000 bytes, rounded up to a cent
and never under 500 cents. A preview SHALL compute the same default from the size it measured of what is picked.

#### Scenario: A new Topic's estimate comes from its size

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's `inspectable_bytes`
  is 2,900,000
- **WHEN** its inspection estimate is read
- **THEN** it is 3880 cents

#### Scenario: CarlNotes's first estimate

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's `inspectable_bytes`
  is 14,800,000
- **WHEN** its inspection estimate is read
- **THEN** it is 18,160 cents

#### Scenario: A small repository's estimate is held at 500 cents

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's `inspectable_bytes`
  is 50,000
- **WHEN** its inspection estimate is read
- **THEN** it is 500 cents, not 460

#### Scenario: A small pick's estimate follows its size

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection
- **WHEN** its pick grows from 100,000 bytes to 200,000
- **THEN** its inspection estimate grows from 520 cents to 640

### Requirement: Scheduled Inspections reserve their cost from manual Inspections

Forecast only platform-funded amounts against the platform allowance. The manual Inspections share SHALL be the lower of the plan's fixed share and one minus the scheduled Inspection cents
left over the monthly budget, never below zero. Those cents SHALL be the sum, over the
user's inspection Topics whose Inspection Repository is not paused, of each Topic's inspection estimate times the count of
scheduled Inspections its schedule still holds before the UTC month ends. Every cutoff read SHALL
return the lowered share.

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

### Requirement: A Topic of a monthly inspection kind is in the reserve for one scheduled Inspection a UTC month

For a Topic whose plan and inspection kind specify monthly cadence, the reserve's count for a Topic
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
