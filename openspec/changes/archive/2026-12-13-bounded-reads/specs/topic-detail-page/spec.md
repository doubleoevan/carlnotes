## ADDED Requirements

### Requirement: Every topic page read holds one page of each long list

`GET /api/topics/:id` and `GET /api/topics/:id/page` SHALL hold the Topic's newest fifty Scans and one page of six Topic
Post cards, each with the count of its whole list, whether or not the read names a page. A read that names no page
SHALL hold the first page of each, and no read SHALL select more rows of either list than one page. A later page SHALL
be a read of its own.

#### Scenario: A released app's read holds one page of each list

- **GIVEN** a Topic with 320 Scans and 30 published Topic Posts
- **WHEN** a released app reads `GET /api/topics/:id` without naming a page
- **THEN** the response holds the newest 50 Scans with a count of 320, and the first 6 Topic Post cards with a count
  of 30

#### Scenario: The web's read names its Topic Post page

- **WHEN** the web reads the second page of a Topic's Open Mic section
- **THEN** the read holds the seventh to the twelfth Topic Post cards and the newest 50 Scans
