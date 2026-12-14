## MODIFIED Requirements

### Requirement: A Topic with no succeeded Inspection is estimated from its measured size

The original size formula applies to legacy full reads until approved measurements replace it. An inspection kind's
default estimate SHALL come from the size last measured, the Inspection Repository's `inspectable_bytes`: for
`performance`, `quality`, and `security`, 900 fixed cents and 1,200 cents a megabyte of 1,000,000 bytes at Claude Fable
5.2's price, rounded up to a cent and never under 500 cents. The chosen model's price ratio SHALL scale only the
megabytes, and the kind's default model's ratio SHALL scale the podcast episode script's 880 of the fixed cents. A
preview SHALL compute the same default from the size it measured of what is picked.

#### Scenario: A new Topic's estimate comes from its size

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's
  `inspectable_bytes` is 2,900,000
- **WHEN** its inspection estimate is read
- **THEN** it is 4380 cents

#### Scenario: CarlNotes's first estimate

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's
  `inspectable_bytes` is 14,800,000
- **WHEN** its inspection estimate is read
- **THEN** it is 18,660 cents

#### Scenario: A small repository's estimate is held at 500 cents

- **GIVEN** a `security` inspection Topic on Claude Opus 5.5 with no succeeded Inspection, whose Inspection
  Repository's `inspectable_bytes` is 50,000
- **WHEN** its inspection estimate is read
- **THEN** it is 500 cents, not 490

#### Scenario: A small pick's estimate follows its size

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection
- **WHEN** its pick grows from 100,000 bytes to 200,000
- **THEN** its inspection estimate grows from 1020 cents to 1140
