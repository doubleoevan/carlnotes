# Spec Delta

## MODIFIED Requirements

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
