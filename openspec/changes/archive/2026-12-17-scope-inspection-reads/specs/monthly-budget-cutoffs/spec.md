# Spec Delta

## MODIFIED Requirements

### Requirement: A Topic's inspection estimate scales its size's default by its last three succeeded Inspections

Use up to three recent comparable complete successes for the same Topic, kind, mode and payer. The quote SHALL apply observed-to-expected finder cost ratios at compatible rates to current overlapping subject work. Price added subjects from measured defaults and include remaining report and media costs once. Exclude failed, partial or incomparable costs. Use the same rounded estimate with a 500-cent floor for scheduled reserves, start gates and dialogs.

#### Scenario: The last three succeeded Inspections set the estimate

- **GIVEN** an inspection Topic with four comparable complete Inspections with identical scopes, size and finishing costs, whose latest three
  cost $22.10, $23.40, and $25.00 with their podcast episodes and topic videos, and whose oldest cost $30.00
- **WHEN** its inspection estimate is read
- **THEN** it is $23.50

#### Scenario: One succeeded Inspection sets the estimate

- **GIVEN** an inspection Topic whose one comparable complete Inspection read the same scopes at the same rates and cost $19.00 with its
  podcast episode and topic video
- **WHEN** its inspection estimate is read
- **THEN** it is $19.00

#### Scenario: A smaller pick scales the estimate down

- **GIVEN** an inspection Topic whose one succeeded Inspection read 6,000,000 bytes, a $76.00 finder prediction, and spent $38.00 finding issues
- **WHEN** the new scopes predict $40.00 of finder work on 3,000,000 bytes and $8.00 of report work
- **THEN** its estimate is $28.00 including $20.00 of finder work and $8.00 to finish

#### Scenario: A low mean is held at 500 cents

- **GIVEN** an inspection Topic whose last three succeeded Inspections read the size it has now and cost $3.00, $4.00,
  and $5.00 with their podcast episodes and topic videos
- **WHEN** its inspection estimate is read
- **THEN** it is 500 cents, not the $4.00 mean

#### Scenario: A failed Inspection is left out

- **GIVEN** an inspection Topic whose latest Inspection published partial results after $9 of model calls or failed without usable work
- **WHEN** its inspection estimate is read
- **THEN** neither incomplete result affects the mean

#### Scenario: Five subjects become seven

- **GIVEN** a legacy five-subject finder spent its predicted $100
- **WHEN** the overlapping scoped work now predicts $72, the two new subjects $8 and finishing $10
- **THEN** quote $90 using the new mix and count finishing once

#### Scenario: Scopes change but the number of subjects stays constant

- **WHEN** a known historical subject drops from the full selection to a few operations
- **THEN** price the current evidence for that subject at its calibrated rate and keep the other subjects independent

#### Scenario: History lacks a usable breakdown

- **WHEN** historical totals cannot be separated from recording or matched to an earlier policy
- **THEN** fall back to measured defaults without treating unknown work as free or charging a historical recording twice

### Requirement: A Topic with no succeeded Inspection is estimated from its measured size

The system SHALL calibrate fixed cents and cents per decimal megabyte for each kind from measured completed runs. Use current planned subject work where known and the measured mix for the selected size otherwise. Price the actual reader and script writer separately and retain the 500-cent minimum. Use identical inputs in preview and admission. The following size projections use the calibrated rates when no exact plan is available.

#### Scenario: A new Topic's estimate comes from its size

- **GIVEN** a Fable `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's
  `inspectable_bytes` is 2,900,000
- **WHEN** its inspection estimate is read
- **THEN** it is 2,014 cents

#### Scenario: CarlNotes's first estimate

- **GIVEN** a Fable `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's
  `inspectable_bytes` is 14,800,000
- **WHEN** its inspection estimate is read
- **THEN** it is 5,905 cents

#### Scenario: A small repository's estimate is held at 500 cents

- **GIVEN** a small repository whose price under the applicable rates works out to 490 cents
- **WHEN** the minimum is applied
- **THEN** the estimate is 500 cents

#### Scenario: A small repository still pays for the fixed work

- **GIVEN** a `security` inspection Topic on Claude Opus 5.5 with no succeeded Inspection, whose Inspection
  Repository's `inspectable_bytes` is 50,000
- **WHEN** its inspection estimate is read
- **THEN** it is 632 cents including the script at the Opus price

#### Scenario: A small pick's estimate follows its size

- **GIVEN** a Fable `performance` inspection Topic with no succeeded Inspection
- **WHEN** its pick grows from 100,000 bytes to 200,000
- **THEN** its inspection estimate grows from 1,098 cents to 1,131

#### Scenario: A current first read

- **WHEN** a Topic has no complete history and a preview has a pinned scope plan
- **THEN** derive its estimate from the current kind’s measured fixed work, active subjects and selected model, rounding up once
- **AND** substitute measured size and scope mix only when exact coverage is unavailable

#### Scenario: Historical estimates track measured reads

- **WHEN** a held-out selection has only history from before a subject was added or rescoped
- **THEN** verify historical scaling against complete fixture receipts and available complete history
- **AND** measure the 15% large-repository target on the owner’s first full CarlNotes Performance inspection after deployment
