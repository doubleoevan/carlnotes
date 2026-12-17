# social-sharing Specification

## Purpose
TBD - created by archiving change social-profiles-and-sharing. Update Purpose after archive.

## Requirements

### Requirement: The card image is generated on demand and cached in object storage

The preview image SHALL be served from its own route. That route SHALL check object storage first and, on a miss, render JSX to SVG with Satori and SVG to PNG at 1200×630 with resvg, write the result to storage, and stream it.

Satori has no access to system fonts, so the font files SHALL be committed to the repository and passed as buffers.

The card SHALL carry the logo, the Topic title, the owner byline, and the Finding counts. The byline's avatar SHALL be the owner's initials on their tint, redrawn in the card's own layout. The card deliberately never fetches an uploaded or provider photo, so it stays a render of committed inputs.

#### Scenario: A cached card is served from storage

- **WHEN** a card image is requested for a Topic whose card is already stored
- **THEN** the stored object is streamed and nothing is re-rendered

#### Scenario: A miss renders, stores, and streams

- **WHEN** a card image is requested and no stored object matches
- **THEN** it is rendered to a 1200×630 PNG, written to storage, and streamed in the same request

#### Scenario: Fonts come from the repository

- **WHEN** the card renders
- **THEN** its fonts are read from committed files passed as buffers, not from system fonts

### Requirement: The card's storage key carries content and a template version

The stored object's key SHALL cover the Topic id, a hash of the title, the owner username, the owner's published avatar,
the counts, and the Topic's image hash, and a template version segment, so a renamed Topic, a renamed owner, a changed
avatar, or a new image gets a new card url.

The key SHALL name the avatar rather than its bytes: an uploaded avatar's stored key already carries its own stamp, and
a provider photo's url changes when the photo does, so either one moving is enough to land the card on a new url.
Hashing the image itself would mean fetching it on every request, including the cache hits the key exists to serve.

Slack and X cache preview images aggressively and ignore cache headers, so a key that changes only with the Topic id
would leave the first card ever rendered in place permanently. The template version segment SHALL be bumped whenever the
card template changes; without it, a template change leaves every existing card frozen at the old design with no error
raised anywhere.

#### Scenario: A retitled Topic gets a new card URL

- **WHEN** a Topic's title or counts change
- **THEN** the card's key changes, so the platforms fetch a new image rather than serving their cached copy

#### Scenario: A changed avatar gets a new card URL

- **WHEN** a Topic owner changes the image they publish
- **THEN** the card's key changes, so the platforms fetch a card drawn with the new image

#### Scenario: A cache hit does not fetch the image

- **WHEN** a card already stored under its key is requested
- **THEN** it is served from storage without reading or fetching the owner's image

#### Scenario: A template change is carried by the version segment

- **WHEN** the card template changes and its version segment is bumped
- **THEN** every Topic's card key changes and every cached card is replaced

#### Scenario: A new Topic image gets a new card URL

- **WHEN** a Topic's image is regenerated or uploaded
- **THEN** the card's key changes and the next card drawn shows the new image

### Requirement: Each public Topic serves an RSS feed

Each public Topic SHALL expose an RSS feed at a feed path beneath its existing Topic path. The feed SHALL be rejected for a Topic that is not public: unlike the card, a feed carries the Topic's Findings, not just its title, so the route keeps its own visibility check regardless of what the card route does.

#### Scenario: A public Topic's feed is readable

- **WHEN** a reader requests the feed path under a public Topic's path
- **THEN** an RSS feed of that Topic's Findings is returned

#### Scenario: A private Topic has no feed

- **WHEN** the feed path is requested for a Topic that is not public
- **THEN** the request is refused without disclosing the Topic's title

### Requirement: The card draws the Topic owner's published avatar

The card's byline SHALL draw whatever image the owner publishes, resolved when the card is rendered: their uploaded avatar, or the photo from their sign-in provider when they have opted into publishing it. An owner who publishes neither SHALL keep the username initials on their own tint, which is what the app itself draws.

Satori has no network of its own, so the image SHALL be read and inlined before the card is drawn. A provider photo lives at somebody else's url, so fetching it SHALL be bounded by both a timeout and the same size an uploaded avatar is capped at, and SHALL stop reading rather than buffer a response past that size. An image that cannot be read SHALL fall back to the initials, since a card drawn with initials beats no card at all.

#### Scenario: An uploaded avatar is drawn

- **WHEN** a public Topic's owner publishes an uploaded avatar and the card is rendered
- **THEN** that image is drawn in the byline

#### Scenario: An opted-in provider photo is drawn

- **WHEN** a public Topic's owner publishes their sign-in provider's photo and the card is rendered
- **THEN** that photo is fetched, inlined, and drawn in the byline

#### Scenario: An owner with no published image keeps their initials

- **WHEN** a public Topic's owner publishes no image
- **THEN** the card draws their username initials on their own tint

#### Scenario: An unreachable image falls back to the initials

- **WHEN** the owner's published image cannot be read or does not answer in time
- **THEN** the card is still rendered, with the initials in place of the image

#### Scenario: An oversized provider photo is not buffered

- **WHEN** a provider photo's response runs past the size an avatar is capped at
- **THEN** the read stops there, nothing further is held, and the card draws the initials

### Requirement: The card route serves every Topic regardless of visibility

The card image route SHALL render for any Topic id that exists, whatever its visibility, since a pasted link is already outside the app by the time anyone sees its card. A private or invite Topic's card, and its Podcast Episodes' cards, SHALL draw the Topic's or the Podcast Episode's image the way a public one does, an upload included. The route SHALL still answer 404 for a Topic id that matches no row.

#### Scenario: A private or invite Topic's card renders

- **WHEN** a card image is requested for a private or invite Topic with an image
- **THEN** the route renders and serves the card the same way it would for a public Topic, with the Topic's image

#### Scenario: An unknown Topic 404s

- **WHEN** a card image is requested for a Topic id that does not exist
- **THEN** the route answers 404

### Requirement: Every Topic offers a share menu, with rows disabled where they cannot work

Every Topic SHALL carry a share control beside its Follow control, opening a menu of the platforms a link is commonly
shared to, plus a row that copies the Topic's link, a row that copies its feed url, and an Add Widget row that
opens the copy dialog titled “Inspection Widget” for an inspection Topic or “Topic Widget” for any other Topic. The menu SHALL NOT be a row of always-visible per-platform buttons, since that
dates a page and takes the room the Follow control needs.

A row that needs a stranger to be able to open the Topic's link — each share platform, the RSS feed, and Add Widget — SHALL be disabled on a Topic where that is not true, with a tooltip explaining why. Copy Link SHALL remain
enabled on every Topic, since it is what an invitee opens. For the Topic's owner, activating a disabled row SHALL open
the edit modal where visibility is set, rather than only naming the fix. The menu SHALL show Add Widget on web and
mobile wherever it opens for a Topic, and a Topic Post's share menu SHALL NOT show it.

#### Scenario: The share menu opens

- **WHEN** a reader activates the share control on a Topic
- **THEN** a menu opens listing the share platforms, a copy-link row, a copy-feed row, and an Add Widget row, with
  any row that cannot work on this Topic shown disabled

#### Scenario: A copy row confirms only a copy that happened

- **WHEN** a reader activates a copy row
- **THEN** the url is written to the clipboard and the row confirms it, and the row SHALL NOT claim a copy the browser
  refused

#### Scenario: A disabled row explains itself

- **WHEN** a reader hovers or focuses a disabled row on an invite or private Topic
- **THEN** a tooltip explains that the Topic must be public for that row to work

#### Scenario: The owner's disabled row is a shortcut to fixing it

- **WHEN** the Topic's owner activates a disabled row
- **THEN** the edit modal opens, where they can change the Topic's visibility

#### Scenario: The widget row is live for a public Topic

- **WHEN** a reader opens the share menu of a public Topic on web or mobile
- **THEN** Add Widget is live, and activating it closes the menu and opens “Inspection Widget” for an inspection Topic or “Topic Widget” for any other Topic

#### Scenario: The widget row is disabled for an invite or private Topic

- **WHEN** a reader opens the share menu of an invite or private Topic
- **THEN** Add Widget is disabled with the same reason and the same owner's call to action as the posting rows

#### Scenario: A Topic Post's share menu has no widget row

- **WHEN** a reader opens the share menu of a Topic Post on web or mobile
- **THEN** the menu has no Add Widget row

### Requirement: A profile link renders its own preview card

`GET /api/profiles/:userId/preview.png` SHALL render a card in the topic card's format: the logo on top, the user's avatar and username in the slot a topic card gives its title, the public topic count bottom left, and the follower count bottom right. The card SHALL be cached and versioned the way topic cards are, so an avatar or count change lands the card on a new URL. A missing user SHALL answer 404.

#### Scenario: A profile card draws the person

- **WHEN** the card is fetched for an existing user
- **THEN** a PNG at the platform preview size draws their avatar or initials, their username, and their public topic and follower counts

#### Scenario: A missing user has no card

- **WHEN** the userId matches nobody
- **THEN** the response is a 404

### Requirement: The topic route renders its meta tags with the page

The Topic route SHALL declare `og:title`, `og:description`, `og:image`, `twitter:card`, the title, and the structured
data for a public Topic, and its canonical once the Topic has at least `MINIMUM_SHOWN_FINDINGS` Findings, and the
server SHALL render them with the page. An inspection Topic never holds a Finding, so a public inspection Topic's
route SHALL declare its canonical once the Topic has a published Podcast Episode, as the `seo` capability states. A
Topic that is not public SHALL render its card tags and no findings, and visibility SHALL be decided before any
Finding's title, url, or relevance explanation is read. A Topic that is not public reveals only its count of Findings.
Every value the route renders into the head SHALL be HTML-escaped, so a Topic title cannot write markup into the page.
A visitor's request SHALL be served the same HTML whatever its user agent.

#### Scenario: A crawler receives the tags in the first response

- **WHEN** a request for a public Topic's path is served
- **THEN** the returned HTML already includes `og:title`, `og:description`, `og:image`, and `twitter:card`, before any
  script runs

#### Scenario: No user-agent sniffing

- **WHEN** the same public topic path is requested by a crawler and by a browser
- **THEN** both receive identical HTML

#### Scenario: A private topic renders no findings

- **WHEN** a private or invite-only Topic page is rendered
- **THEN** it has its card tags and no findings, for any visitor

#### Scenario: A public inspection Topic's canonical follows its Podcast Episode

- **GIVEN** a public inspection Topic that holds no Findings
- **WHEN** its page is served before and after its first Podcast Episode publishes
- **THEN** the page declares no canonical before, and its canonical after
- **AND** both responses include `og:title`, `og:description`, `og:image`, and `twitter:card`

### Requirement: A public topic's findings are visible HTML

A public Topic's findings SHALL render as visible HTML: a heading with the Topic's name, its description, and its ranked findings as links, each with its relevance explanation, never in a `noscript` block.

#### Scenario: A public topic's findings are in the page

- **WHEN** a client with no JavaScript loads a public Topic page
- **THEN** the page includes the Topic's name as a heading, its description, and its findings as links with their relevance explanations

### Requirement: The profile route renders its preview tags with the page

The profile route SHALL declare the username as the title, a description naming the user's public topics and followers, and the OG and Twitter tags naming the profile's own rendered card, and its canonical url when the user has a public Topic, and the server SHALL render them with the page. A missing user SHALL respond 404 with the page's own missing message.

#### Scenario: A shared profile link unfurls as the person

- **WHEN** a profile URL is fetched by a crawler or a link unfurler
- **THEN** the response's head names the username in the title, and the card tags name the profile's own card

#### Scenario: A missing user is a 404

- **WHEN** the userId matches nobody
- **THEN** the response status is 404, and the page shows its missing-profile message

### Requirement: Client-facing copy says follow, never subscribe

Every string a user reads about a Subscription SHALL say follow, follower, following, or unfollow, while identifiers
keep subscribe. The Follow control's tooltip SHALL read "Sign up to follow" for a visitor, "Unfollow this topic" for a
user who follows the Topic, and "Follow this topic" otherwise, with the next-scan disclaimer added on an invite Topic.
The invitation email's note SHALL say following is the invitee's call, and the digest's footer SHALL say the recipient
follows the Topic. The one-click unsubscribe link keeps its name, the word every inbox expects.

#### Scenario: The Follow tooltips say follow

- **WHEN** a visitor, a follower, and a signed-in non-follower each hover the Follow control
- **THEN** they read "Sign up to follow", "Unfollow this topic", and "Follow this topic", and no tooltip says subscribe

#### Scenario: The emails say follow

- **WHEN** an invitation email and a digest are rendered
- **THEN** neither says subscribe outside the unsubscribe link

### Requirement: Every copy control copies through the shared clipboard helper

Every control that copies a url, the share menu's copy rows and the podcast feed dialog's Copy feed link alike, SHALL
write through the one clipboard helper in `apps/web/src/lib/utils.ts`, which returns whether the browser accepted the
write, so each control confirms only a copy that happened and shows the same toast.

#### Scenario: The podcast feed dialog copies the feed url

- **WHEN** a listener presses Copy feed link
- **THEN** the feed url is written through the shared helper, and the dialog confirms the copy only if the write
  succeeded

### Requirement: The Chrome intent url carries the page url without its fragment

The `intent://` url that reopens the current page in Chrome from an in-app browser on Android SHALL wrap the page url
with its fragment removed, so the first `#` in the url is the one that opens the intent's own `#Intent;...;end`
section. The browser fallback url SHALL stay the page url, encoded.

#### Scenario: A page url with a fragment opens in Chrome

- **GIVEN** a page at `https://carlnotes.example/topics/abc#findings`
- **WHEN** the intent url is built
- **THEN** it starts `intent://carlnotes.example/topics/abc#Intent;scheme=https;`, with no `#findings` before the
  `#Intent`

### Requirement: The Topic card draws the Topic's image

A Topic with an image SHALL have a share card that draws the image across the card's top, edge to edge from the
original's center, with the title, byline, and counts on the card under it, the way the home page's card is laid out.
A Topic with no image SHALL keep the text card. A Podcast Episode's card SHALL draw its own image the same way, or its
Topic's until it has one.

#### Scenario: A Topic with an image gets a picture card

- **WHEN** a Topic with an image has its card rendered
- **THEN** the card shows the image across its top and the title under it

### Requirement: A card's lookup is read through a cache

A card route's lookup, from the id in its path to the card's storage key and version, SHALL be read through the Redis
store's read-through cache with a short time to live, so a repeated request for one card sends no query. A request whose
query string is anything but the current `v` SHALL be redirected to the versioned url before storage is asked for the
card, as the edge-caching capability states. A request at the card's current version SHALL never be redirected to an
earlier one.

#### Scenario: A looped card request sends no query

- **WHEN** one address requests a Topic's card a hundred times inside the lookup's time to live
- **THEN** the lookup's queries run once

#### Scenario: A changing query string reads no storage

- **WHEN** a card is requested with a query string other than its current `v`
- **THEN** the response is the redirect to the versioned url, and storage is not asked whether the card exists

#### Scenario: A new version is served at once

- **WHEN** a Topic's title changes and a crawler requests the card at its new version inside the lookup's time to live
- **THEN** the card for the new title is served, and the request is not redirected to the earlier version
