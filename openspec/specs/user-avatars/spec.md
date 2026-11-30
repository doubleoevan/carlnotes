# user-avatars Specification

## Purpose
TBD - created by archiving change social-profiles-and-sharing. Update Purpose after archive.

## Requirements

### Requirement: The default avatar is two initials taken from the username

A user's default avatar SHALL be a circle carrying exactly two letters: the initial of the username's adjective and the initial of its noun. `Bright-Macchiato` renders `BM`.

It SHALL NOT render one letter. A generated word list collides hard on first letters, so a single initial is close to no signal at all.

It SHALL NOT render a two-letter slice of one word. `Br` reads as a syllable, not as initials.

The letters SHALL come from the username, never from an OAuth provider's real name. Usernames are pseudonymous by design, and a provider display name can drift from the username the rest of the UI shows, so the avatar would stop matching the name beside it.

The letters SHALL be set in the display font, Architects Daughter, so the letters read in Carl's hand rather than as a system default.

#### Scenario: Both halves of the username contribute a letter

- **WHEN** the username `Bright-Macchiato` renders
- **THEN** the avatar shows `BM`

#### Scenario: A username with a collision suffix still yields two letters

- **WHEN** a username carrying a digit suffix renders
- **THEN** the avatar shows the adjective and noun initials only, and the digits contribute nothing

#### Scenario: A provider's real name is never used

- **GIVEN** a user who signed in with a provider that supplied a display name
- **WHEN** their avatar renders
- **THEN** its letters come from their username, not from that name

### Requirement: Every user has a username to draw from

Signup SHALL assign a username in the same hook that provisions the user's LiteLLM key, and the column SHALL be NOT NULL, so every avatar has initials to draw. A letter SHALL NOT be substituted from any other source, such as a provider display name or an email address.

#### Scenario: No letter is invented

- **WHEN** a user's avatar renders
- **THEN** its letters come from their username and from nowhere else

### Requirement: The tint is deterministic from the user id

The circle's background SHALL be chosen from a fixed palette of six tints, indexed by a hash of the **user id**.

It SHALL NOT be random, or the same person would change color between renders.

It SHALL NOT be hashed from the letters, which would give every user sharing initials the same color and waste the palette. It SHALL NOT be hashed from the username either, because a username change would move a person's color, and the color is the part of the avatar that carries recognition.

The palette SHALL be `#8c5a2b`, `#a3542e`, `#7a4a52`, `#6b6440`, `#4f5f5a`, `#8a4f6d`, and the letters SHALL be `#f6efe6`. That ink measures between 4.76:1 and 6.28:1 against the six tints, clearing AA for normal text and not only for large.

Every tint SHALL sit within the luminance range that keeps that contrast: relative luminance at or below **0.15**. Because a darker tint only gains contrast against light ink, this is a ceiling rather than a window, and it is what 4.5:1 against `#f6efe6` works out to. The six tints span 0.096 to 0.143, so the rule holds today with the least headroom on `#a3542e`.

The range SHALL be enforced by a test rather than left as a note, so a tint added later cannot quietly drop the ink below AA.

#### Scenario: Every tint is inside the contrast range

- **WHEN** the palette is checked
- **THEN** every tint's relative luminance is at or below 0.15, which is what keeps the ink at 4.5:1 or better

#### Scenario: A tint outside the range fails the build

- **WHEN** a tint lighter than the ceiling is added to the palette
- **THEN** the test fails rather than the ink silently dropping below AA

#### Scenario: The same user always gets the same tint

- **WHEN** a user's avatar renders twice
- **THEN** both renders carry the same tint, chosen by their user id

#### Scenario: A username change keeps the color

- **WHEN** a user changes their username
- **THEN** their letters change and their tint does not

#### Scenario: Shared initials do not share a tint

- **GIVEN** two users whose usernames yield the same two letters
- **WHEN** both avatars render
- **THEN** their tints are chosen independently from their user ids

### Requirement: One palette serves both themes, and the avatar is styled like the app's other controls

The same six tints SHALL be used in the light and dark themes. An avatar is an identity, and a color that changes when
the reader flips the theme is a weaker identity than one that holds.

The letters stay legible in both themes without adjustment, because the circle supplies its own background, so the
ink-to-tint contrast never depends on the page.

The circle's **edge** does depend on the page, and in the dark theme the tint does not carry it: the tints separate
from the dark background by as little as 1.42:1 and from the dark card by 2.55:1, under the 3:1 a meaningful boundary
needs, against 3.84:1 to 7.06:1 in light.

An avatar sits inside a link to its owner's profile page, so it SHALL take the same styling the app's other controls
take: a border and the raised shadow, plus the standard focus-visible ring. That is what gives it an edge in the dark
theme, the border token instead of a bespoke ring invented for avatars, and the raised shadow raises it as it raises
every button and tile. Swapping the palette per theme SHALL NOT be used to solve this, since that would trade a stable
identity color away to fix a problem that lives at the edge.

#### Scenario: A user's color survives a theme change

- **WHEN** a reader switches between light and dark
- **THEN** every avatar keeps the tint it had

#### Scenario: The circle reads as a shape on a dark page

- **WHEN** an avatar renders against the dark theme's background or card
- **THEN** its edge is readable, carried by the same border treatment the app's other controls use

#### Scenario: The avatar carries the control styling

- **WHEN** an avatar renders inside a link to a profile
- **THEN** it has a border, the raised shadow, and the standard focus-visible ring, matching the app's buttons and
  tiles

#### Scenario: The avatar is reachable by keyboard

- **WHEN** a reader tabs to the link an avatar sits in
- **THEN** it takes focus visibly and activates to its owner's profile page

### Requirement: The initials render as inline SVG, and stored images are served by the avatar route

The generated avatar SHALL be rendered as SVG inline in the DOM. An SVG loaded as its own document cannot see the page's webfont, so its letters would silently fall back to a system face.

An uploaded avatar or an opted-in provider photo SHALL be served by `GET /api/avatars/:userId?v=<version>`: the stored upload streams from storage, and a provider photo redirects to the provider's own url. The version SHALL be the upload's storage key id, so the url changes exactly when the upload does, or `oauth` for a provider photo, whose url stays the same when the provider changes the photo. The redirect to a provider photo SHALL be cached for an hour at most. The stored image SHALL be served with `Cache-Control: public, max-age=31536000, immutable` if the requested version is the current one, and with `Cache-Control: public, max-age=60` otherwise.

#### Scenario: In-app initials render inline

- **WHEN** a generated avatar renders in the app
- **THEN** its SVG is inline in the DOM and its letters use the page's display font

#### Scenario: A stored image is served by the route

- **WHEN** a user has an upload or an opted-in provider photo
- **THEN** the route streams the upload or redirects to the provider photo

#### Scenario: The current version is immutable

- **WHEN** the route is asked for an upload at its current version
- **THEN** it is served with `Cache-Control: public, max-age=31536000, immutable`

#### Scenario: A replaced image moves to a new url

- **WHEN** a user uploads a new avatar
- **THEN** every avatar url drawn for them afterwards names the new version

### Requirement: A public avatar resolves upload, the provider photo, then initials

A user's avatar SHALL resolve in this order:

1. an uploaded avatar
2. a provider photo, opt-in only
3. the initials on their tint

The route resolves the source server-side and SHALL answer 404 when a user is on the generated avatar, which is the
signal for the client to draw the initials. Carl and the app's system actors never render through the user avatar
path; they carry the app's own mug branding where they appear.

An unchecked upload, one whose image moderation could not run, SHALL NOT enter this order until its check passes: for
everyone else the user's avatar SHALL resolve as it did before the upload. The user's own session SHALL name the
unchecked upload, so the user alone sees it.

#### Scenario: An upload wins

- **WHEN** a user has uploaded an avatar whose check passed
- **THEN** it renders, whatever else is available

#### Scenario: A user with no published avatar falls through to initials

- **GIVEN** a user who has neither uploaded an avatar nor opted in to their provider photo
- **WHEN** their avatar resolves
- **THEN** the route answers 404 and the initials render

#### Scenario: An unchecked upload resolves for its owner alone

- **GIVEN** a user on an opted-in provider photo whose new upload is unchecked
- **WHEN** the user and another user each load a page that draws the user's avatar
- **THEN** the user sees the unchecked upload, and the other user sees the provider photo

### Requirement: The provider photo is private until the user opts in

The provider photo SHALL NOT be published for a user who has not opted in. Resolving a provider photo sends a hash of
the user's email address to a third party, and does so on behalf of whoever is viewing the page, so it SHALL NOT happen
as a side effect of having signed up.

The opt-in SHALL be a single unchecked checkbox on the account page, beside the other avatar controls, so one screen
holds every choice about how a user appears. It SHALL NOT be shown at signup, where the decision in front of the user is
authentication, and SHALL NOT interrupt creating or editing a Topic, where it is friction inside an unrelated task.

Better Auth's `user.image`, written when a provider returns a photo at sign-in, SHALL stay private. It SHALL render only
in account pages and SHALL NOT become a public avatar.

A sign-up through any provider SHALL record the generated avatar as the user's source, whether or not the provider
returned a photo. A user whose source is already the provider photo SHALL keep it until they turn the opt-in off.

Opting out SHALL return the user to the initials and delete any stored object the previous source left behind.

#### Scenario: Signing in with a provider publishes nothing

- **WHEN** a user signs in with a provider that returns a photo
- **THEN** their public avatar is unchanged and the photo renders only in account pages

#### Scenario: The opt-in sits with the avatar controls

- **WHEN** a user opens their account page
- **THEN** a single unchecked checkbox offers to publish their provider photo

#### Scenario: A viewer never triggers an un-opted request

- **WHEN** a visitor views the profile of a user who has not opted in
- **THEN** their provider photo is not served

#### Scenario: Opting out returns the initials

- **WHEN** a user who opted in opts out
- **THEN** their avatar resolves to the initials again

#### Scenario: A new OAuth sign-up starts on the initials

- **WHEN** a user signs up with Google or Apple and the provider returns a photo
- **THEN** their avatar source is the generated avatar, their profile shows the initials, and the account page's
  opt-in is unchecked on web and mobile

### Requirement: An avatar never stands nameless

Wherever an avatar identifies another user, the username SHALL be readable beside it — the byline text, the table cell, the search row, or the profile heading. An avatar SHALL NOT be the only identification of its user, so the name reaches a screen reader and a touch device without a hover.

#### Scenario: The username stands beside the avatar

- **WHEN** an avatar renders in a byline, a table row, a search result, or a profile header
- **THEN** that user's username is visible text beside it

### Requirement: Every upload is the browser's resized re-encode

The browser SHALL decode a chosen avatar, resize it to at most 512 pixels on its longest edge, and re-encode it, as a
PNG for a PNG, WebP, or GIF source so a transparent logo keeps its clear background, and as a JPEG for any other
source, and SHALL upload that resized re-encode alone. An unprocessed original SHALL never be uploaded, so no upload
keeps the photo's EXIF metadata and no upload exceeds the server's limit for a photo the browser could decode. For a file of a
megabyte or more, decoding SHALL ask the browser for a bitmap 512 pixels wide, so a very large photo never needs its
full-size bitmap in memory. A HEIC or HEIF file the browser cannot decode SHALL be decoded by a HEIC decoder that the
page loads only then, so no other upload pays for it. A file that could not be decoded or resized SHALL show "That
image couldn't be read. Try a JPEG or PNG." before anything uploads, and SHALL be reported to monitoring with its
content type and byte size. The user avatar picker and the team avatar picker, chooser and drag-and-drop alike, SHALL
go through this one path. The server's limits stay as they are.

#### Scenario: A large photo uploads small

- **WHEN** a user picks a 48-megapixel JPEG
- **THEN** the upload is a JPEG of at most 512 pixels on its longest edge, under the server's limit

#### Scenario: A HEIC file uploads in a browser without HEIC decoding

- **WHEN** a user picks a HEIC file in a browser whose own decoder rejects it
- **THEN** the HEIC decoder loads, the file is decoded, and the upload is the resized JPEG

#### Scenario: An undecodable file uploads nothing

- **WHEN** a user picks a file that neither the browser nor the HEIC decoder can decode
- **THEN** the message shows, nothing is sent, and a report names the file's content type and byte size

#### Scenario: The upload keeps no EXIF metadata

- **WHEN** a user picks a JPEG with location metadata
- **THEN** the uploaded JPEG holds no EXIF segment

#### Scenario: A transparent logo stays transparent

- **WHEN** a user picks a PNG logo with a transparent background
- **THEN** the upload is a PNG of at most 512 pixels on its longest edge whose transparent pixels stay transparent

#### Scenario: The team chooser resizes too

- **WHEN** a leader picks a team avatar through the file chooser
- **THEN** the upload is the resized re-encode, as it is through drag-and-drop

### Requirement: A user's avatar decode reports reach monitoring five times a day

The decode failure reports a signed-in user's browser sends SHALL be counted per user in Redis, in a day that starts at
the user's first report, and only the first five in that day SHALL be reported to monitoring. Every report SHALL still
get a 204, as taken, so the browser has nothing to retry.

#### Scenario: A browser reporting in a loop

- **WHEN** one user's browser sends twenty decode failure reports in a day
- **THEN** five reach monitoring and all twenty get a 204

### Requirement: The app's avatar upload is a resized re-encode with every input choice

The mobile user and Team avatar pickers SHALL offer Photo library, Take photo, and Files limited to images. They SHALL
keep the user avatar's tap-to-show camera overlay. Every choice SHALL resize the image to at most 512 pixels on its
longest edge. PNG, WebP, and GIF sources are re-encoded as PNG to keep transparency, and every other source as JPEG
with no EXIF metadata. The app SHALL upload that re-encode alone, as multipart, to the existing routes.

#### Scenario: A leader takes a Team photo

- **WHEN** a Team leader chooses Take photo for the Team avatar
- **THEN** the upload is a JPEG of at most 512 pixels on its longest edge, and the Team avatar updates

#### Scenario: A transparent logo from Files

- **WHEN** a user chooses a transparent PNG from Files for their avatar
- **THEN** the upload is a PNG of at most 512 pixels whose transparent pixels stay transparent

#### Scenario: An unreadable image

- **WHEN** the picked file cannot be decoded
- **THEN** "That image couldn't be read. Try a JPEG or PNG." shows and nothing uploads

### Requirement: The server checks an uploaded avatar's pixel size and stores it resized

The api SHALL read an uploaded user or team avatar's pixel size and format before it decodes the image, SHALL
reject one past its pixel limit, a few thousand pixels a side, SHALL reject one that decodes as anything but a jpeg,
a png, a webp, or a gif, whatever type its request claims, and SHALL store a resized re-encode, never the bytes as
sent. The byte limit SHALL stay as it is. An upload from either app's picker, already 512 pixels or smaller on its
longest edge, SHALL show as it did before.

#### Scenario: A small file that declares a huge image is rejected

- **WHEN** a request uploads a 137 KB PNG of 12,000 by 12,000 pixels as an avatar
- **THEN** the upload is rejected before the image is decoded, nothing is stored, and the previous avatar stays

#### Scenario: A picker's upload is stored as the server's re-encode

- **WHEN** a user picks a photo and the picker uploads its 512 pixel re-encode
- **THEN** the stored avatar is the server's re-encode, no larger in pixels than the upload, and it shows as before

#### Scenario: A transparent logo stays transparent

- **WHEN** a user uploads a PNG logo with a transparent background
- **THEN** the stored avatar's transparent pixels stay transparent

#### Scenario: A team avatar gets the same check

- **WHEN** a request uploads a team avatar past the pixel limit
- **THEN** the upload is rejected, and the team's avatar is unchanged

#### Scenario: An image in another format is rejected

- **WHEN** a request uploads a TIFF or an SVG as an avatar and claims the type `image/png`
- **THEN** the upload is rejected as an unsupported type before the image is decoded, and nothing is stored

### Requirement: A card draws an avatar resized under a pixel limit

Before a share card inlines an avatar, an upload or a provider photo, the api SHALL decode it under a pixel limit and
resize it to the size the card draws it at, so no avatar is decoded at its full size inside a card. An avatar stored
before the upload check existed SHALL get the same treatment. An avatar that decodes as anything but a jpeg, a png, a
webp, or a gif SHALL NOT be decoded, and the card SHALL draw the initials.

#### Scenario: A large stored avatar draws small

- **GIVEN** a 12,000 by 12,000 pixel PNG avatar stored before the upload check existed
- **WHEN** its owner's profile card is drawn
- **THEN** the card is drawn with the avatar at the drawn size, and the process's memory rises by less than 50 MB

#### Scenario: A provider photo is resized too

- **WHEN** a card is drawn for a user on an opted-in provider photo
- **THEN** the photo is resized to the drawn size before the card inlines it

#### Scenario: A stored avatar in another format draws the initials

- **GIVEN** an SVG stored as an avatar before the upload check existed
- **WHEN** its owner's profile card is drawn
- **THEN** the SVG is not decoded, and the card draws the owner's initials

### Requirement: A stored avatar image loads lazily

On the web an avatar drawn from a stored image SHALL load lazily and decode off the main thread, wherever it shows.
The inline initials SHALL be unchanged.

#### Scenario: An avatar below the first screen waits

- **WHEN** a page shows avatars below its first screen
- **THEN** their images are requested only as they near the screen

#### Scenario: An avatar on the first screen still loads with the page

- **WHEN** a signed-in user's header shows their uploaded avatar
- **THEN** the image loads as the page loads, with asynchronous decoding
