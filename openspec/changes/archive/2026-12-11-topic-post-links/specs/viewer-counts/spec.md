# Spec Delta

## ADDED Requirements

### Requirement: A link Topic Post's Link Clicks are counted once per person, all time

An open of the article from a link Topic Post page's link card SHALL send `POST /topicPosts/:id/link-click`. It SHALL
count its sender among the Topic Post's Link Clicks, an all-time counter of distinct people, on a Topic Post view's
terms, and only for a published link Topic Post. A person SHALL never count twice. The sweep SHALL copy the counter into
the Topic Post's column as it copies its viewers.

#### Scenario: Two opens by one reader count once

- **WHEN** one reader presses the link card twice, a day apart
- **THEN** the Topic Post's Link Clicks rise by one

#### Scenario: A written Topic Post counts nothing

- **WHEN** a click is sent for a written Topic Post
- **THEN** no count changes and the response is 204

#### Scenario: The article still opens if the count fails

- **WHEN** the click request fails
- **THEN** the article opens in a new tab as it would have

### Requirement: The author sees Link Clicks beside Visitors

A link Topic Post's Visitors line SHALL read "Visitors: N" then "Link clicks: M" for its author, spaced as a Topic page
spaces its Followers after its Visitors, on the web and in the mobile app, with the Link Clicks from the author's own
page read and never from the counts endpoint, which is shared at the edge. Anyone else SHALL see "Visitors: N" alone. A
written Topic Post's line SHALL be unchanged.

#### Scenario: The author's line

- **WHEN** the author opens their link Topic Post with 42 viewers and 7 Link Clicks
- **THEN** the page ends with "Visitors: 42" then "Link clicks: 7"

#### Scenario: A reader's line

- **WHEN** another reader opens the same Topic Post
- **THEN** the page ends with "Visitors: 42", and no response to the reader holds the Link Clicks
