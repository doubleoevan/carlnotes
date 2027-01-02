# Spec Delta

## MODIFIED Requirements

### Requirement: A recorded Podcast Episode's film renders in full and bills its owner

A film's first render SHALL start for every Podcast Episode that publishes, whatever its owner's monthly spend. The
Podcast Episodes cutoff is checked when a Scan's Podcast Episode is planned. An inspection podcast episode reads no
podcast cutoff, because its Inspection's reservation holds 1,500 cents for the podcast episode and the topic video from
its start, as `spend-reservations` rules. The render and each rebuild SHALL add their cost to the monthly spend of the
user that the Podcast Episode bills, or of the Topic's owner if somebody took the Topic over after the episode. A
rebuild for a new image SHALL NOT start once that user has passed the spend cutoff that stops new Podcast Episodes, and
the film that plays now SHALL stay.

#### Scenario: A film renders past the spend cutoff

- **GIVEN** an owner whose Podcast Episode's own cost took them past the podcast episode spend cutoff
- **WHEN** the Podcast Episode publishes
- **THEN** its film renders in full, and the render's cost counts in that owner's monthly spend

#### Scenario: A rebuild past the spend cutoff keeps the film

- **GIVEN** a ready film and an owner past the podcast episode spend cutoff
- **WHEN** an editor regenerates the film's image
- **THEN** no rebuild starts, and the film that plays now stays

#### Scenario: An inspection's topic video renders past the spend cutoff

- **GIVEN** an owner past the podcast episode spend cutoff whose Inspection started, so its reservation holds 300
  cents for its podcast episode and topic video
- **WHEN** the Inspection's podcast episode publishes
- **THEN** its topic video renders in full, and the render's cost counts in that owner's monthly spend

#### Scenario: A teammate's Inspection

- **GIVEN** an Inspection that a teammate started on the platform's models
- **WHEN** the film of its podcast episode renders or is built again
- **THEN** the cost counts in the teammate's monthly spend, and the teammate's cutoff decides about the rebuild

#### Scenario: A film after a takeover

- **WHEN** a film of an episode from before a takeover is built again
- **THEN** the cost and the cutoff are those of the Topic's new owner
