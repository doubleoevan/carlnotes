# Spec Delta

## ADDED Requirements

### Requirement: A Skill uses its public Topic URL

Render published Skill content and sources in server HTML. The sitemap SHALL list the public shown Skill at its canonical Topic URL once under existing eligibility rules. Refresh page caches and search engine notifications on visible publication or removal.

#### Scenario: A checked revision lands

- **WHEN** the worker confirms a changed revision on the default branch
- **THEN** the next refreshed public page includes it at the same canonical URL and its content date advances

#### Scenario: Visibility changes

- **WHEN** a Skill becomes private
- **THEN** the public page no longer serves advice and the URL leaves the sitemap under existing cache rules

## MODIFIED Requirements

### Requirement: The sitemap and structured data date a topic by its content

A public Topic's sitemap `lastmod` and its structured data's `dateModified` SHALL be when the Topic last gained a shown
Finding, or its creation time if it has none. A follow or settings edit leaves this date unchanged. Rating down the newest Finding removes it from the calculation, so the date can move back. For a Skill, also consider the last public change to its confirmed skill content, including removals, and use the later time. The homepage feed's `feedUpdatedAt` SHALL read the same time.

#### Scenario: A settings edit leaves the date alone

- **WHEN** an owner edits a public Topic's frequency
- **THEN** the Topic's `lastmod` in the sitemap is unchanged

#### Scenario: A finding rated down leaves the date alone

- **WHEN** an ordinary public Topic's newest Finding is rated down
- **THEN** the Topic's `lastmod` is its newest shown Finding's creation time, the same as its `feedUpdatedAt`

#### Scenario: A pending correction

- **WHEN** a Skill has a new candidate but no confirmed public change
- **THEN** keep its prior content date and omit the candidate from crawler HTML and metadata
