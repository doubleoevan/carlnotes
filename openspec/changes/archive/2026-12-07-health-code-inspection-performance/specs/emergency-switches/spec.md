# Spec Delta

## ADDED Requirements

### Requirement: The pre-wave checklist's quota step names Anthropic and GitHub

The Launch runbook's pre-wave checklist SHALL name Anthropic and GitHub's api rate limit among the quotas the app does
not own, each with where to read it. An Inspection calls Claude through the LiteLLM proxy, which holds
`CODE_INSPECTION_API_KEY`, and every repository read sends `GITHUB_PUBLIC_TOKEN` to GitHub's api. A quota value that
only a provider's dashboard knows SHALL be marked as the owner's and never invented.

#### Scenario: The Anthropic quota is listed

- **WHEN** the owner reads the checklist's quota step
- **THEN** it names Anthropic beside the other providers, with where to read its quota

#### Scenario: GitHub's api rate limit is listed beside Anthropic

- **WHEN** the owner reads the checklist's quota step
- **THEN** it names GitHub's api rate limit beside Anthropic, with where to read what is left of it for
  `GITHUB_PUBLIC_TOKEN`

#### Scenario: The quota's value is the owner's to fill

- **WHEN** the checklist reaches the Anthropic quota's value
- **THEN** it marks the value as the owner's to read from Anthropic's dashboard and states no number of its own

## MODIFIED Requirements

### Requirement: Pausing new podcast episodes records none and hides nothing

While the pause on new podcast episodes is on, a Scan SHALL record no new Podcast Episode and write no Podcast
Episode row, whoever it would bill, and SHALL still succeed with its Findings. A recording already under way SHALL
finish. Every published Podcast Episode, its page, the podcast feeds, voice chat, and spoken replies SHALL stay as
they are. The pause SHALL take effect with no restart, and no copy SHALL tell a user that it is on, with one
exception. An inspection Topic's podcast is always on, so no Inspection starts while the pause is on and an Inspection
already under way waits at its recording stage, as the `repository-inspections` capability states. A user whose manual
Inspection or whose create of an inspection Topic is refused for the pause SHALL be told that it is paused. An
Inspection that fails after that wait, with the reason `recordingPaused`, SHALL read to the Topic's editors as a plain
failure that the next scheduled Inspection will try again, so its copy names no pause.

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

#### Scenario: A refused manual Inspection says that it is paused

- **GIVEN** the pause on new podcast episodes is on
- **WHEN** an editor starts a manual Inspection of an inspection Topic
- **THEN** the start is refused as paused and the Topic's page says so
- **AND** no other copy tells a user that the pause is on

#### Scenario: A refused create says that it is paused

- **GIVEN** the pause on new podcast episodes is on
- **WHEN** a user who passes `inspection:create` submits the new inspection dialog
- **THEN** the create is refused as paused, the dialog says so, and nothing is written

#### Scenario: An Inspection that failed waiting names no pause

- **GIVEN** an Inspection that waited a day at its recording stage and failed with the reason `recordingPaused`
- **WHEN** an editor opens the Topic's page
- **THEN** the page says that the Inspection failed and that the next scheduled Inspection will try again
- **AND** the copy names no pause

### Requirement: Pausing new films starts none and leaves ready films playing

While the pause on new films is on, a newly published Podcast Episode SHALL start no film. A render already under way
SHALL finish, and every ready film SHALL keep playing. The film backfill and a rebuild of a ready film's intro and
sign-off SHALL run as they did. The pause SHALL take effect with no restart, and no copy SHALL tell a user that it is
on, with one exception. No Inspection starts while the pause is on, as the `repository-inspections` capability states,
and a user whose manual Inspection or whose create of an inspection Topic is refused for the pause SHALL be told that it
is paused. An inspection podcast episode that publishes while the pause is on SHALL start no topic video, like any
Podcast Episode.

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

#### Scenario: A refused manual Inspection says that it is paused

- **GIVEN** the pause on new topic videos is on
- **WHEN** an editor starts a manual Inspection of an inspection Topic
- **THEN** the start is refused as paused and the Topic's page says so
- **AND** no other copy tells a user that the pause is on

#### Scenario: A refused create says that it is paused

- **GIVEN** the pause on new topic videos is on
- **WHEN** a user who passes `inspection:create` submits the new inspection dialog
- **THEN** the create is refused as paused, the dialog says so, and nothing is written

#### Scenario: An Inspection under way when the pause turns on gets no topic video

- **GIVEN** an Inspection that started while the pause on new topic videos was off
- **WHEN** an admin turns the pause on and the Inspection's podcast episode then publishes
- **THEN** the podcast episode plays as audio, and no topic video row or render is started for it
- **AND** the Inspection is `succeeded` with its podcast episode and no topic video, as the `repository-inspections`
  capability states
