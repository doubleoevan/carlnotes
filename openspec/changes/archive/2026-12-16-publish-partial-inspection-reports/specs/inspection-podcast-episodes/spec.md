# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: An Inspection records one inspection podcast episode for its Topic

**Reason**: A published report can exist without an episode.

**Migration**: Use “A published Inspection can record one episode independently”.
