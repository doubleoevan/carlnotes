# Spec Delta

## MODIFIED Requirements

### Requirement: The profile and Team pages end with a Visitors line

The profile page and the Team page SHALL each end with a line reading "Visitors: N", on the web and in the mobile app.
The server render SHALL keep the line empty. Both apps SHALL fill it after mount, refresh every 60 seconds while
visible and flash each changed number once unless the reader prefers reduced motion. Code SHALL name the counts
profile viewers and team viewers.

#### Scenario: A count of one keeps its label

- **WHEN** a profile has one viewer and its count arrives
- **THEN** the line reads "Visitors: 1"

#### Scenario: The mobile app changes the count with no flash

- **WHEN** a profile's viewer count rises with reduced motion enabled
- **THEN** the next read shows the new count without animation

#### Scenario: A changed count on mobile and web

- **WHEN** a profile's viewer count rises while its screen is open in the mobile app and on the web
- **THEN** both lines show the new count and flash the number once unless reduced motion is enabled

#### Scenario: The server render holds no count

- **WHEN** a visitor's Team page is rendered on the server
- **THEN** its HTML holds the empty line and no count in it
