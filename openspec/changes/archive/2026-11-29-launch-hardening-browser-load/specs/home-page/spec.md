## ADDED Requirements

### Requirement: Carl's hero image loads at the width it shows

The visitor hero SHALL offer 320 px and 640 px WebP candidates and advertise its rendered width at each layout
breakpoint. The browser SHALL select by rendered width and device pixel ratio. The home SHALL request no PNG for it.

#### Scenario: The same phone viewport at two densities

- **WHEN** a visitor opens a cold home page at 375 CSS px with the hero about 148 CSS px wide
- **THEN** the browser selects 320 px at 2× and 640 px at 3×

#### Scenario: The same desktop viewport at two densities

- **WHEN** a visitor opens a cold home page at 1280 CSS px with the hero about 243 CSS px wide
- **THEN** the browser selects 320 px at 1× and 640 px at 2×

## MODIFIED Requirements

### Requirement: The home route has a visitor face and a user face

`/` SHALL render a visitor's face on the server, cached at the edge under the `rendered` and `home` tags, and a user's
face in the browser, chosen by the session. Until the session read returns, the session cookie SHALL choose the
face, as the `page-load` capability states. The directory SHALL live at `/topics`, one click away from both faces.

#### Scenario: A visitor is served from the edge

- **WHEN** a request with no session cookie fetches `/`
- **THEN** the HTML holds the visitor face and the response carries the edge headers of a rendered page with the
  `home` tag

#### Scenario: A user opens their own face

- **WHEN** a signed-in user opens `/`
- **THEN** the page shows the headline, their Brews News, the featured cards, and their Topics as cards, rendered in
  the browser

#### Scenario: A signed-in load opens on the user face

- **WHEN** a signed-in user loads `/` on a full page load
- **THEN** the home opens on the user face while its reads load, and the visitor's how it works steps never show
