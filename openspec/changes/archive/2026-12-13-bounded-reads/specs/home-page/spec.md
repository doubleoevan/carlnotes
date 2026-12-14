## MODIFIED Requirements

### Requirement: A section the server pages loads its pages ahead

A card section that the server pages SHALL read no page but the one shown when it mounts. It SHALL read a page ahead
once the reader shows they mean to open it: on the web once a pointer moves onto that page's button or the button
takes focus, and in the app once a finger touches the button. A page read ahead SHALL stay fresh for a minute, so
opening it in that time sends no second request. The home's newest sections and the Topic Post lists SHALL share one
hook for it, and the page shown SHALL stay on screen until the page asked for has loaded.

#### Scenario: A pressed page shows at once

- **GIVEN** a New posts this week section whose page buttons read 1, 2, 3, and next
- **WHEN** the reader points at 3, and its read returns before they press it
- **THEN** the third page's cards show from that read, with no loading state and no second request

#### Scenario: A far page keeps the shown page until it loads

- **WHEN** a reader opens a page whose read has not returned
- **THEN** the cards on screen stay until the new page's cards replace them

#### Scenario: A section reads no other page when it mounts

- **GIVEN** a New posts this week section of eight pages
- **WHEN** the home loads and the reader points at no page button
- **THEN** the section sends no request for any of its pages
