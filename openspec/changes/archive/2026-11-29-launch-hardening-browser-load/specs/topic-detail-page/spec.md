## ADDED Requirements

### Requirement: The server-rendered header and first film card image show without an entrance animation

On a server-rendered Topic page the header and the first film card image SHALL appear at full opacity in their final
positions from first paint. Neither SHALL start transparent or blurred.

#### Scenario: The header shows at once

- **WHEN** a visitor opens a server-rendered topic page
- **THEN** the header's image and title are at full opacity with no blur in the first paint

#### Scenario: The first film card is visible before hydration

- **WHEN** a visitor opens a server-rendered Topic page with ready films
- **THEN** the first film card image is at full opacity with no blur in the first paint
