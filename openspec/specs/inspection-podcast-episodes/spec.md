# inspection-podcast-episodes Specification

## Purpose
The Podcast Episode that an Inspection records for its inspection Topic: the hosts' parts, one chapter for each
Inspection Finding it narrates, the checks by turn, the highlight that each finding chapter returns for its topic video,
what is never read aloud,
its length, its theme cues, its embedded chapter markers, its transcript with Fix Prompt buttons, its GitHub permalinks,
and the queues that its script activities and its encode wait in.

## Requirements

### Requirement: An inspection podcast episode's script activities run on the recordings queue

The script activities of `recordInspectionPodcastEpisodeWorkflow` SHALL run on the `episode-recordings` queue, whatever
the Inspection's trigger. The queue that its chapter activities record on follows the trigger, as the
repository-inspections capability rules.

#### Scenario: A scheduled Inspection's script is written on the recordings queue

- **WHEN** the Podcast Episode of an Inspection that the sweep started writes its outline and its segments
- **THEN** each script activity waits in `episode-recordings`

#### Scenario: A manual Inspection's script is written on the recordings queue

- **WHEN** the Podcast Episode of an Inspection whose trigger is `manual` or `creation` writes its outline and its
  segments
- **THEN** each script activity waits in `episode-recordings`

### Requirement: An inspection podcast episode encodes on the encodes queue

The encode of an inspection podcast episode SHALL run on the `episode-encodes` queue, as every Podcast Episode's
encode does. The time limits of the activities of `recordInspectionPodcastEpisodeWorkflow` SHALL be sized for 50
minutes of audio.

#### Scenario: The encode waits in the encode queue

- **GIVEN** every `episode-encodes` slot held by another Podcast Episode's encode
- **WHEN** an inspection podcast episode's last chapter is recorded
- **THEN** its encode waits in `episode-encodes`, and no `episode-recordings` slot runs an encode

#### Scenario: A 50 minute encode finishes inside its limit

- **WHEN** an inspection podcast episode of 50 planned minutes is encoded
- **THEN** the encode ends inside its activity's time limit

### Requirement: The host has read the repository and the cohost asks whether each Inspection Finding matters

An inspection podcast episode SHALL use its own hosts prompt, `inspection-podcast-episode-hosts.md`. In it the host is
the staff engineer who has read the whole repository, who explains the architecture, walks each Inspection Finding,
and proposes the fix. The cohost is the skeptical reviewer who asks whether each one matters at this size and what the
fix costs, and who concedes a finding if the host's answer holds, and not every time. A Scan's hosts prompt SHALL NOT
change.

#### Scenario: The inspection hosts prompt gives each host a part

- **WHEN** `inspection-podcast-episode-hosts.md` is read
- **THEN** it describes the host as the staff engineer who has read the whole repository
- **AND** it describes the cohost as the skeptical reviewer who asks whether a finding matters at this size and what
  the fix costs
- **AND** it says that the host explains the architecture, walks each finding, and proposes the fix, and that the
  cohost concedes a finding if the host's answer holds, and not every time

#### Scenario: The inspection script prompts use the inspection hosts prompt

- **WHEN** the outline or a segment of an inspection podcast episode is written
- **THEN** the prompt holds the text of `inspection-podcast-episode-hosts.md` and none of `podcast-episode-hosts.md`

#### Scenario: A Scan's script keeps its hosts

- **WHEN** a Scan's Podcast Episode is written after this change
- **THEN** its prompts hold `podcast-episode-hosts.md` as before, and its cohost is still described as not a skeptic

### Requirement: Identifiers name the hosts by their parts

In an inspection podcast episode's script, its prompts' variables, and its code, identifiers SHALL say `host` and
`cohost`. The names Carl and Vienna SHALL appear in prompts and copy alone.

#### Scenario: A stored turn names its speaker by part

- **WHEN** an inspection podcast episode's script is stored
- **THEN** each turn's `speaker` is `host` or `cohost`, and no field name or enum value holds a host's name

### Requirement: A script call is priced at the alias that served it

When Fable is the configured platform writer and a call to `code-inspection-model` fails after its retries, the recording workflow SHALL retry it on
`code-inspection-model-fallback`, on Claude Opus 5.6. A script call's cost SHALL be priced at the prices of
the alias that the proxy names as having served it, and both aliases' prices SHALL be read before the call.

#### Scenario: A call served on the fallback is priced at the fallback's prices

- **GIVEN** a chapter call that the proxy sends to `code-inspection-model-fallback`
- **WHEN** its cost is recorded
- **THEN** it is priced at `code-inspection-model-fallback`'s prices, not `code-inspection-model`'s

#### Scenario: A fallback without prices stops the call before it starts

- **GIVEN** a Fable-default proxy that lists no prices for `code-inspection-model-fallback`
- **WHEN** a script call is about to start
- **THEN** it does not start, and the error names the alias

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

### Requirement: The title, description, cold open, sign-off, and goodbye follow any Podcast Episode's rules

An inspection podcast episode's script SHALL have a title, a description, a cold open, a sign-off, the hosts' two
fixed lines, and a goodbye, each by the rules that the podcast-episode-rendering capability states for any Podcast
Episode. The cold open SHALL be recorded with the first chapter, and the sign-off, the fixed lines, and the goodbye
with the last chapter, so the chapters' times cover every turn.

#### Scenario: The title and the description keep their limits

- **WHEN** the outline of an inspection podcast episode is written
- **THEN** its title is at most 60 characters, and its description is at most 155 characters and starts with "Carl and
  Vienna talk about"
- **AND** both are saved on the Podcast Episode before any chapter is recorded

#### Scenario: The cold open names the show and its hosts

- **GIVEN** a Performance inspection of `acme/shop`
- **WHEN** its podcast episode's first segment is written
- **THEN** its cold open starts with "This is Health Code: the shop performance podcast.", then the hosts introduce
  themselves in their own words before it turns to the repository
- **AND** it is recorded with the first chapter

#### Scenario: The show's name says the repository in spoken words

- **GIVEN** an Inspection of `acme/next.js`
- **WHEN** its podcast episode's first segment is written
- **THEN** the show's name in its cold open says the repository as "next js", with no owner and no dot

#### Scenario: The Podcast Episode ends on the hosts' goodbye

- **WHEN** an inspection podcast episode's last segment is recorded
- **THEN** the last chapter ends on the sign-off, then Carl's and Vienna's two fixed lines, then the goodbye

### Requirement: An inspection podcast episode has one chapter for each Inspection Finding it narrates

The plan SHALL hold one finding chapter for each Inspection Finding it narrates, in the chapter order, and no other
chapter. A finding chapter SHALL hold its `inspectionFindingId` and a null `findingId`. Only an Inspection with no
Inspection Finding to narrate SHALL plan an architecture chapter. A stored `chapterKind` SHALL read as `architecture`,
`finding`, or `patterns`, and no new script SHALL write `patterns`. A Scan's stored script SHALL keep its shape and
read as before.

#### Scenario: Three findings make three chapters

- **GIVEN** an Inspection with three Inspection Findings to narrate
- **WHEN** its Podcast Episode is planned
- **THEN** the chapters are three `finding` chapters in the chapter order, and no `architecture` or `patterns` chapter

#### Scenario: Two findings make two chapters

- **GIVEN** an Inspection whose open Inspection Findings are a new `high` one at the symbol `readAppointments` and a
  new `medium` one at the symbol `migrateAppointments`
- **WHEN** its Podcast Episode is planned, written, recorded, and published
- **THEN** it has two chapters, the `readAppointments` finding's first and the `migrateAppointments` finding's second
- **AND** every chapter names an Inspection Finding

#### Scenario: A finding chapter names its Inspection Finding

- **WHEN** a finding chapter is stored
- **THEN** its script chapter and its `episode_chapters` row hold the Inspection Finding's id, and its `findingId` and
  `resource_id` are null

#### Scenario: A stored patterns chapter still reads

- **GIVEN** an inspection podcast episode stored before this rule with an `architecture` chapter and a `patterns`
  chapter
- **WHEN** a reader loads its stored script
- **THEN** the script parses, and each chapter keeps its `chapterKind`

#### Scenario: A Scan's script reads as before

- **WHEN** a reader loads the stored script of a Scan's Podcast Episode
- **THEN** the script has no `chapterKind`, and the reader returns what it returned before this change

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

### Requirement: The architecture chapter names the groups in the graph's order

The inspection segment prompt SHALL give every chapter the architecture read's groups in the order the graph lists
them, and SHALL tell the writer of the architecture chapter to name them in that order. That is the order the topic
video shows the groups in, as the inspection-topic-videos capability rules.

#### Scenario: The prompt lists the groups in the graph's order

- **GIVEN** an architecture read whose graph lists the groups api, workers, and data stores in that order, and an
  Inspection with no Inspection Finding to narrate
- **WHEN** the architecture chapter is written
- **THEN** its prompt lists the groups as api, workers, and data stores, and says to name them in that order

### Requirement: The architecture read is background, and no chapter exists for a risk place or code that is fine

Every chapter's prompt SHALL hold the architecture read: its groups, components, edges, risk places, and the
repository modules left out. A finding chapter MAY use it where it explains its Inspection Finding. While any
Inspection Finding is narrated, no chapter SHALL be about the architecture or a risk place alone. A risk place SHALL get
no finding chapter and no Fix Prompt button, and no chapter kind SHALL exist for code that is fine.

#### Scenario: A mechanism reaches into a repository module left out

- **GIVEN** an architecture read whose risk places hold a loop in a picked repository module that calls a query in a
  repository module the module paths leave out, and two Inspection Findings to narrate
- **WHEN** the Podcast Episode is planned and written
- **THEN** it has the two finding chapters and no chapter of its own for that place
- **AND** no heading has a Fix Prompt button for it

#### Scenario: A finding chapter draws on the architecture read

- **GIVEN** an Inspection Finding in the component that the architecture read calls Scheduling Storage
- **WHEN** its chapter is written
- **THEN** its prompt holds the architecture read, and its first part may say which components call Scheduling
  Storage

#### Scenario: A Topic with no risk place

- **GIVEN** an architecture read that returns no risk place
- **WHEN** a chapter is written
- **THEN** its prompt lists no risk place, and the cold open still says what the repository is

### Requirement: A finding chapter has three parts and each part is its own speech clip

A finding chapter's `parts` SHALL be three, in this order: where the Inspection Finding sits in the system, the
problem, and the fix. Each part SHALL be recorded by one speech call, so each part's clip has a known length and a
known start inside its chapter. The architecture chapter SHALL be one part, split into more speech calls only to keep
one call under 8 minutes.

#### Scenario: A finding chapter records three clips

- **WHEN** a finding chapter is recorded
- **THEN** three speech calls are made, in the order where it sits, the problem, and the fix
- **AND** each part's clip has its own length, so each part's start inside the chapter is known

#### Scenario: The problem never comes before where it sits

- **WHEN** a finding chapter's script is stored
- **THEN** its `parts` are where it sits, the problem, and the fix, in that order, and the fix is last

#### Scenario: A five minute architecture chapter is one clip

- **WHEN** an architecture chapter planned at 5 minutes is recorded
- **THEN** one speech call records it

### Requirement: The sign-off says what the narrated Inspection Findings share and counts those left out

The sign-off SHALL be two to four short turns, with the cohost saying the last of them. It SHALL say what the narrated
Inspection Findings share and the one habit that would prevent most of them, give one line to each dismissed
Inspection Finding that the dismissed findings rule names, and say how many more Inspection Findings the inspection
found past the ones the plan gave chapters. No chapter SHALL do this in its place.

#### Scenario: Three findings got no chapter

- **GIVEN** an Inspection with 33 Inspection Findings to narrate and 30 finding chapters
- **WHEN** the sign-off is written
- **THEN** it says that the inspection found 3 more past the most severe ones the podcast episode covered

#### Scenario: Every finding got a chapter

- **GIVEN** an Inspection whose every Inspection Finding to narrate has a chapter
- **WHEN** the sign-off is written
- **THEN** it says no count of findings left out

#### Scenario: The sign-off ties the findings together

- **GIVEN** two narrated Inspection Findings that each read every row a patient ever had
- **WHEN** the last chapter is written
- **THEN** its sign-off says in two to four short turns what the two share and one habit that would prevent most of
  them, and the cohost says the last of them
- **AND** no chapter of its own ties them together

### Requirement: Each podcast episode after the Topic's first opens with what changed

Each inspection podcast episode with comparison counts after its Topic's first SHALL open with the comparison's counts of Inspection
Findings, said in its cold open: fixed, new, still open, and reopened. An Inspection Finding is new if this Inspection
first reported it. A count of zero MAY be left unsaid. The cold open of a Topic's first inspection podcast episode
SHALL say no counts. Whether one is its Topic's first SHALL be counted over the Topic's published inspection podcast
episodes.

#### Scenario: A second podcast episode opens with the counts

- **GIVEN** a Topic with one published inspection podcast episode, and a later Inspection whose comparison counted 3
  fixed, 1 new, 2 still open, and none reopened
- **WHEN** its cold open is written
- **THEN** the cold open says that 3 were fixed, 1 is new, and 2 are still open

#### Scenario: A reopened finding is counted

- **GIVEN** a comparison that set one Inspection Finding to `reopened`
- **WHEN** the cold open is written
- **THEN** the cold open says that 1 was reopened

#### Scenario: A first podcast episode has nothing to compare

- **WHEN** the cold open of a Topic's first inspection podcast episode is written
- **THEN** it says no counts of fixed, new, still open, or reopened findings

#### Scenario: A first Inspection that failed recorded nothing

- **GIVEN** a Topic whose first Inspection failed before its `recording` stage
- **WHEN** the cold open of its second Inspection's Podcast Episode is written
- **THEN** it is the Topic's first inspection podcast episode, and its cold open says no counts

#### Scenario: A removed podcast episode is not counted

- **GIVEN** a Topic whose one inspection podcast episode was removed
- **WHEN** the cold open of its next Inspection's Podcast Episode is written
- **THEN** no published inspection podcast episode comes before it, and its cold open says no counts

#### Scenario: Comparison was skipped

- **WHEN** the report has verified issues but no comparison
- **THEN** describe available coverage without invented changes or counts

### Requirement: A reopened Inspection Finding's chapter says its note

If the comparison set an Inspection Finding to `reopened`, its finding chapter SHALL say the facts of its reopening
note: whether a member marked it fixed or an Inspection confirmed it fixed, and that it is present again at this
Inspection's commit.

#### Scenario: A finding marked fixed is still there

- **GIVEN** an Inspection Finding reopened with the note "marked fixed on 2026-12-03, still present at abc1234"
- **WHEN** its chapter is written
- **THEN** a host says that it was marked fixed on December 3 and is still present

#### Scenario: A fixed finding came back

- **GIVEN** an Inspection Finding reopened with the note "fixed at abc1234, back at def5678"
- **WHEN** its chapter is written
- **THEN** a host says that an earlier Inspection confirmed it fixed and that it is back

### Requirement: Finding chapters are ordered by Carl's rank, then impact, then last seen

`planInspectionPodcastEpisode` SHALL give a finding chapter only to an Inspection Finding whose status after the
comparison is `open` or `reopened`. Tech Stack SHALL follow the permitted Most impact order. Other kinds SHALL order finding chapters by Carl's severity rank, 1 first, then the
unranked ones by `impact`, `high` first and `low` last, then by last seen with the newest first, which is the order of
the Topic's findings list.

#### Scenario: Carl's rank comes first

- **GIVEN** an Inspection Finding of `low` impact that Carl ranked 1 and one of `high` impact that he ranked 2
- **WHEN** the Podcast Episode is planned
- **THEN** the `low` finding's chapter comes first

#### Scenario: A ranked finding comes before an unranked one

- **GIVEN** a ranked Inspection Finding of `low` impact and an unranked one of `high` impact
- **WHEN** the Podcast Episode is planned
- **THEN** the ranked finding's chapter comes first

#### Scenario: Impact orders the unranked findings

- **GIVEN** a new unranked Inspection Finding of `medium` impact and a still open unranked one of `high` impact
- **WHEN** the Podcast Episode is planned
- **THEN** the `high` finding's chapter comes before the `medium` finding's chapter

#### Scenario: A finding that stays reopened is still open

- **GIVEN** an Inspection Finding that an earlier Inspection set to `reopened` and that this Inspection reported again
- **WHEN** the Podcast Episode is planned
- **THEN** it gets a chapter in its place by rank and impact

#### Scenario: A finding left unchecked at the recheck limit is still open

- **GIVEN** a non-Tech Stack Inspection and an `open` Inspection Finding that this Inspection did not report and did not recheck, because the recheck
  calls stopped at their limit
- **WHEN** the Podcast Episode is planned
- **THEN** it gets a chapter in its place by rank and impact

#### Scenario: A fixed finding gets no chapter

- **GIVEN** an Inspection Finding that this Inspection set to `fixed`
- **WHEN** the Podcast Episode is planned
- **THEN** it has no chapter and is counted as fixed in the cold open

### Requirement: A finding chapter's minutes follow its Inspection Finding's impact

`planInspectionPodcastEpisode` SHALL plan a finding chapter at 5 minutes for a `high` Inspection Finding, 3 for a
`medium` one, and 2 for a `low` one. No architecture or patterns chapter SHALL take minutes from a plan with a finding
to narrate, so all 150 minutes go to finding chapters. The architecture chapter of an Inspection with no Inspection
Finding to narrate SHALL be planned at its inspection kind's `architectureMinutes` maximum, 5 minutes for
`performance`.

#### Scenario: A plan's minutes follow the impacts

- **WHEN** a Performance inspection's podcast episode with a `high`, a `medium`, and a `low` finding chapter is planned
- **THEN** its chapters are planned at 5, 3, and 2 minutes, 10 minutes in all

#### Scenario: Nothing to narrate is planned at the architecture minutes

- **GIVEN** a Performance inspection with no Inspection Finding to narrate
- **WHEN** its podcast episode is planned
- **THEN** its one architecture chapter is planned at 5 minutes

### Requirement: An inspection podcast episode stops at 150 minutes or 30 finding chapters

`planInspectionPodcastEpisode` SHALL add no finding chapter that takes the planned Podcast Episode past 150 minutes or
its finding chapters past 30, Carl's top 30 that the Topic's findings list shows first, whichever limit comes first. The 150 minutes
SHALL count the planned chapter minutes and never the theme cues. An Inspection Finding that the limit leaves out SHALL
get no chapter and SHALL be counted in the sign-off.

#### Scenario: Forty findings get thirty chapters

- **GIVEN** an Inspection with 40 Inspection Findings to narrate, each planned at 2 minutes
- **WHEN** the Podcast Episode is planned
- **THEN** the 30 findings first in the chapter order get chapters and the other 10 get none
- **AND** the sign-off counts the other 10

#### Scenario: Thirty high findings fill 150 minutes

- **GIVEN** an Inspection with 31 Inspection Findings to narrate, each of `high` impact
- **WHEN** the Podcast Episode is planned
- **THEN** the first 30 get chapters at 5 minutes each, 150 minutes in all, and the 31st gets none

#### Scenario: The theme cues are outside the 150 minutes

- **GIVEN** a plan whose chapters come to 150 planned minutes
- **WHEN** the Podcast Episode is planned and encoded
- **THEN** the plan keeps every chapter, and the encoded file is longer than its chapters' audio by its theme cues

### Requirement: Length follows the Inspection Findings and is never padded

An inspection podcast episode SHALL have no minimum length. No chapter, part, or turn SHALL be added to reach a length.

#### Scenario: Two findings make a short Podcast Episode

- **GIVEN** an Inspection with two Inspection Findings to narrate
- **WHEN** the Podcast Episode is planned
- **THEN** it has two finding chapters and no other chapter, and is planned at 10 minutes at most

### Requirement: An Inspection with no Inspection Finding to narrate records one architecture chapter

Tech Stack SHALL retain the quiet-week scope chapter. Other full reads with no open or reopened issue and verified architecture SHALL use one architecture chapter describing the available scope, risks and what to keep doing. Limit claims to the inspected scope. When there is no supported chapter, skip the episode.

#### Scenario: Nothing to narrate

- **GIVEN** a Performance or Quality Inspection with no Inspection Finding to narrate
- **WHEN** the Podcast Episode is planned and recorded
- **THEN** it has one architecture chapter, in which the host says that no finding is open, tells how the repository
  is built and its risk places, and says what to keep doing
- **AND** it publishes like any inspection podcast episode

#### Scenario: A risk place is told only if nothing is narrated

- **GIVEN** an architecture read with two risk places and a Performance or Quality Inspection with no Inspection Finding to narrate
- **WHEN** the architecture chapter is written
- **THEN** it tells each risk place, and a turn may say that a place is fine and why

#### Scenario: Architecture is unavailable

- **WHEN** neither issues nor architecture can support a chapter
- **THEN** keep the report available without fabricating audio or a clean result

### Requirement: A dismissed Inspection Finding gets no chapter and at most one line

An Inspection Finding whose status is `dismissed` SHALL get no chapter. If the comparison marked it for a mention,
because this Inspection reported it again and its symbol's lines changed, the sign-off SHALL mention it in one
line. One change of the lines SHALL get one mention, so a later Podcast Episode SHALL NOT mention it again until its
lines change again. Otherwise the Podcast Episode SHALL NOT mention it.

#### Scenario: The code around a dismissed finding did not change

- **GIVEN** a `dismissed` Inspection Finding that this Inspection reported again, whose symbol's lines are the ones
  stored at its dismissal
- **WHEN** the Podcast Episode is written
- **THEN** no turn mentions it

#### Scenario: The code around a dismissed finding changed

- **GIVEN** a `dismissed` Inspection Finding that this Inspection reported again, whose symbol's lines changed after
  its dismissal
- **WHEN** the Podcast Episode is written
- **THEN** one line of the sign-off mentions it, it has no chapter, and its status stays `dismissed`

#### Scenario: One change is mentioned once

- **GIVEN** a `dismissed` Inspection Finding that the last inspection podcast episode mentioned, whose symbol's lines
  have not changed after that mention
- **WHEN** the next Inspection reports it again and its Podcast Episode is written
- **THEN** no turn mentions it

#### Scenario: A second change is mentioned again

- **GIVEN** a `dismissed` Inspection Finding that an earlier inspection podcast episode mentioned
- **WHEN** its symbol's lines change again, an Inspection reports it again, and the Podcast Episode is written
- **THEN** one line of the sign-off mentions it

#### Scenario: A dismissed finding that was not reported

- **GIVEN** a `dismissed` Inspection Finding that this Inspection did not report
- **WHEN** the Podcast Episode is written
- **THEN** no turn mentions it

### Requirement: A finding chapter's turns belong to its planned Inspection Finding

The segment writer SHALL return, with each turn, the component names that it uses, and no file path or symbol name. A
finding chapter's turns SHALL belong to the Inspection Finding that the plan gave the chapter, which code knows and no
turn cites. Code SHALL pass a turn only if each component name is in the architecture read. No model SHALL take part in
the check.

#### Scenario: A turn names components that were read

- **GIVEN** an architecture read that holds Scheduling Storage
- **WHEN** a turn of a finding chapter's draft returns the component name Scheduling Storage
- **THEN** the turn passes the check

#### Scenario: A finding chapter's turn names a component that was not read

- **WHEN** a turn of a finding chapter's draft returns a component name that the architecture read does not hold
- **THEN** the turn fails the check, and the draft fails with it

#### Scenario: A draft whose turns cite no code keeps its chapter

- **GIVEN** a finding chapter for the `readAppointments` Inspection Finding whose drafts name no file and no symbol in
  any turn, as each of its three drafts did on the doubleoevan/inifinichat Topic
- **WHEN** its draft is checked
- **THEN** every turn that names only components the architecture read holds passes
- **AND** the chapter is kept with its three parts, in its planned place

#### Scenario: A turn's citation is never asked for

- **WHEN** an inspection segment prompt is written
- **THEN** it asks for no file path and no symbol name on any turn

### Requirement: A draft with a failing turn is written again twice, and then the failing turn is removed

A draft with a turn that fails the component check SHALL be written again, at most twice. After the third draft each
turn that still fails SHALL be removed. A finding chapter SHALL never be dropped: if one of its three parts has no turn
left, the third draft SHALL fail with a `RejectedScriptError`, and the Podcast Episode and its Inspection SHALL fail.

#### Scenario: A second draft passes

- **WHEN** a finding chapter's first draft has a turn that fails the component check and every turn of its second
  draft passes
- **THEN** the second draft is the chapter, and the Podcast Episode has the chapter

#### Scenario: A failing turn is removed after the third draft

- **GIVEN** a finding chapter whose third draft has one failing turn in its problem part, which has other turns
- **WHEN** the script is stored
- **THEN** that turn is removed, and the chapter is recorded with its three parts and its other turns

#### Scenario: A finding chapter with a part left empty fails the Podcast Episode

- **GIVEN** a finding chapter whose third draft fails in every turn of its fix part
- **WHEN** the chapter is checked
- **THEN** the check throws a `RejectedScriptError`, no script is saved, and the Podcast Episode and its Inspection
  fail
- **AND** no Podcast Episode publishes without that chapter

### Requirement: The architecture chapter is never dropped

The segment writer SHALL return, with each turn of the architecture chapter, the component names that the turn uses,
and code SHALL pass a turn only if each is in the architecture read. The chapter SHALL never be left out for a failed
check. After its third draft each turn that still fails SHALL be removed, and the chapter SHALL be kept with its other
turns. A third draft with no turn left SHALL fail the Podcast Episode.

#### Scenario: The architecture chapter names a component that was not read

- **WHEN** a turn of the architecture chapter's draft returns a component name that the architecture read does not
  hold
- **THEN** the turn fails the component check, and the draft is written again

#### Scenario: A third architecture draft still names an unread component

- **GIVEN** an architecture chapter whose third draft has one turn that names a component the architecture read does
  not hold
- **WHEN** the script is stored
- **THEN** that turn is removed, the architecture chapter is recorded with its other turns, and the Podcast Episode
  publishes with it

### Requirement: The script's chapters map one to one to the planned chapters

Before the script is saved, code SHALL check that its chapters are the plan's chapters in order, each finding chapter
naming its planned `inspectionFindingId`. A script that fails the check SHALL not be saved, and the Podcast Episode
SHALL fail. A chapter whose speech fails for good SHALL fail the Podcast Episode too, so every planned Inspection
Finding publishes with its chapter.

#### Scenario: Two planned findings publish as two chapters in order

- **GIVEN** a plan of the `readAppointments` finding's chapter and then the `migrateAppointments` finding's chapter
- **WHEN** both chapters are written and the script is saved
- **THEN** the check passes, and the stored chapters name the two Inspection Findings in that order

#### Scenario: A missing chapter fails the save

- **GIVEN** a plan of two finding chapters and written chapters that name only the second one's Inspection Finding
- **WHEN** the script is saved
- **THEN** the save throws, no script is stored, and the Podcast Episode fails

#### Scenario: Chapters out of order fail the save

- **GIVEN** a plan of two finding chapters and written chapters that name their Inspection Findings in the other order
- **WHEN** the script is saved
- **THEN** the save throws, and the Podcast Episode fails

#### Scenario: A chapter whose speech fails for good fails the Podcast Episode

- **GIVEN** a planned finding chapter whose speech call fails on every attempt
- **WHEN** the chapters are recorded
- **THEN** the Podcast Episode fails, and it does not publish without that chapter

### Requirement: The segment writer returns each finding chapter's highlight and motion

The segment writer SHALL return, with each finding chapter, the component names and the edges to highlight and a
motion of `flow`, `repeat`, or `none`. Code SHALL check them against the architecture read before the topic video
reads them, so the topic video reads no component name and no edge that the architecture read does not hold. The
pictures drawn from them are the inspection-topic-videos capability's.

#### Scenario: A finding chapter returns its highlight and its motion

- **GIVEN** an architecture read with a worker component, a database component, and an edge from the worker to the
  database
- **WHEN** a finding chapter's draft returns the worker, that edge, and the motion `repeat`
- **THEN** the chapter's highlight holds the worker and that edge, and its motion is `repeat`

#### Scenario: A highlight names a component that was not read

- **WHEN** a finding chapter's draft returns a component name or an edge that the architecture read does not hold
- **THEN** the highlight that the topic video reads for that chapter holds neither

#### Scenario: A narration with no motion

- **WHEN** a finding chapter's draft returns the motion `none`
- **THEN** the chapter's motion is `none`, and its highlight still holds the component names and the edges it returned

### Requirement: Hosts never read a file path, a long identifier, or code aloud

The inspection segment prompt SHALL forbid file paths, identifiers over two words, and code in any turn. The hosts
SHALL name a part of the system in plain words.

#### Scenario: A host names the part, not the file

- **GIVEN** an Inspection Finding in `apps/worker/workflows/runTopicScan.ts`
- **WHEN** its chapter is written
- **THEN** a host calls it by a plain name such as the scan worker, and no turn holds the file's path

### Requirement: A check on every turn refuses text that cannot be read aloud

Code SHALL check every turn of a segment draft. It SHALL refuse a draft in which any turn holds a token with a slash
and a dot, a token with two or more slashes, a dot followed by a file extension from the inspectable list, a camelCase
or snake_case token of over 20 characters, or a backtick.

#### Scenario: A turn holds a path with a file name

- **WHEN** a turn's text holds `orders/list.ts`, a token with a slash and a dot
- **THEN** the draft is refused

#### Scenario: A turn holds a path of folders

- **WHEN** a turn's text holds `src/orders/list`, a token with two slashes
- **THEN** the draft is refused

#### Scenario: A turn holds a file extension

- **WHEN** a turn's text holds `list.ts`
- **THEN** the draft is refused

#### Scenario: One slash between words passes

- **WHEN** a turn's text holds "and/or" or "24/7"
- **THEN** the check accepts the turn

#### Scenario: A turn holds a long identifier

- **WHEN** a turn's text holds `listOrdersWithCustomers`, a camelCase token of 23 characters
- **THEN** the draft is refused

#### Scenario: A turn holds a backtick

- **WHEN** a turn's text holds a backtick
- **THEN** the draft is refused

#### Scenario: Plain words pass

- **WHEN** a turn's text is "the orders list makes one query for every customer"
- **THEN** the check accepts the turn

### Requirement: A refused draft is written again twice

A draft that the check on every turn refuses SHALL be written again, at most twice, by the component check's rule. After
the third draft each turn that is still refused SHALL be removed. A finding chapter SHALL never be dropped: if one of
its three parts has no turn left, the Podcast Episode SHALL fail. The architecture chapter SHALL be kept with its other
turns.

#### Scenario: A second draft is accepted

- **WHEN** a finding chapter's first draft is refused for a backtick and its second draft is accepted
- **THEN** the second draft is the chapter

#### Scenario: A refused turn is removed after the third draft

- **GIVEN** a finding chapter whose third draft has one turn that holds a backtick, in a part that has other turns
- **WHEN** the script is stored
- **THEN** that turn is removed, and the chapter is recorded with its three parts and its other turns

#### Scenario: A finding chapter refused in every turn of one part fails the Podcast Episode

- **GIVEN** a finding chapter whose third draft is refused in every turn of one part
- **WHEN** the chapter is checked
- **THEN** the Podcast Episode fails, and it does not publish without that chapter

#### Scenario: An architecture chapter refused three times keeps its other turns

- **GIVEN** an architecture chapter whose third draft has one turn that holds a backtick
- **WHEN** the script is stored
- **THEN** that turn is removed, and the architecture chapter is recorded with its other turns

### Requirement: Two theme cues play around the chapters and nothing plays under speech

The encode SHALL place the first 6 seconds of `theme-intro.wav` before the first turn and 8 seconds of
`theme-outro.wav` after the last turn, and SHALL join the chapters back to back with no cue between them. Each cue SHALL
be cut from the two existing theme files with fades, and no new audio file SHALL be added. No music SHALL play under any
turn. A Scan's Podcast Episode SHALL keep its own theme mix.

#### Scenario: The first turn follows the opening cue

- **WHEN** an inspection podcast episode is encoded
- **THEN** the first 6 seconds are the opening theme cue alone, and the first turn starts when the cue has ended

#### Scenario: No cue plays between two chapters

- **WHEN** an inspection podcast episode of five chapters is encoded
- **THEN** each chapter's first turn follows the last turn of the chapter before it with no theme cue between them, and
  the podcast episode holds only the opening and closing cues

#### Scenario: The closing cue follows the last turn

- **WHEN** the last turn of an inspection podcast episode ends
- **THEN** 8 seconds of the closing theme cue play, and the Podcast Episode's duration includes them

#### Scenario: A Scan's Podcast Episode keeps the theme under its cold open

- **WHEN** a Scan's Podcast Episode is encoded after this change
- **THEN** its intro plays under its cold open and its outro under its goodbye, as before

### Requirement: The MP3 holds a chapter marker for each chapter

The encode SHALL write one chapter marker into an inspection podcast episode's MP3 for each recorded chapter, with the
chapter's title and the start and end that it has in the encoded audio with its theme cues. The stored chapter times
SHALL equal the markers' times. The file SHALL be normalized and encoded as every Podcast Episode's MP3 is. A Scan's
Podcast Episode SHALL be encoded as before.

#### Scenario: The markers are in the file

- **GIVEN** a published inspection podcast episode of five chapters
- **WHEN** `ffprobe -show_chapters` reads its MP3
- **THEN** it lists five chapters in order, each with its chapter's title, start, and end

#### Scenario: The markers match the stored times

- **WHEN** an inspection podcast episode publishes
- **THEN** each `episode_chapters` row's start and end equal its marker's in the MP3

#### Scenario: Every planned chapter has a marker

- **GIVEN** a plan of five finding chapters
- **WHEN** the Podcast Episode is encoded
- **THEN** the MP3 has five markers, one for each planned chapter in the plan's order

#### Scenario: A Scan's MP3 is unchanged

- **WHEN** a Scan's Podcast Episode is encoded after this change
- **THEN** ffmpeg gets the arguments it got before this change

### Requirement: A chapter's time holds the theme cue after it

A chapter's time in an inspection podcast episode SHALL run from its first turn to the next chapter's first turn, so
the theme cue after a chapter is inside that chapter's time. The opening theme cue SHALL be before the first chapter's
time.

#### Scenario: The cue after a chapter is inside it

- **GIVEN** an inspection podcast episode whose second chapter's first turn starts 1.5 seconds after the first
  chapter's last turn ends
- **WHEN** it is encoded
- **THEN** the first chapter's marker ends where the second chapter's marker starts, at the second chapter's first turn

#### Scenario: The first chapter starts after the opening cue

- **WHEN** an inspection podcast episode is encoded
- **THEN** its first chapter's marker starts at its first turn, 6 seconds in

### Requirement: The transcript holds the same chapters as the audio

An inspection podcast episode's transcript SHALL have one headed block for each recorded chapter, in the audio's order,
with the chapter's title as its heading. Each chapter's block SHALL hold its chapter position, and a finding chapter's
block SHALL hold its `inspectionFindingId`. Both fields SHALL be optional in the contract.

#### Scenario: The transcript matches the markers

- **GIVEN** a published inspection podcast episode whose MP3 has five chapter markers
- **WHEN** its transcript is read
- **THEN** it has five headed blocks with the markers' titles, in the markers' order

#### Scenario: A finding chapter's block names its Inspection Finding

- **WHEN** the transcript of an inspection podcast episode is read
- **THEN** each finding chapter's block holds its chapter position and its `inspectionFindingId`
- **AND** an architecture chapter's block holds a chapter position and no `inspectionFindingId`

### Requirement: An actionable chapter has a Fix Prompt button beside its heading

A finding chapter is actionable if its Inspection Finding's status is `open` or `reopened` at the page read. For
whoever passes `fixPrompt:read` on the Topic, the transcript SHALL show a Fix Prompt button beside each actionable
chapter's heading, drawn by the optional `HeadingAction` element of `PodcastEpisodeTranscriptElements` on web and
mobile. The button SHALL open the Fix Prompt dialog for that chapter's Inspection Finding.

#### Scenario: A member reads the transcript on the web

- **GIVEN** a user who passes `fixPrompt:read` on the Topic, and a finding chapter whose Inspection Finding is `open`
- **WHEN** the user opens the podcast episode page on the web
- **THEN** the chapter's transcript heading has a Fix Prompt button beside it, and pressing it opens the Fix Prompt
  dialog for that Inspection Finding

#### Scenario: A member reads the transcript in the app

- **GIVEN** the same user and chapter
- **WHEN** the user opens the podcast episode screen in the mobile app
- **THEN** the chapter's transcript heading has the same Fix Prompt button, and pressing it opens the Fix Prompt
  dialog's sheet

#### Scenario: A visitor sees no button

- **WHEN** a visitor opens the podcast episode page of a public inspection Topic
- **THEN** no transcript heading has a Fix Prompt button, and the visitor's shared page read holds no member-only field

#### Scenario: A non-member sees no button

- **GIVEN** a user who subscribes to a public inspection Topic and does not pass `fixPrompt:read` on it
- **WHEN** the user opens the podcast episode page
- **THEN** no transcript heading has a Fix Prompt button

#### Scenario: A member sees the button after the owner leaves the Enterprise plan

- **GIVEN** a user who passes `fixPrompt:read` on a Topic whose owner left the Enterprise plan
- **WHEN** the user opens the podcast episode page
- **THEN** each actionable chapter's heading still has its Fix Prompt button

### Requirement: Only a chapter with something to fix has a Fix Prompt button

A chapter that names no Inspection Finding, such as the architecture chapter, and a finding chapter whose Inspection
Finding's status is `fixedUnverified`, `fixed`, or `dismissed` SHALL show no Fix Prompt button to anyone.

#### Scenario: The architecture chapter

- **GIVEN** the Podcast Episode of an Inspection with no Inspection Finding to narrate
- **WHEN** a user who passes `fixPrompt:read` on the Topic reads the transcript
- **THEN** the architecture chapter's heading has no Fix Prompt button

#### Scenario: A finding marked fixed after the publish

- **GIVEN** a finding chapter whose Inspection Finding was `open` when the Podcast Episode published
- **WHEN** a user who passes `inspectionFinding:update` marks the finding fixed and the page is read again
- **THEN** the chapter's heading has no Fix Prompt button

#### Scenario: A reopened finding

- **GIVEN** a finding chapter whose Inspection Finding is `reopened`
- **WHEN** a user who passes `fixPrompt:read` on the Topic reads the transcript
- **THEN** the chapter's heading has a Fix Prompt button

### Requirement: Each finding chapter links its lines on GitHub at the pinned commit SHA

A finding chapter's `source_url` SHALL be the GitHub permalink, at the Inspection's commit SHA, of the lines that its
code still shows, at most 15 of its Inspection Finding's lines, as the inspection-topic-videos capability rules. A
chapter that names no Inspection Finding SHALL store an empty `source_url`, so no chapter links the whole repository. A
finding chapter's row on the podcast episode page and its transcript heading SHALL link the permalink, on web and
mobile.

#### Scenario: A finding chapter's link

- **GIVEN** an Inspection of `acme/shop` and an Inspection Finding at lines 40 to 52 of `src/orders/list.ts`
- **WHEN** its chapter is stored
- **THEN** the chapter's `source_url` is `https://github.com/acme/shop/blob/<commit SHA>/src/orders/list.ts#L40-L52`,
  where `<commit SHA>` is the Inspection's commit SHA

#### Scenario: A long finding links the lines its code still shows

- **GIVEN** an Inspection Finding at lines 120 to 180 of `src/orders/export.ts` whose code still shows lines 143 to 157
- **WHEN** its chapter is stored
- **THEN** the chapter's `source_url` ends in `src/orders/export.ts#L143-L157`

#### Scenario: A focus line near the range's start links the shifted window

- **GIVEN** an Inspection Finding at lines 120 to 180 of `src/orders/export.ts` whose `focusLine` is 122, so its code
  still shows lines 120 to 134
- **WHEN** its chapter is stored
- **THEN** the chapter's `source_url` ends in `src/orders/export.ts#L120-L134`

#### Scenario: The row and the transcript heading link the same lines

- **WHEN** a user or a visitor who may view the podcast episode page opens it
- **THEN** each finding chapter's row and its transcript heading link the chapter's `source_url`

#### Scenario: The link does not move with the default branch

- **GIVEN** a published inspection podcast episode
- **WHEN** the repository's default branch gets new commits
- **THEN** each chapter's link still names the Inspection's commit SHA

#### Scenario: The architecture chapter links nothing

- **GIVEN** an Inspection of `acme/shop` with no Inspection Finding to narrate
- **WHEN** the architecture chapter is stored and a user opens the podcast episode page
- **THEN** its `source_url` is empty, and its row, its preview, and the chapters file show no link for it

#### Scenario: A listener opens the code from the app

- **WHEN** a user presses a finding chapter's link on the mobile podcast episode screen
- **THEN** GitHub opens at the lines that the chapter's `source_url` names, at the pinned commit SHA

### Requirement: The podcast cutoffs never shorten or skip an inspection podcast episode

An eligible inspection recording SHALL ignore the fullPodcastEpisodes and podcastEpisodes monthly cutoffs. Its approved media allowance covers whole planned chapters. This rule leaves pauses, recording failures and skipped media independent of the report.

#### Scenario: An owner past the podcast cutoffs

- **GIVEN** an owner on the Enterprise plan whose monthly spend passes 85 percent of the monthly budget while an
  Inspection is under way
- **WHEN** the Inspection reaches its `recording` stage
- **THEN** its Podcast Episode is recorded whole, with every planned chapter

#### Scenario: The owner's Scan still goes short

- **GIVEN** an owner on the Enterprise plan whose monthly spend is 72 percent of the monthly budget
- **WHEN** a Scan of another of the owner's Topics succeeds
- **THEN** that Scan's Podcast Episode is short, as the `fullPodcastEpisodes` cutoff rules

### Requirement: An inspection podcast episode's script is given no Comment and its chapters take no rating

An inspection podcast episode's script SHALL be given no Comment. A chapter of an inspection podcast episode SHALL take
no rating, on web and mobile. That an inspection Topic's podcast is always on, with no podcast switch and no sharing of
a Comment with the podcast, is the repository-inspections capability's rule.

#### Scenario: No Comment reaches the script

- **GIVEN** an inspection Topic with Comments on it and on its podcast episodes
- **WHEN** the script of its next inspection podcast episode is written
- **THEN** no script prompt holds a Comment

#### Scenario: A chapter has no thumbs

- **WHEN** a user who may rate a Topic's Findings opens an inspection podcast episode in the player
- **THEN** no chapter offers thumbs, on web or mobile, and a rating sent for one of its chapters is refused

### Requirement: The chapters table's totals row counts an inspection podcast episode's findings

The totals row of the chapters table on an inspection podcast episode's page SHALL count its chapters, its chapters'
total length, and its finding chapters as findings, where a Scan's Podcast Episode counts sources.

#### Scenario: The table totals its chapters and its findings

- **WHEN** the page shows an inspection podcast episode with three finding chapters
- **THEN** the table's last row reads "3 chapters", the chapters' total length, and "3 findings"

#### Scenario: A Scan's totals row still counts sources

- **WHEN** the page shows a Scan's Podcast Episode with twelve chapters from five hosts
- **THEN** the table's last row reads "12 chapters", the chapters' total length, and "5 sources"

### Requirement: An inspection podcast episode is removed like any Podcast Episode, and its Inspection Findings stay

An inspection podcast episode SHALL be removed by the rule of any Podcast Episode, which the podcast-episode-rendering
capability states. Removing it SHALL change no Inspection Finding.

#### Scenario: An owner removes an inspection podcast episode

- **WHEN** an inspection Topic's owner removes its published inspection podcast episode
- **THEN** the Podcast Episode leaves the player, the episodes card, and every feed of the Topic, as any removed
  Podcast Episode does
- **AND** each Inspection Finding it narrated keeps its status and stays in the Topic's findings list
- **AND** the popup of each `open` or `reopened` one still shows its Fix Prompt to whoever passes `fixPrompt:read`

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

### Requirement: Quality episodes explain what to change and what to keep

Carl and Vienna SHALL cover the top fixes in Quality rank order in the podcast and film. Open incremental episodes with changes since the last success. Use authorized product facts to explain consequences. Include one verified pattern worth keeping in an existing segment, with its pinned file cited in chapter text and on screen. Avoid spoken paths and padding.

#### Scenario: A quiet month

- **WHEN** a changed commit has no material new fixes
- **THEN** produce a short update with the cited pattern, without replaying old issues to fill time

#### Scenario: No supported example

- **WHEN** no pattern has evidence the audience may see
- **THEN** state the evidence limitation and never fabricate praise or expose excluded files

#### Scenario: A private recording

- **WHEN** an audience cannot see a product fact
- **THEN** omit it from the script, captions, diagrams and film

### Requirement: The scheduled story follows permitted product impact

Carl and Vienna SHALL use the permitted Most impact list, verified uses and product facts to cover top features and replacement evidence. Omit security Repository Memories and location details from public scripts, transcripts and chapters. Preserve chapter checks and recording limits.

#### Scenario: Quiet week

- **WHEN** a Tech Stack Inspection has no eligible actions from this read, even if an earlier issue remains open at the recheck limit
- **THEN** use one short chapter explaining the checked scope with no repeated recommendations or padding

#### Scenario: Restricted evidence

- **WHEN** a security Takeaway includes a unique marker
- **THEN** exclude it from public inputs and every released version

### Requirement: The opening line names the show, type and repository

Carl SHALL open the first chapter with “This is Health Code, the CarlNotes <inspection type> podcast for <repository name>.” Use the spoken repository name without the GitHub owner.

#### Scenario: Code Quality for Axios

- **WHEN** the first chapter opens for the Axios repository
- **THEN** Carl says “This is Health Code, the CarlNotes Code Quality podcast for Axios.”

### Requirement: Security episodes explain what to fix without attack detail

Carl and Vienna SHALL cover the top Security fixes in Security rank order in the podcast episode and film, through the
existing recording, chapter checks and limits. Explain who could reach each weakness and what the fix changes. The
script SHALL never hold a working exploit, payload, attack steps or a credential value.

#### Scenario: A quiet week

- **WHEN** a Security inspection finds no new or reopened issues
- **THEN** record one short chapter about what Carl checked, without replaying old issues to fill time

#### Scenario: An incremental episode

- **WHEN** issues were fixed and others remain open
- **THEN** open with what changed since the last success and keep chapter links for narrated issues

### Requirement: Security episodes and films follow private playback

A Security podcast episode, its transcript, chapters and film SHALL follow the existing playback rules for a private or
invite-only Topic: authorization on each request, no public feed entry, no anonymous media URL, no share image and no
home card or featuring.

#### Scenario: A member plays the film

- **WHEN** a member of the Security Topic plays its film
- **THEN** the media loads through an authorized request and the response is not cached for anyone else

#### Scenario: A copied media URL

- **WHEN** a signed-out visitor opens a copied Security media URL
- **THEN** return the same response as for missing media

### Requirement: Security code stills redact only secret values

A code still in a Security film SHALL replace each secret value in its lines, such as a key, token or password, with
its redacted form. It SHALL otherwise show the code exactly as another kind's code still does.

#### Scenario: A code still of a committed key

- **WHEN** a chapter shows the lines of a `hardcodedSecret` issue
- **THEN** the frame shows the redacted value and no frame, caption or stored image holds the key

#### Scenario: A code still of an injection

- **WHEN** a chapter shows the lines of a `queryInjection` issue
- **THEN** the frame shows those lines unchanged, except for any secret value in them

### Requirement: Performance episodes explain AI guardrails and Worker reliability

The outline and segments SHALL use each planned Inspection Finding’s subject, verified mechanism, affected operation and proposed measurement. Carl and Vienna SHALL explain both subjects when both have planned chapters. Keep the existing rank, chapter links, time limits, script checks, language rules and publication permissions. Use field notes only as background.

#### Scenario: Both subjects have verified issues

- **WHEN** the plan includes an unbounded model fan-out and a long job sharing a worker
- **THEN** the outline gives each an effect-based title in its planned position and retains its Inspection Finding id
- **AND** Carl explains why calls grow or which work competes for capacity
- **AND** Vienna asks what protection already exists, how much the problem matters and which measurement would verify a fix

#### Scenario: A deploy interrupts work that resumes

- **WHEN** the evidence shows shared restarts and a checkpoint that preserves completed calls
- **THEN** the hosts distinguish an interruption from losing all progress
- **AND** they make no claim about actual delays, spend or outages without supplied evidence

#### Scenario: Coverage or chapter space is absent

- **WHEN** either subject is uninspected, has no eligible chapter or falls beyond the existing chapter or time limit
- **THEN** the outline adds no invented issue or extra chapter and gives no clean bill of health for missing coverage
- **AND** a quiet or architecture-only episode follows the existing fallback and explains relevant limits in plain language

#### Scenario: Only safe spoken evidence reaches the episode

- **WHEN** a verified issue cites configuration or provider options
- **THEN** the outline and dialogue describe the consequence without reading out raw identifiers, configuration values, private prompts or credentials
- **AND** the planned chapter still links to the correct authorized issue

### Requirement: A platform-paid script is written by the kind's default model

An inspection podcast episode's outline and chapter calls SHALL read the verified Inspection Findings, the architecture
read, the field notes, and the Takeaways from the repository Journal that the reader may see through the
`inspection-podcast-episode-*` prompts. On an Inspection that CarlNotes pays for, they SHALL run on the kind's default
model, whatever model the Topic chose. With the default gate met and no override, Claude Opus 5.6 writes the script at high effort, and each call's spend row SHALL hold that model's prices.

#### Scenario: A Performance inspection's script is written on code-inspection-model

- **GIVEN** a platform Performance Inspection with an explicit Fable default override and the released Astra selected for the Topic
- **WHEN** the outline or a chapter of its podcast episode is written
- **THEN** the call goes through LiteLLM to `code-inspection-model`, and no script call names `score-model` or an
  OpenAI route
- **AND** its spend row holds `code-inspection-model`'s prices and the cost at them

#### Scenario: The script reads the repository Journal's Takeaways

- **GIVEN** a Topic whose repository Journal holds a Takeaway that the reader may see
- **WHEN** its Inspection's podcast episode outline is written, on the kind's default model or on an owner's own key
- **THEN** the call's prompt holds the Takeaway beside the field notes

#### Scenario: A Security inspection's script is written on Claude Opus

- **WHEN** a platform-paid Security Inspection's podcast episode is written
- **THEN** every script call names `health-inspection-standard-full`, which the proxy runs on Claude Opus 5.6 with existing Opus recovery

#### Scenario: Opus becomes the default for all three eligible kinds

- **WHEN** the model comparison selects Opus and a platform-funded Performance, Quality or Tech Stack Topic explicitly uses Fable for its finding pass
- **THEN** `health-inspection-standard-full` serves the outline and chapters on Opus 5.6 and the script charges use the actual serving prices
- **AND** a connected provider continues using its own writer

### Requirement: An own key writes the script on the customer's model

On an owner's own model key, an inspection podcast episode's script calls SHALL run on the customer's provider and
model, SHALL stay recorded against their Inspection at the grant's rates, and SHALL cost the platform nothing.

#### Scenario: An own key writes the script on the customer's model

- **GIVEN** a Quality Inspection on an owner's OpenAI key with a verified Astra grant
- **WHEN** a chapter of its podcast episode is written
- **THEN** the call goes to the owner's OpenAI provider on the Astra version in the customer grant, never to the proxy's aliases
- **AND** its spend row holds the grant's rates, and the platform charges nothing for it
- **AND** the default change preserves each verified customer grant, including GPT-6.2 Astra

### Requirement: The default estimate prices the script at the model that writes it

An inspection kind’s default estimate SHALL price its script separately at the kind’s default platform model rate even when the owner chooses another reader. Apply the script ratio once. Preserve customer-provider routing and use the actual serving cost for settlement. Use measured script usage separately from discovery and decision usage. The examples use the reference charges in `inspectionKinds.ts` and the measured cache mix.

#### Scenario: The chosen model does not scale the script

- **WHEN** an owner chooses GPT-6.2 Sol for a first Performance Inspection of 1,000,000 bytes
- **THEN** the estimate is 2,006 cents with a Fable writer and 1,749 cents with an Opus writer
- **AND** the script portion falls from 515 to 257.5 cents before rounding the combined estimate

#### Scenario: Security's script is priced at Claude Opus

- **WHEN** a first Security Inspection of 1,000,000 bytes is estimated
- **THEN** the estimate rounds up to 608 cents, including 4.5 cents for the script, even with a Fable override

#### Scenario: Tech Stack's script keeps Claude Fable 5.2's price

- **WHEN** an owner chooses GPT-6.2 Sol for a first Tech Stack Inspection with a Fable writer
- **THEN** include the 2-cent script in the fixed estimate and apply the 500-cent minimum once

#### Scenario: The new default is used only where appropriate

- **WHEN** a comparable platform read has identifiable Fable outline or chapter charges and Opus is the new writer
- **THEN** reprice those charges at the Opus script ratio and preserve the reader, narration and video costs

#### Scenario: A Tech Stack script follows its new default

- **WHEN** a first Opus-default Tech Stack quote has a 500-cent floor
- **THEN** include one cent for the Opus script and quote 500 cents for either an Opus or a Fable reader

### Requirement: A published Inspection can record one episode independently

After publication, eligible media SHALL use one child workflow and at most one non-short inspection Podcast Episode tied to the Inspection and no Scan. Recording, publishing or film failures SHALL leave findings, coverage and success unchanged. No failed Inspection starts media.

#### Scenario: A normal recording

- **WHEN** a report publishes and recording succeeds
- **THEN** publish one episode of kind inspection linked to that Inspection with no Scan

#### Scenario: A recording retry

- **WHEN** an episode row already exists
- **THEN** resume on that row without creating another episode

#### Scenario: No usable report

- **WHEN** an Inspection fails before publication
- **THEN** record no episode

#### Scenario: A chapter fails

- **WHEN** a chapter exhausts recording retries
- **THEN** fail only the recording and leave the Inspection succeeded

#### Scenario: A Scan records

- **WHEN** a Scan produces an episode
- **THEN** keep its existing kind and workflow

### Requirement: A deleted podcast episode ends the rendering stage

An Inspection's `rendering` stage SHALL ask for its topic video's status every two minutes, for up to the longest a
render runs, until the topic video is ready or failed or its podcast episode is deleted.

#### Scenario: An account close deletes the podcast episode during its render

- **GIVEN** an Inspection at its `rendering` stage whose topic video is still rendering
- **WHEN** an account close deletes its podcast episode
- **THEN** the next status read ends the stage, and the workflow stops reading instead of reading for up to 30 hours

### Requirement: An inspection podcast episode bills whoever its Inspection bills

Every script call and speech call of an inspection podcast episode that runs on the platform's models SHALL use the
LiteLLM virtual key of the user that its Inspection bills. Its cost SHALL be written to the Podcast Episode's `cost`
with that user as the billed user: whoever started the Inspection on the platform's models, and the Topic's owner for a
scheduled Inspection or one on the owner's own key.

#### Scenario: A member's manual Inspection bills the member

- **GIVEN** a user who is not an inspection Topic's owner and passes `inspection:start` on it
- **WHEN** that user starts an Inspection on the platform's models and its Podcast Episode is recorded
- **THEN** the Podcast Episode's cost counts toward that user's monthly spend and none of it toward the owner's

#### Scenario: A scheduled Inspection bills the owner

- **WHEN** the sweep starts a scheduled Inspection and its Podcast Episode is recorded
- **THEN** the Podcast Episode's billed user is the Topic's owner

#### Scenario: An Inspection on the owner's own key

- **WHEN** a member starts an Inspection on the owner's own key and its Podcast Episode is recorded
- **THEN** the Podcast Episode's billed user is the Topic's owner

#### Scenario: Work after the Topic got a new owner

- **WHEN** work on the Podcast Episode of an earlier Inspection starts after a takeover
- **THEN** it bills the Topic's new owner, as the `repository-inspections` capability states
