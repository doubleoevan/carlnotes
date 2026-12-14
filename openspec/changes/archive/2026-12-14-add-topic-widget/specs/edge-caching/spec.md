# Spec Delta

## MODIFIED Requirements

### Requirement: A Topic's pages and a team page carry tags that a purge can name

A Topic's rendered page, its podcast episode pages, its Topic Post pages, its topic widget, and their page reads SHALL
carry one page tag of the Topic's own beside `rendered`. A team page and its page read SHALL carry a tag of the team's
own. A Topic's visibility change and its deletion SHALL purge the Topic's tag, and a team's visibility change and its
deletion the team's, so a page that turns private leaves the edge at once.

#### Scenario: A Topic made private leaves the edge at once

- **WHEN** an owner makes a public Topic private
- **THEN** one purge names the Topic's page tag, and the next request without a session for its page, a podcast episode
  page of it, a Topic Post page of it, or its topic widget reaches the origin and is not found

#### Scenario: A team made private leaves the edge

- **WHEN** a leader makes a public team private
- **THEN** the team's tag is purged, and the next request without a session for its page reaches the origin

#### Scenario: A deleted Topic is purged

- **WHEN** an owner deletes a public Topic
- **THEN** its page tag is purged with its image tag

#### Scenario: A topic widget has its Topic's tag

- **WHEN** the origin sends a shared topic widget response for `/embed/topics/<topicId>`
- **THEN** its `Cache-Tag` names `rendered` and the Topic's page tag
