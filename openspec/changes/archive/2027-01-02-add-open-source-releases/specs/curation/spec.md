# Spec Delta

## MODIFIED Requirements

### Requirement: A scan prunes the topic to its max results, sparing bookmarked and rated Findings
After a scan writes its Findings, a scan SHALL keep only the topic's top `max_results` Findings by relevance score and
delete the rest, except Findings a user bookmarked or rated, which are never pruned. Each deleted Finding that
holds a reviewed context hash SHALL leave a `filtered_findings` row, as the requirement on filtered Findings states,
and its Resource SHALL be kept. A Finding is
spared if a user with access bookmarked it or if it has a rating. A view SHALL NOT spare a Finding: opening one is
incidental, and sparing every opened Finding would leave an actively read topic unable to prune at all. User feedback
SHALL NOT be read here either, since feedback stays record-only and never reaches the ranking path. A lowered
`max_results` takes effect at the next scan; editing the value never deletes rows on its own. A raised `max_results`
takes effect at the next scan too, which fills the open places from new pages and from the best pages filtered before.

Sparing a rating alongside a bookmark matters because a re-score can lower a Finding's relevance score. Without it,
editing a topic's prompt would silently delete the rating attached to whatever the new context scores lower.

A Finding SHALL also be spared if it has a Comment, so a re-score never deletes what a person wrote. A Reaction SHALL
NOT spare a Finding, because its author is not shown and the Topic's owner cannot remove it. A Comment from an author
under an admin block, or in a block with the Topic's owner, SHALL NOT spare a Finding.

A Finding SHALL also be spared while a public Skill Topic follows the package that is stored with it. Once that Skill is
deleted or no longer public, the Finding counts like any other from the next scan.

#### Scenario: The prune keeps the top of the ranking
- **WHEN** a scan finishes on a topic with more Findings nobody bookmarked or rated than its `max_results`
- **THEN** only the top `max_results` by relevance score remain, plus every bookmarked or rated Finding

#### Scenario: Editing max results does not delete rows
- **WHEN** an owner lowers a topic's `max_results`
- **THEN** no Finding is deleted until the topic's next scan prunes to the new value

#### Scenario: A re-score that lowers a score keeps a rated Finding
- **WHEN** an edited topic context re-scores a rated Finding below its topic's `max_results` cut
- **THEN** the Finding remains with its updated score and explanation, and its rating is intact

#### Scenario: Being read does not spare a Finding from the limit
- **WHEN** an unrated, unbookmarked Finding the user has opened falls past the topic's `max_results` cut
- **THEN** it is pruned like any other, so reading a topic never stops it pruning

#### Scenario: A Finding with a Comment is spared
- **WHEN** a Finding that holds a Comment falls past the topic's `max_results` cut
- **THEN** the Finding and its Comment remain

#### Scenario: A Reaction does not spare a Finding
- **WHEN** a Finding that holds Reactions and no Comment falls past the topic's `max_results` cut
- **THEN** it is pruned, and its Reactions are deleted with it

#### Scenario: Deleting the Comment lets the Finding prune
- **WHEN** a Topic's owner deletes the one Comment on a Finding past the cut
- **THEN** the next scan prunes that Finding

#### Scenario: A removed Finding leaves a filtered row
- **WHEN** a scan's filter deletes a Finding past the topic's `max_results` cut
- **THEN** a `filtered_findings` row for its Topic and Resource is written in the same transaction, and the Resource
  stays

#### Scenario: A raised max results fills at the next scan
- **WHEN** an owner raises a topic's `max_results` and the topic's next scan rediscovers pages filtered before
- **THEN** the best of those pages are judged again, one for each open place, and no Finding is written before that scan

#### Scenario: A Finding whose package has a Skill is spared
- **GIVEN** a topic whose `max_results` of 20 is full and five more Findings whose packages have a public Skill Topic
- **WHEN** a scan prunes the topic
- **THEN** all 25 remain, and the five take none of the 20 places

#### Scenario: The Skill of a spared Finding is deleted
- **WHEN** the Skill Topic that spared a Finding is deleted or made private
- **THEN** the next scan ranks that Finding with the others and prunes it if it falls past the cut
