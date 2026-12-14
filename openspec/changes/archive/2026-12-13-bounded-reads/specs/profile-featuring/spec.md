## ADDED Requirements

### Requirement: The rank dialogs read their choices without the cards

The rank dialog of Signature topics SHALL offer every Topic of the section from a list of rank choices that holds each
Topic's id, name, whether it is public, and whether the person owns it, and SHALL NOT read the cards for its choices.
The person's own profile SHALL hold the rank choices only if the section holds more Topics than one page. The Topic
Post read that Signature posts pages SHALL read the first page if it names none, and its featured count SHALL be the
count of the whole section.

#### Scenario: The dialog offers a Topic past the first page

- **GIVEN** a person with 20 public Topics
- **WHEN** they open "Signature topics"
- **THEN** the dialog offers all 20 Topics, though the profile read holds six cards

#### Scenario: A read of the posts that names no page holds the first page

- **GIVEN** a person with fourteen published Topic Posts, three featured
- **WHEN** their Topic Posts are read in the profile order without a page
- **THEN** the read holds six cards, the three featured first, a featured count of three, and a count of 14
