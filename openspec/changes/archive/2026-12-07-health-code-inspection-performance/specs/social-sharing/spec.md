# Spec Delta

## MODIFIED Requirements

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
