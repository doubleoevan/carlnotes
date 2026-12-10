# Spec Delta

## MODIFIED Requirements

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

### Requirement: An Inspection with no Inspection Finding to narrate records one architecture chapter

Tech Stack SHALL use one short scope chapter in a quiet week. The following architecture-only fallback covers other kinds’ full reads. If an Inspection leaves no `open` or `reopened` Inspection Finding, `planInspectionPodcastEpisode` SHALL plan one
architecture chapter, because a Podcast Episode records at least one chapter. In it the host SHALL say that the
inspection found nothing to fix, tell how the repository is built and its risk places, and say what to keep doing.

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

## ADDED Requirements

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
