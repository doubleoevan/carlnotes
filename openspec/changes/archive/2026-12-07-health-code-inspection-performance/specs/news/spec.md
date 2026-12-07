## ADDED Requirements

### Requirement: An inspection podcast episode's row reads Inspection

A News Event SHALL include its Topic's inspection kind. The row of an inspection Topic's podcast episode SHALL read
"Inspection" in the place of "Podcast", as its search result does, before how long ago it was published and its
listeners. Both apps SHALL show the same.

#### Scenario: Brews News shows an inspection podcast episode

- **GIVEN** a published podcast episode of an inspection Topic
- **WHEN** its owner opens Brews News on the home
- **THEN** its row's details line reads "Inspection · 13 hours ago · 1 listener"
