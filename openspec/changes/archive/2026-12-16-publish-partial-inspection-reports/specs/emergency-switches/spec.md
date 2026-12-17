# Spec Delta

## ADDED Requirements

### Requirement: Recording pauses apply to episodes independently of reports

The pause SHALL apply without restart. Scans keep Findings but create no episode or row, regardless of payer. Recordings in progress finish. Published episodes, pages, feeds, voice chat and spoken replies stay available. Inspections can start and publish. Only their pending episode waits or is skipped.

#### Scenario: A paused Scan keeps its Findings

- **GIVEN** the pause on new podcast episodes is on
- **WHEN** a Scan of a Topic whose podcast is on succeeds with new Findings
- **THEN** the Findings are kept, the Scan reads succeeded, and no Podcast Episode row is written

#### Scenario: Published podcast episodes stay

- **GIVEN** the pause on new podcast episodes is on
- **WHEN** a visitor opens a public Topic's page and a podcast app reads the Topic's feed
- **THEN** the page shows the Topic's published Podcast Episodes and the feed responds as it did before the pause

#### Scenario: A recording under way finishes

- **GIVEN** a Podcast Episode that is recording
- **WHEN** an admin turns the pause on
- **THEN** that Podcast Episode still publishes

#### Scenario: Turning the pause off needs no restart

- **WHEN** an admin turns the pause off
- **THEN** the next Scan that succeeds with Findings records its Podcast Episode, and no process was restarted

#### Scenario: A manual Inspection can start during a recording pause

- **GIVEN** the pause on new podcast episodes is on
- **WHEN** an editor starts a manual Inspection of an inspection Topic
- **THEN** the eligible Inspection starts and can publish its report without waiting for media
- **AND** no other copy tells a user that the pause is on

#### Scenario: Creation remains available during a recording pause

- **GIVEN** the pause on new podcast episodes is on
- **WHEN** a user who passes `inspection:create` submits the new inspection dialog
- **THEN** the eligible create succeeds and the pause applies to the recording alone

#### Scenario: An extended pause leaves published results available

- **GIVEN** a recording that waited a day after the report was published
- **WHEN** an editor opens the Topic's page
- **THEN** the page shows the succeeded report without an episode
- **AND** the copy names no pause

### Requirement: A film pause leaves Inspection admission available

The pause SHALL apply without restart. New episodes, including inspection episodes, start no film. Active renders finish, ready films play, and backfills and intro or sign-off rebuilds continue. Inspections can start and publish during the pause.

#### Scenario: A new podcast episode gets no film

- **GIVEN** the pause on new films is on
- **WHEN** a Podcast Episode publishes
- **THEN** the Podcast Episode plays as audio, and no film row or render is started for it

#### Scenario: A render under way finishes

- **GIVEN** a film that is rendering
- **WHEN** an admin turns the pause on
- **THEN** that film still becomes ready

#### Scenario: A ready film keeps playing

- **GIVEN** the pause on new films is on
- **WHEN** a visitor plays a public Topic's ready film
- **THEN** the film plays as it did before the pause

#### Scenario: A manual Inspection can start during a film pause

- **GIVEN** the pause on new topic videos is on
- **WHEN** an editor starts a manual Inspection of an inspection Topic
- **THEN** the eligible Inspection starts and can publish its report without waiting for media
- **AND** no other copy tells a user that the pause is on

#### Scenario: Creation remains available during a film pause

- **GIVEN** the pause on new topic videos is on
- **WHEN** a user who passes `inspection:create` submits the new inspection dialog
- **THEN** the eligible create succeeds and the pause applies to the film alone

#### Scenario: An Inspection under way when the pause turns on gets no topic video

- **GIVEN** an Inspection that started while the pause on new topic videos was off
- **WHEN** an admin turns the pause on and the Inspection's podcast episode then publishes
- **THEN** the podcast episode plays as audio, and no topic video row or render is started for it
- **AND** the Inspection is `succeeded` with its podcast episode and no topic video, as the `repository-inspections`
  capability states

## REMOVED Requirements

### Requirement: Pausing new podcast episodes records none and hides nothing

**Reason**: The old switch also refused Inspections and failed reports after a day.

**Migration**: Use “Recording pauses apply to episodes independently of reports”.

### Requirement: Pausing new films starts none and leaves ready films playing

**Reason**: The film switch previously prevented otherwise authorized Inspections.

**Migration**: Use “A film pause leaves Inspection admission available”.
