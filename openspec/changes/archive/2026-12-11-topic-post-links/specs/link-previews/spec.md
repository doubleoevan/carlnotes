# Spec Delta

## ADDED Requirements

### Requirement: A draft Topic Post's link preview is served to its author

`GET /topic-posts/:id/link-preview` SHALL return the link preview of a draft's saved link to the draft's author alone,
through the preview cache, public-url guard, and fetch limits a chat link's preview goes through, under the link
preview's own rate limit. The url SHALL come from the saved draft and never from the request. Anyone else, and a draft
with no link, SHALL get 404.

#### Scenario: The author's editor loads the card

- **WHEN** an author saves a draft whose link names an article never previewed, then requests the draft's preview
- **THEN** the page is previewed once, stored, and returned with its title, description, image, and favicon

#### Scenario: Another user is refused

- **WHEN** a signed-in user who is not the author requests a draft's preview
- **THEN** the response is 404 and names no url

### Requirement: A published link Topic Post's preview comes with its page read

A published link Topic Post's page read SHALL hold its link preview, so its page sends no preview request. A preview
that could not be fetched SHALL be the url alone, which the card shows as the globe and the domain.

#### Scenario: A published Topic Post's page reads its preview

- **WHEN** a reader opens a published link Topic Post's page
- **THEN** the page read holds the link preview, and no link preview request is sent

#### Scenario: A failed preview is the url alone

- **WHEN** a reader opens a link Topic Post whose page never answered the preview's fetch
- **THEN** the page read's preview holds the url alone, and the card shows the globe and the domain

### Requirement: One link card serves the web and the mobile app

The link card SHALL be one shared component with a web and a mobile adapter. It SHALL show the page's image, then the
favicon and the domain, then the title and the description, each only if the preview holds it. The chat and Finding
cards of the web and of the mobile app SHALL render it, and SHALL look as they did before the move. A Topic Post's link
card, in the editor and on the page, SHALL render no embedded video player.

#### Scenario: The web chat card is unchanged

- **WHEN** a member posts an article link in a team room on the web
- **THEN** the card renders with the same markup and classes as before the move

#### Scenario: The mobile editor shows the full card

- **WHEN** an author pastes an article link into a draft in the mobile app
- **THEN** the card shows the image, the favicon and the domain, and the title, as on the web

#### Scenario: The mobile Finding card is the shared card

- **WHEN** a reader opens a Finding's link card in the mobile app
- **THEN** the card is the shared link card and shows what it showed before the move
