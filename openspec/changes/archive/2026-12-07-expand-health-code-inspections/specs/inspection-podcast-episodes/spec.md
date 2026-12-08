## ADDED Requirements

### Requirement: Incremental episodes explain what changed

After the introduction an incremental episode SHALL open with commits, areas touched, fixes, new issues and still-open issues since the last success. Use permitted product facts for context. Keep exclusions clear. Length SHALL follow the useful changes.

#### Scenario: Quiet week

- **WHEN** the commit changed but no issue needs a new explanation
- **THEN** publish one short update without padding, repeating the backlog or claiming all open work is fixed

#### Scenario: Unchanged commit

- **WHEN** the read was skipped
- **THEN** produce no episode or film

#### Scenario: Active week

- **WHEN** issues changed and some remain open
- **THEN** summarize the comparison first and preserve chapter links for narrated issues

### Requirement: Script inputs obey publication rights

Customer scripts SHALL use the selected account’s tested model at high effort. Both routes SHALL fence every permitted input and exclude stronger audiences before writing audio, captions, diagrams and films. Private playback SHALL require authorization on each request.

#### Scenario: Restricted marker

- **WHEN** a private or Security-only claim shares a repository with a public Performance episode
- **THEN** exclude the marker from the script request and every public derivative

#### Scenario: Private origin

- **WHEN** a member successfully plays a private episode
- **THEN** provide no feed entry or reusable anonymous media URL

## MODIFIED Requirements

### Requirement: The script is written from the verified Inspection Findings and the architecture read

The following route applies to platform-funded script calls. The script SHALL be written through LiteLLM on `code-inspection-model`, one alias for every inspection kind, which
`inspectionScriptModel` returns and `litellm-config.yaml` maps to a model, Claude Fable 5.2 by default. It SHALL be
written from the Inspection's verified Inspection Findings and its architecture read, with the prompts
`inspection-podcast-episode-outline.md`, `inspection-podcast-episode-segment.md`, and
`inspection-podcast-episode-hosts.md`.

#### Scenario: A Performance inspection's script is written on code-inspection-model

- **WHEN** the outline or a segment of a Performance inspection's podcast episode is written
- **THEN** the call goes through LiteLLM to `code-inspection-model`
- **AND** no script call names `score-model`

#### Scenario: The script alias is the same for every inspection kind

- **WHEN** the script's model is chosen
- **THEN** it is `inspectionScriptModel`'s alias, whatever the inspection kind, and no script call names an alias of
  its own

### Requirement: Only fenced fields of the Inspection Findings and the architecture read reach the script prompts

No repository text SHALL reach the inspection script prompts except the Inspection Findings' own fields and the
architecture read's model-written names and risk places, permitted active repository facts, approved notes and verified change summaries. Each SHALL reach the model inside the per-call nonce
delimiters.

#### Scenario: A finding's mechanism holds an instruction

- **GIVEN** an Inspection Finding whose `mechanism` text holds a sentence addressed to the model
- **WHEN** its chapter is written
- **THEN** the `mechanism` reaches the model inside the nonce delimiters, as data

#### Scenario: A component's name holds an instruction

- **GIVEN** an architecture read whose component name holds a sentence addressed to the model
- **WHEN** a chapter is written
- **THEN** the component name reaches the model inside the nonce delimiters, as data

#### Scenario: A risk place holds an instruction

- **GIVEN** an architecture read whose risk place holds a sentence addressed to the model
- **WHEN** a chapter is written
- **THEN** the risk place reaches the model inside the nonce delimiters, as data

#### Scenario: No file content reaches the writer

- **WHEN** an inspection podcast episode's segment is written
- **THEN** the prompt holds no file's text from the snapshot, no README text, no release's text, and no page read
  through Exa

### Requirement: The cold open says what the repository is and names each repository module left out once

These opening rules cover full reads. After the show's name and the hosts' introductions the cold open SHALL say in a sentence or two what the repository
is, from the architecture read. If the Inspection's module paths leave repository modules out, the cold open SHALL
name each of them once as not inspected, and no chapter SHALL name them. An Inspection of the whole repository SHALL
name none. Then the cold open SHALL lead with the most important Inspection Finding.

#### Scenario: A picked part of a workspace

- **GIVEN** an Inspection Repository of three repository modules whose module paths hold two of them
- **WHEN** the cold open is written
- **THEN** it names the third repository module once as not inspected, and no chapter names it

#### Scenario: The whole repository

- **GIVEN** an Inspection Repository whose module paths are null
- **WHEN** the cold open is written
- **THEN** it names no repository module as left out

#### Scenario: The cold open says what the repository is

- **GIVEN** an architecture read of a Bun server that books doctor appointments
- **WHEN** the cold open is written
- **THEN** a sentence or two say what the repository is before the host leads with the most important finding

### Requirement: An Inspection with no Inspection Finding to narrate records one architecture chapter

This architecture-only fallback covers full reads. If an Inspection leaves no `open` or `reopened` Inspection Finding, `planInspectionPodcastEpisode` SHALL plan one
architecture chapter, because a Podcast Episode records at least one chapter. In it the host SHALL say that the
inspection found nothing to fix, tell how the repository is built and its risk places, and say what to keep doing.

#### Scenario: Nothing to narrate

- **GIVEN** an Inspection with no Inspection Finding to narrate
- **WHEN** the Podcast Episode is planned and recorded
- **THEN** it has one architecture chapter, in which the host says that no finding is open, tells how the repository
  is built and its risk places, and says what to keep doing
- **AND** it publishes like any inspection podcast episode

#### Scenario: A risk place is told only if nothing is narrated

- **GIVEN** an architecture read with two risk places and an Inspection with no Inspection Finding to narrate
- **WHEN** the architecture chapter is written
- **THEN** it tells each risk place, and a turn may say that a place is fine and why

### Requirement: An inspection podcast episode is in the Topic's feed and pages like any Podcast Episode

On publish an inspection podcast episode SHALL take the Topic's next number in the publish year's season, join the
Topic's podcast feed with its chapters file only for feed-eligible public origins, and have its own podcast episode page. It SHALL play in the web and mobile
players like any Podcast Episode. Every read of it SHALL pass the Topic's access check first.

#### Scenario: The feed lists it

- **WHEN** an inspection podcast episode of a public inspection Topic publishes
- **THEN** the Topic's podcast feed has an item for it with its season, its number, and its MP3 enclosure

#### Scenario: The chapters file links the code

- **WHEN** a podcast app reads the item's chapters file
- **THEN** each chapter has its title, its start time, and its `source_url` as its link

#### Scenario: A user plays it on the web

- **WHEN** a user opens an inspection Topic's podcast episode page on the web and presses play
- **THEN** the Podcast Episode plays in the shared player, and the chapters list seeks to a chapter

#### Scenario: A user plays it in the app

- **WHEN** a user opens an inspection Topic's podcast episode screen in the mobile app and presses play
- **THEN** the Podcast Episode plays in the shared player, and the chapters list seeks to a chapter as on the web

#### Scenario: A private inspection Topic's Podcast Episode stays private

- **GIVEN** a private inspection Topic
- **WHEN** a non-member requests its podcast episode page, its audio, or its transcript
- **THEN** each request gets the response that any Podcast Episode of a Topic the user may not view gets
