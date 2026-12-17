# Spec Delta

## MODIFIED Requirements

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
