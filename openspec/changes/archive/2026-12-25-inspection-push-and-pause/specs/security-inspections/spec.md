## MODIFIED Requirements

### Requirement: Security schedules from the plan matrix

Security SHALL run monthly on Enterprise and weekly on Growth and Scale until its owner or an editor picks another
frequency. A Scale Topic, or an admin's, whose repository has the GitHub App MAY pick On push, which starts Security
inspections on every push to the default branch, using the existing push debounce. Security SHALL offer the same
frequency choice as every other kind, and a new Security Topic SHALL start at its plan's frequency.

#### Scenario: Scale with the GitHub App

- **GIVEN** a Scale Security Topic whose repository has the GitHub App
- **THEN** it runs weekly on its scheduled weekday and time until an editor picks On push, and once saved On push a
  push to its default branch starts one Security inspection after the existing debounce

#### Scenario: Scale without the GitHub App

- **WHEN** a Scale Security Topic reads a public URL
- **THEN** run weekly on its scheduled weekday and time

#### Scenario: A Scale Security Topic switches to monthly

- **GIVEN** a Scale Security Topic with the GitHub App that starts on a push
- **WHEN** its owner picks Monthly and saves
- **THEN** a push starts no Security inspection, and it runs on its monthly slot

#### Scenario: A new Growth Security Topic

- **WHEN** an owner on Growth opens the new inspection dialog for Security
- **THEN** it starts Weekly and offers Monthly, and a create with no choice keeps the plan's frequency
