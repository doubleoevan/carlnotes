# Spec Delta

## MODIFIED Requirements

### Requirement: A chapter has a reusable validated video scene plan

Each Finding chapter SHALL persist an episode-owned plan with its approved inventory, reviewed animation file hashes,
selected regions and effects, camera moves and frame intervals. Data from an article SHALL NOT supply executable content
or file paths. A retry SHALL reuse the original plan if the chapter's approved inventory has not changed. If it has, the
retry SHALL plan the chapter again from the currently approved inventory, SHALL save that plan in place of the original
and SHALL NOT make a second vision request. A removed asset SHALL prevent publication of its prior animation.

#### Scenario: A retry encounters a missing picture or animation

- **WHEN** the persisted plan requires an approved picture or animation clip which is no longer available, such as a
  picture of a Finding that a Scan deleted during the render
- **THEN** the retry plans that chapter again from the pictures approved now, and the film finishes
- **AND** the chapter shows neither the missing picture nor its animation
- **AND** an existing ready film remains available until the replacement is published
