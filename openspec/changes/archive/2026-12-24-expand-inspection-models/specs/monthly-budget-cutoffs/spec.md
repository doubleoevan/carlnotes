# Spec Delta

## MODIFIED Requirements

### Requirement: A Topic with no succeeded Inspection is estimated from its measured size

The system SHALL calibrate fixed cents and cents per decimal megabyte for each kind from measured completed runs. Use current planned subject work where known and the measured mix for the selected size otherwise. Price the actual reader and script writer separately and retain the 500-cent minimum. Use identical inputs in preview and admission. The example Fable projections assume a Fable script override and the original reference rates. Production uses the released reader and script rates.

#### Scenario: A new Topic's estimate comes from its size

- **GIVEN** a Fable `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's
  `inspectable_bytes` is 2,900,000
- **WHEN** its inspection estimate is read
- **THEN** it is 15,567 cents

#### Scenario: CarlNotes's first estimate

- **GIVEN** a Fable `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's
  `inspectable_bytes` is 14,800,000
- **WHEN** its inspection estimate is read
- **THEN** it is 75,079 cents

#### Scenario: A small repository's estimate is held at 500 cents

- **GIVEN** a small repository whose price under the applicable rates works out to 490 cents
- **WHEN** the minimum is applied
- **THEN** the estimate is 500 cents

#### Scenario: A small repository still pays for the fixed work

- **GIVEN** a `security` inspection Topic on Claude Opus 5.6 with no succeeded Inspection, whose Inspection
  Repository's `inspectable_bytes` is 50,000
- **WHEN** its inspection estimate is read
- **THEN** it is 500 cents after applying the minimum

#### Scenario: A small pick's estimate follows its size

- **GIVEN** a Fable `performance` inspection Topic with no succeeded Inspection
- **WHEN** its pick grows from 100,000 bytes to 200,000
- **THEN** its inspection estimate grows from 1,565 cents to 2,065

#### Scenario: A current first read

- **WHEN** a Topic has no complete history and a preview has a pinned scope plan
- **THEN** derive its estimate from the current kind’s measured fixed work, active subjects and selected model, rounding up once
- **AND** substitute measured size and scope mix only when exact coverage is unavailable

#### Scenario: Historical estimates track measured reads

- **WHEN** a held-out selection has only history from before a subject was added or rescoped
- **THEN** verify historical scaling against complete fixture receipts and available complete history
- **AND** check the 15% large-repository target against recorded complete Performance receipts without starting a repository Inspection

#### Scenario: Calibration covers every reader

- **WHEN** recorded ordinary and large-repository calls are replayed against every reader’s prices
- **THEN** include cache reads, cache writes, uncached input, output and each request’s tier, separating reader work from judgment, script and non-model costs
- **AND** record projected and measured costs and correct inaccurate ratios before publishing examples

#### Scenario: An owner changes the reader

- **WHEN** a model changes at preview, after a short refusal or before a scheduled start
- **THEN** price the effective selection and script separately, preserve the platform minimum once, finishing reserves, spending limits and runaway guard
- **AND** require matching estimates in both clients and on the server for the same inputs
