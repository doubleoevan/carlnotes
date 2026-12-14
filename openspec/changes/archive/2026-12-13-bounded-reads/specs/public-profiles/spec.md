## ADDED Requirements

### Requirement: A profile reads its Topics one page at a time

The profile read SHALL hold one page of six Signature topics cards, the person's own featured Topics first, and one
page of fifty All Topics rows, each with its page and the count of its whole list. The read SHALL leave out the Topics
the reader may not see before it limits the rows, and `pinnedTopicCount` SHALL count the whole section. Each later page
SHALL be read from `GET /api/profiles/:userId/topic-cards` or `GET /api/profiles/:userId/topics`.

#### Scenario: A busy profile holds one page of each

- **GIVEN** a person with 20 public Topics, two of them featured
- **WHEN** a visitor opens the profile
- **THEN** the read holds six cards with the two featured ones first, a pinned count of two, and a count of 20

#### Scenario: The next page continues without a repeat

- **WHEN** the visitor opens the second page of Signature topics
- **THEN** the read holds the seventh to the twelfth cards, and none of them was on the first page

#### Scenario: One's own table pages on the server

- **GIVEN** a person with 70 Topics of their own and of their Teams
- **WHEN** they open their own profile
- **THEN** the All Topics table holds fifty rows with the owner's columns and counts 70, and each later page is read
  from the server

#### Scenario: Signature podcasts still draw from every Topic

- **GIVEN** a person whose only published podcast episode is on their twentieth Topic
- **WHEN** a visitor opens the profile
- **THEN** Signature podcasts shows that podcast episode, though the Topic is not on the first page of cards
