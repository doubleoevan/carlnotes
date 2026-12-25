## MODIFIED Requirements

### Requirement: The rank dialogs read their choices without the cards

The rank dialog of Signature topics SHALL offer every Topic of the section, and the dialog of Signature posts every
published Topic Post, from a list of rank choices, and neither SHALL read the cards for its choices. The profile SHALL
hold no rank choices. The dialog SHALL read them from `GET /api/profile-order`, 50 a page with the featured ones first,
and SHALL load more as it scrolls. A signed-out request SHALL get a 401. The Topic Post read that Signature posts pages
SHALL read the first page if it names none, and its featured count SHALL be the count of the whole section.

#### Scenario: The dialog offers a Topic past the first page

- **GIVEN** a person with 20 public Topics
- **WHEN** they open "Signature topics"
- **THEN** the dialog reads and offers all 20 Topics, though the profile read holds six cards

#### Scenario: A read of the posts that names no page holds the first page

- **GIVEN** a person with fourteen published Topic Posts, three featured
- **WHEN** their Topic Posts are read in the profile order without a page
- **THEN** the read holds six cards, the three featured first, a featured count of three, and a count of 14

#### Scenario: The dialog loads more as it scrolls

- **GIVEN** a person with 60 public Topics
- **WHEN** they open "Signature topics" and scroll to the end of the list
- **THEN** the dialog shows 50 Topics first, the featured ones leading, and then the other ten
