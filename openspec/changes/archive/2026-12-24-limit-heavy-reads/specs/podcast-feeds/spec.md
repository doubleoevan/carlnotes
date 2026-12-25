## MODIFIED Requirements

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
