## MODIFIED Requirements

### Requirement: Free-plan spend is the UTC day's spend billed to free users

Free-plan spend SHALL sum each user-billed cost in the day's spend report since midnight UTC, including `spends` rows, for users whose current plan is free and whose current role is not admin. Rows with no user SHALL count only as platform spend. An eligible owner's film charge SHALL count once as Podcast Episode spend on the UTC day incurred. Pre-release film cost SHALL count on the film's UTC creation day.

#### Scenario: A paid user's spend does not count

- **GIVEN** a free user who spent 30 dollars today and a paid user who spent 200 dollars today
- **WHEN** the free-plan spend is read
- **THEN** it is 30 dollars

#### Scenario: An admin's spend does not count

- **GIVEN** an admin on the free plan who spent 80 dollars today
- **WHEN** the free-plan spend is read
- **THEN** the admin's 80 dollars are left out

#### Scenario: Yesterday's spend does not count

- **GIVEN** a free user who spent 120 dollars before midnight UTC and nothing since
- **WHEN** the free-plan spend is read after midnight UTC
- **THEN** it is zero

#### Scenario: The platform's spend does not count

- **GIVEN** a day on which the film backfill's renders cost the platform 40 dollars and free users spent 30 dollars
- **WHEN** the free-plan spend is read
- **THEN** it is 30 dollars

#### Scenario: A free user's url fetch counts

- **GIVEN** a free user whose url attachment's fetch was recorded today
- **WHEN** the free-plan spend is read
- **THEN** it includes that fetch's cost

#### Scenario: Charges on the same film fall on different UTC days

- **GIVEN** a free, non-admin owner's October film incurs a $1 rebuild on November 12 at 23:59 UTC and a $2 film image on November 13 at 00:00 UTC
- **WHEN** the free-plan spend is read just after midnight on November 13
- **THEN** this film contributes $2 to the day, and both charges contribute $3 to the owner's November spend

#### Scenario: A film made on release day contributes both portions once

- **GIVEN** a free, non-admin owner's film cost $4 before release and a $1 rebuild is billed after release on the same UTC day
- **WHEN** the free-plan spend is read later that day
- **THEN** the film contributes $5
