## ADDED Requirements

### Requirement: Every owner-billed film cost has a dated spend row

Each positive amount added to a film's owner cost SHALL have one matching `spends` row with its kind, amount, billed Podcast Episode owner, Podcast Episode, and time incurred. The film update and spend row SHALL succeed together. The film's running owner cost SHALL still serve display and the Reaper's zero-cost check.

#### Scenario: The first render and later work have separate charges

- **WHEN** the owner pays for the first render, a replacement render, a bookend rebuild, the film image, a chapter image, a picture animation, or its planning call
- **THEN** each charge has one dated row for the same owner and Podcast Episode, and each increases the film total by the amount on its row

#### Scenario: A competing update already published the replacement

- **GIVEN** a replacement render has already published and recorded its owner charge
- **WHEN** the same publication is retried and the film no longer matches the update
- **THEN** both the film total and the number of spend rows keep their previous values

#### Scenario: Recording the owner charge fails

- **WHEN** a film update would add an owner charge and its spend row fails to save
- **THEN** the transaction rolls back the film update and the failure reaches the caller

#### Scenario: The platform pays for one part of an owner's film

- **WHEN** the platform pays for a picture animation and the owner pays for the film render
- **THEN** the animation has its platform spend row and the render has its owner spend row
- **AND** the film total increases only by the render charge
