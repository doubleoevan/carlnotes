## MODIFIED Requirements

### Requirement: A link Topic Post publishes with a title and a link

Publishing a link Topic Post SHALL need a title of 1 to 120 characters, a link, and a note within its limit. It SHALL
NOT need 300 words, and an empty note SHALL publish. Publishing SHALL count toward the daily social write limit as a
written Topic Post's does. The polls of one publish SHALL count once. A client that polls SHALL get a pending response
after three seconds while the page's screen runs, and its last request SHALL treat an unfinished screen as an unchecked
page.

#### Scenario: A link with no note publishes

- **WHEN** an author publishes a link Topic Post with a title, a link, and an empty note
- **THEN** the Topic Post is published and is the first card of the Topic's Open Mic section on the next read

#### Scenario: A slow page's screen is polled

- **WHEN** an author publishes a link whose page takes eight seconds to screen
- **THEN** the app polls until the screen ends, the Topic Post publishes once, and the publish counts once toward the
  daily limit
