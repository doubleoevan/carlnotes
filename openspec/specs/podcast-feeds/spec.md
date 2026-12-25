# podcast-feeds Specification

## Purpose
TBD - created by archiving change coffee-break-podcast. Update Purpose after archive.

## Requirements

### Requirement: Every Topic with Podcast Episodes has an RSS podcast feed

Every Topic with a published Podcast Episode SHALL have an RSS 2.0 podcast feed with the iTunes and Podcasting 2.0
namespaces. The channel SHALL include the Topic's name with "Coffee Break podcast with Carl and Vienna", Carl and Vienna
as hosts, the Topic's prompt as its description, the show's cover, a category, and the language. Each item SHALL include
the Podcast Episode's own cover, its title, description, season, episode number, duration, publish date, a GUID made
from the Podcast Episode's id that never changes, an enclosure with the audio's url, byte size, and type, a Podcasting
2.0 chapters file in which each chapter of a Podcast Episode of a Scan links to its Finding's source, and an HTML
transcript built from the Podcast Episode's script. In the chapters file of an inspection podcast episode, a finding
chapter SHALL link to the GitHub permalink of the lines that its code still shows, at the Inspection's commit SHA, which
the inspection-podcast-episodes capability rules. A chapter that names no Inspection Finding SHALL have no url.

#### Scenario: A feed validates

- **WHEN** a public Topic's podcast feed is checked against the tags that Apple Podcasts requires and the Podcasting 2.0
  namespace
- **THEN** the channel has a title, description, image, language, category, and explicit flag, and every item has a
  title, an enclosure with a url, length, and type, and a guid

#### Scenario: An item names its season and number

- **WHEN** the feed lists season 2026, podcast episode 14
- **THEN** its item includes `itunes:season` 2026 and `itunes:episode` 14, and a duration in seconds

#### Scenario: A GUID survives a rename

- **WHEN** a Topic is renamed
- **THEN** every item's guid in its feed is unchanged

#### Scenario: A removed Podcast Episode leaves the feed

- **WHEN** a Topic's owner removes a Podcast Episode and a podcast app fetches the Topic's feed again
- **THEN** the feed has no item for that Podcast Episode, and the item's enclosure, chapters, and transcript urls
  respond as missing

#### Scenario: Chapters link their sources

- **WHEN** a podcast app fetches the chapters file of an item that is a Podcast Episode of a Scan
- **THEN** each chapter has a start time, a title, and the url of its Finding's source

#### Scenario: An inspection podcast episode's chapters link the code

- **WHEN** a podcast app fetches the chapters file of an item that is an inspection podcast episode
- **THEN** each finding chapter has a start time, a title, and the GitHub permalink of the lines that its code still
  shows, at the Inspection's commit SHA
- **AND** an architecture chapter, which names no Inspection Finding, has no url

### Requirement: Every show and every Podcast Episode has a cover drawn on the cover illustration

Every cover SHALL be a 3000 by 3000 pixel RGB JPEG under 512 KB, drawn by the preview cards' satori and
resvg pipeline over the Topic's image, center-cropped square and scaled to the cover's size, when the Topic has one,
and over the illustration at `apps/docs/design/podcast/cover-base.png` otherwise, whose top 18 percent is an empty band
and whose bottom 25 percent is empty table. The top band SHALL read "Coffee Break podcast", centered across and down the
band, in Architects Daughter, with "Coffee Break" in `#f09050` and "podcast" in `#f3e9db`. Over a Topic's image the top
band and the title SHALL each sit on a translucent gradient in a tone picked from the picture under it, so they stay
legible: a dark band, the hero band's espresso with Dark roast's text and the orange "Coffee Break", unless the picture
under the band is bright, which takes a light band, a card's cream with Latte's text and the badge brown "Coffee
Break". Over the illustration they SHALL sit on no gradient.

A Topic's show cover SHALL show the Topic's name in the bottom band in Architects Daughter, `#332a22`, left-aligned, and
SHALL be the channel's `itunes:image`. A title SHALL step down in size as it gets longer, SHALL wrap, and SHALL stop at
three lines with an ellipsis. All text SHALL stay inside a 10 percent safe margin at the cover's sides and a 5 percent
margin at its bottom, and a title SHALL sit below the newspaper on the table.

Each Podcast Episode SHALL have its own cover, set as its item's `itunes:image`, laid out as a podcast episode card: the
Podcast Episode's own image across the top two thirds at 3:2, or its Topic's image until its own is drawn, or the
illustration when neither exists, and under it a panel in the hero band's espresso with the Podcast Episode's title in
`heroForeground`, stepping down once long and stopping at two lines with an ellipsis, then its detail line, the Topic's
name with the season and number as `Topic · 2026 · E20`, in `heroMuted` on one line. The episode cover SHALL have no
play control and no top band.

A cover SHALL be served at 3000 pixels for feeds and at 600 pixels for email. A cover's url SHALL be unguessable and
SHALL work without a session. Its path includes a key that only the app can compute, made from the cover's Topic or
Podcast Episode, its title, the Topic's image hash, and for a Podcast Episode its own image hash and its detail line. A
public Topic's covers SHALL be served with the edge headers that the preview cards get. A cover SHALL be drawn again
when its title, its Topic's image, or a Podcast Episode's own image or detail line changes, at a new url.

#### Scenario: The show cover names the Topic

- **WHEN** a podcast app fetches a feed's channel image
- **THEN** it gets a 3000 by 3000 RGB image under 512 KB with "Coffee Break podcast" across the top band and the Topic's
  name in the bottom band

#### Scenario: A Podcast Episode has its own cover

- **WHEN** a podcast app fetches an item's `itunes:image`
- **THEN** the image shows that Podcast Episode's own image over a panel with its title and its detail line, and no
  play control

#### Scenario: A long title stops at three lines

- **WHEN** a show cover is drawn for a title too long for three lines at the smallest size, or an episode cover for a
  title too long for two
- **THEN** the title wraps to its last line, which ends with an ellipsis, and no text crosses the safe margin

#### Scenario: A renamed Topic gets a new show cover

- **WHEN** an owner renames a Topic and its feed is fetched again
- **THEN** the channel image's url has changed and the image shows the new name

#### Scenario: A private Topic's cover loads without a session

- **WHEN** an email client with no session requests a private Topic's podcast episode cover at the url that the digest
  gave it
- **THEN** the cover is served

#### Scenario: A guessed cover url is missing

- **WHEN** a client requests a cover with the right Podcast Episode id and a key it made up
- **THEN** the response is not found

#### Scenario: The email size is 600 pixels

- **WHEN** a cover is requested at its email size
- **THEN** the image is 600 by 600 pixels

#### Scenario: A public cover is cached at the edge

- **WHEN** a public Topic's cover is requested
- **THEN** the response has the edge headers that a preview card has

#### Scenario: A cover looks like its Topic

- **WHEN** a Topic with an image publishes a Podcast Episode
- **THEN** the episode's cover shows the Topic's image until the episode's own image is drawn, and then the episode's
  own image at a new url, and a new Topic image moves the show cover to a new url on its next read

#### Scenario: A Topic without an image keeps the illustration

- **WHEN** a Topic whose render failed publishes a Podcast Episode whose own image is not drawn yet
- **THEN** its cover is drawn over the illustration

### Requirement: A public Topic's feed is public, at its topic url

A public Topic with a published Podcast Episode SHALL have one public podcast feed at `/topics/<id>/podcast.xml`, beside
its existing `feed.xml`. The url SHALL use the Topic's id alone, so a rename keeps it. A Topic that is not public SHALL
have no feed at that url.

#### Scenario: A public feed is served

- **WHEN** a client requests a public Topic's `/podcast.xml`
- **THEN** it receives the feed as RSS

#### Scenario: A private Topic has no public feed

- **WHEN** a client requests `/podcast.xml` for a private or invite Topic
- **THEN** the response is not found

#### Scenario: A public Topic without Podcast Episodes has no feed

- **WHEN** a client requests `/podcast.xml` for a public Topic with no published Podcast Episode
- **THEN** the response is not found

### Requirement: A private or invite Topic's feed is per listener, with a token

A private or invite Topic SHALL have a podcast feed per listener, at a url that includes that listener's token. The feed
SHALL be marked `itunes:block` and SHALL be served with a noindex header, so no directory or search engine lists it. The
token alone SHALL authorize the request, since podcast apps fetch feeds from their own servers. A token SHALL work only
while its listener can still see the Topic. Losing access or unsubscribing SHALL delete the token, and a listener SHALL
be able to reset their token, which makes the old url stop working. On an invite Topic the feed SHALL list only Podcast
Episodes published after the listener joined.

#### Scenario: A per-listener feed is blocked from directories

- **WHEN** a client requests a per-listener feed
- **THEN** the channel includes `<itunes:block>Yes</itunes:block>` and the response has `X-Robots-Tag: noindex`

#### Scenario: Unsubscribing deletes the token

- **GIVEN** a subscriber of an invite Topic with a feed url in their podcast app
- **WHEN** they unsubscribe
- **THEN** the next request for that url responds as not found, and so does its audio

#### Scenario: A deleted invite deletes the token

- **WHEN** the owner deletes a listener's invite
- **THEN** that listener's feed url responds as not found

#### Scenario: A listener resets their token

- **WHEN** a listener resets their feed link
- **THEN** the old url responds as not found and the podcast feed dialog shows a new one

#### Scenario: A token never works for another Topic

- **WHEN** a listener's token for one Topic is used in another Topic's audio url
- **THEN** the response is not found

### Requirement: Enclosures are stable urls that redirect to a short-lived presigned URL

An item's enclosure SHALL point at a stable CarlNotes url, at a path after `/api/`. A GET SHALL redirect to a short-lived presigned
object storage URL that supports range requests, so a podcast app can download and resume. A HEAD SHALL respond directly
with the audio's length and type and with `Accept-Ranges: bytes`, without a redirect. A public Topic's enclosure SHALL
need no token, and a private or invite Topic's SHALL include the listener's token.

#### Scenario: A GET redirects

- **WHEN** a podcast app requests an enclosure url
- **THEN** it is redirected to a presigned URL, and the audio downloads from object storage

#### Scenario: A resumed download works

- **GIVEN** a download that stopped half way after the presigned URL expired
- **WHEN** the app requests the enclosure url again with a `Range` header
- **THEN** it is redirected to a fresh presigned URL, which returns the requested range

#### Scenario: A HEAD responds without a redirect

- **WHEN** a podcast app sends HEAD to an enclosure url
- **THEN** the response is 200 with the audio's `Content-Length` and `Content-Type: audio/mpeg`

### Requirement: Feeds return 304 and are cached in Redis until something changes

Every feed SHALL send an `ETag` and a `Last-Modified`, and SHALL respond with 304 and no body to a request whose
validators still match. Each rendered feed and each token check SHALL be cached in Redis until a Podcast Episode of the
Topic publishes or is removed, the Topic's name changes, or the listener's access changes, a feed for 15 minutes at most
and a passing token check for one minute at most. A feed SHALL list every published Podcast Episode that the listener
may listen to, no matter how many there are. A feed SHALL be stored compressed. A feed whose compressed text is larger
than 256 KiB (262,144 bytes) SHALL NOT be stored in Redis and SHALL be built for each request. A feed within that size
SHALL be stored no matter how many Podcast Episodes it lists. A listener's own feed SHALL be stored under that
listener's key alone. A Tech Stack Topic's feed SHALL NOT be stored in Redis, so each request lists its latest published
evidence. If Redis cannot be reached, the feed SHALL still be served.

#### Scenario: An unchanged feed is a 304

- **GIVEN** a podcast app that fetched a feed and saved its `ETag`
- **WHEN** it requests the feed again with `If-None-Match` and no Podcast Episode has published since
- **THEN** the response is 304 with no body

#### Scenario: A new Podcast Episode changes the feed

- **GIVEN** a stored feed of 101 Podcast Episodes
- **WHEN** a Podcast Episode publishes and the app requests the feed with its old `ETag`
- **THEN** the response is 200 with the new item and a new `ETag`

#### Scenario: A long feed keeps every Podcast Episode and is not stored

- **GIVEN** a Topic whose published Podcast Episodes compress to more than 256 KiB of feed text
- **WHEN** its feed is requested twice
- **THEN** each response lists every Podcast Episode with the same `ETag` and `Last-Modified`, and the feed itself is
  not stored in Redis

#### Scenario: A repeat request reads the cache

- **GIVEN** a Topic with 101 published Podcast Episodes, whose feed compresses to less than 256 KiB of text
- **WHEN** the same feed is requested twice with no publish between
- **THEN** the second request reads no Podcast Episode rows from the database and returns the same `ETag`

#### Scenario: A Tech Stack feed is built for each request

- **GIVEN** a Tech Stack Topic with a published Podcast Episode
- **WHEN** its feed is requested twice with no publish between
- **THEN** each request builds the feed from the database, and the feed is not stored in Redis

#### Scenario: A deleted token is not served from the cache

- **WHEN** a listener unsubscribes and their feed url is requested again at once
- **THEN** the response is not found

#### Scenario: A late subscriber's stored feed is their own

- **GIVEN** an invite Topic with 101 published Podcast Episodes, a member, and a subscriber whose subscription activated
  before the newest five
- **WHEN** the member and the subscriber each request their feed twice
- **THEN** the member's feed lists all 101 and the subscriber's lists the newest five
- **AND** each listener's Podcast Episode rows are read once

### Requirement: The Subscribe button opens the listener's podcast app

The player's Subscribe button SHALL open the podcast feed dialog. On an iPhone or iPad it SHALL offer a `podcast://`
link, the scheme that Apple Podcasts registers for a feed, built from the feed url without its `https` scheme. On
Android it SHALL offer a `pcast://` link, the scheme that podcast apps register for a feed. Every device SHALL get "Copy
feed link" as the fallback, with a line naming apps that accept a pasted feed. Spotify SHALL NOT be offered, since it
accepts no private feed. For a private or invite Topic the dialog SHALL use the listener's own feed url, creating their
token the first time, and SHALL offer the reset. A signed-out visitor on a public Topic SHALL get the public feed.

#### Scenario: An iPhone gets the Apple Podcasts link

- **WHEN** a listener opens the dialog on an iPhone
- **THEN** it offers a `podcast://` link whose address is the feed url without `https://`

#### Scenario: Android gets the pcast link

- **WHEN** a listener opens the dialog on an Android phone
- **THEN** it offers a `pcast://` link for the feed

#### Scenario: Every device can copy the link

- **WHEN** a listener opens the dialog on a laptop
- **THEN** it offers "Copy feed link" and names apps that accept a pasted feed

#### Scenario: A private Topic's dialog shows the listener's own url

- **WHEN** a subscriber of an invite Topic opens the dialog
- **THEN** the link includes their token, and the dialog offers to reset it

### Requirement: A podcast feed's channel description credits the theme song

Each podcast feed's channel description SHALL end with the theme song's credits: <title> Theme Song with the song's
YouTube url, its lyrics and melody with the copyright year and the songwriter, its performer, its producer, and its
drummer, read from the config entry that the Podcast Episode page uses.

#### Scenario: The channel description names the song and the people who made it

- **WHEN** a podcast app reads a Topic's podcast feed
- **THEN** the channel description ends with Coffee Break Theme Song, the song's YouTube url, Lyrics and melody © 2022
  Laura Atkinson, Performed by Chase Wimberly, Production by Jimmy Deer, and Drumming by Nate Barnes

### Requirement: Mobile Subscribe opens the authorized feed in a sheet

The mobile player's Subscribe action SHALL open a sheet with the web's feed loading, error, copy, and private-link states.
It SHALL request the feed allowed for the current listener and Topic.
Public visitors SHALL receive only a public feed; private and invite feeds SHALL use the current listener's token.
The sheet SHALL clear its feed when closed or when its session or Topic changes.

#### Scenario: A private feed loads

- **WHEN** an authorized listener opens Subscribe on a private or invite Topic
- **THEN** the sheet obtains that listener's allowed feed and shows the web's warning about sharing its private link
- **AND** it does not reuse a feed from another Topic or account

#### Scenario: The feed request fails

- **WHEN** the feed cannot be fetched
- **THEN** the sheet shows feedback and a retry action without an active stale link

#### Scenario: A closed sheet finishes loading

- **WHEN** a feed request resolves after the sheet closes or the session changes
- **THEN** the response cannot reopen the sheet or restore a private link

### Requirement: Mobile podcast-app opening has a copy fallback

On iOS, the feed sheet SHALL offer the web's podcast-app destination using the podcast scheme.
On Android, it SHALL offer the pcast destination.
It SHALL open only a supported destination built from the authorized feed URL and SHALL always offer Copy feed link.
An unavailable or failed app launch SHALL leave the copy fallback usable. The sheet SHALL NOT offer Spotify for private feeds.

#### Scenario: A supported podcast app opens

- **WHEN** a listener selects the podcast-app action and the platform supports its scheme
- **THEN** the app receives the selected feed URL with the expected scheme and all required feed-token information preserved

#### Scenario: No podcast app handles the link

- **WHEN** the platform cannot open the podcast-app destination or opening fails
- **THEN** the sheet remains usable, explains the fallback, and lets the listener copy the feed link

#### Scenario: Copying succeeds or fails

- **WHEN** a listener selects Copy feed link
- **THEN** the app copies the exact authorized URL and shows success only after copying succeeds
- **AND** a copy failure retains the sheet and provides retry feedback

### Requirement: Resetting a private podcast feed requires confirmation on both platforms

Web and mobile SHALL confirm Reset my link before resetting a private or invite feed.
The confirmation SHALL explain that the old link stops working and must be replaced in podcast apps.
Cancellation SHALL send no reset. Confirmation SHALL send one reset, prevent duplicate submission, and replace the shown URL only after success.
Failure SHALL retain the current link and show an error.

#### Scenario: A listener cancels the reset

- **WHEN** a listener selects Reset my link and then cancels
- **THEN** the feed token remains unchanged and the existing link still works

#### Scenario: A listener confirms the reset

- **WHEN** a listener confirms the reset once, including while tapping the pending action again
- **THEN** one reset is submitted, the sheet shows the returned replacement link, and the old link stops authorizing the feed and audio
- **AND** the confirmation and result behave the same on web and mobile

#### Scenario: Reset fails or loses access

- **WHEN** a reset fails with a retryable error
- **THEN** the current link remains visible with failure feedback and no claim that it was replaced
- **WHEN** the API instead confirms loss of feed access
- **THEN** the sheet clears the link and shows the unavailable state

### Requirement: Mobile preserves private feed-token handling

Private feed links SHALL remain temporary sheet state and SHALL NOT enter persistent app storage, playback state, analytics, or error logs.
The app SHALL disclose the link only through the listener's explicit copy or podcast-app action.
Session exit or confirmed access loss SHALL clear the link and pending actions.
The internal audio player SHALL NOT create or store a feed token to play an episode.

#### Scenario: Feed actions are monitored without their secret

- **WHEN** a feed fetch, reset, copy, or app-open action succeeds or fails
- **THEN** monitoring records only permitted event fields and excludes the token-bearing URL and launch destination

#### Scenario: Sign-out happens during reset

- **WHEN** the listener signs out while a private feed reset is pending
- **THEN** the sheet and token state clear, and a late reset response cannot expose a link in the next session

### Requirement: A Topic with a film has a film feed beside its audio feed

A Topic with a film SHALL have a second RSS feed with the same channel as its audio feed. It SHALL list only the Podcast
Episodes whose film rendered. Each item SHALL have the audio item's title, description, season, number, cover,
chapters file, and transcript, a GUID of its own that never changes, and an enclosure with the film's url, byte size,
and `video/mp4` type.

#### Scenario: The film feed lists only films

- **GIVEN** a Topic with three Podcast Episodes, two of them with a film
- **WHEN** a podcast app fetches the Topic's film feed
- **THEN** the feed has two items, each with a `video/mp4` enclosure

#### Scenario: The film feed keeps the chapters

- **WHEN** a podcast app fetches a film item's chapters file
- **THEN** it holds the same chapters, times, and source urls as the audio item's

#### Scenario: A failed film is never listed

- **WHEN** a Podcast Episode's film fails to render
- **THEN** the film feed has no item for it, and the audio feed still does

### Requirement: The film feed follows the audio feed's access, tokens, and caching

A public Topic's film feed SHALL be public at its own url. A private or invite Topic's film feed SHALL use the
listener's existing podcast feed token, so one reset changes both feeds. It SHALL be cached and answer conditional
requests as the audio feed does, and a publish, a removal, or a finished film SHALL clear both caches.

#### Scenario: One token, two feeds

- **GIVEN** a subscriber of an invite Topic who resets their feed link
- **WHEN** a podcast app fetches the old film feed url
- **THEN** the request is refused, and the new token reaches both feeds

#### Scenario: A finished film updates the feed

- **WHEN** a Podcast Episode's film finishes rendering
- **THEN** the next fetch of the film feed includes its item

### Requirement: The Subscribe dialog offers Films

On a Topic with a film, the podcast feed dialog SHALL offer a Films option beside the podcast feed, and every link it
offers, the app link and Copy feed link, SHALL then use the film feed's url. A Topic with no film SHALL show no Films
option.

#### Scenario: Films switches the links

- **WHEN** a listener on an iPhone chooses Films in the dialog
- **THEN** the `podcast://` link and the copied link both name the film feed

#### Scenario: No film, no option

- **WHEN** a listener opens the dialog on a Topic with no film
- **THEN** the dialog offers only the podcast feed

### Requirement: Every feed says Carl and Vienna are AI hosts

The feed's channel description, each item's description, and each transcript SHALL say that Carl and Vienna are AI
hosts, as Apple's guidelines require of a show with AI hosts.

#### Scenario: The channel discloses AI hosts

- **WHEN** a feed is fetched
- **THEN** its channel description says Carl and Vienna are AI hosts

#### Scenario: Each item discloses AI hosts

- **WHEN** a feed is fetched
- **THEN** every item's description says Carl and Vienna are AI hosts

### Requirement: A cover is drawn off the request path and stored ahead of its first read

The worker's podcast episode image step SHALL draw a Podcast Episode's cover once and store it at both sizes, 3000
pixels and 600 pixels, from one drawn image. The cover route SHALL serve a stored cover with no draw, and SHALL draw
only a cover that is not stored yet. A draw SHALL run in a child process that exits after the draw, never on the
event loop that serves requests, so a draw stalls no other request and its memory is returned.

#### Scenario: A new Podcast Episode's cover is stored before a feed asks

- **WHEN** a Podcast Episode publishes and its image step ends
- **THEN** its cover is stored at 3000 pixels and at 600 pixels, and a podcast app's first request for it draws
  nothing

#### Scenario: A cover that is not stored yet is drawn by the route

- **GIVEN** a show cover whose Topic was just renamed
- **WHEN** the cover's new url is first requested
- **THEN** the route draws it in a child process, stores both sizes, and serves it

#### Scenario: A draw stalls no other request

- **WHEN** a cover is drawn while a chat reply streams from the same process
- **THEN** the reply's chunks keep arriving while the draw runs
