# Spec Delta

## MODIFIED Requirements

### Requirement: The Café's tiles include the Topics of the Teams the person leads

The Featured Topics, Films, and Podcasts tiles SHALL show the Topics the person owns and the Topics held by Teams they
lead, whether a Team owns the Topic or has it shared in. Anyone but the person and an admin SHALL see public Topics
alone, and a Team's only if the Team is public and shows the person's membership, by the rule the news follows. A
private Topic another member owns SHALL stay out until its Personal sources text is converted. An admin SHALL see no
Inspection of another person that isn't public. Each Topic SHALL be listed once.

#### Scenario: A leader's Café shows their Team's Topics

- **WHEN** anyone opens the Café of a person who leads a public Team holding a public Topic someone else owns
- **THEN** the Topic is in the tiles and the table, after the person's own featured items

#### Scenario: A private Team stays off a visitor's Café

- **WHEN** a visitor opens the Café of a person who leads a private Team holding a public Topic
- **THEN** the Topic is in neither the tiles nor the table

#### Scenario: A shared-in Topic

- **WHEN** a Team the person leads has a Topic shared in that another Team owns
- **THEN** the Topic is in the person's tiles and table

#### Scenario: A hidden membership stays off a visitor's Café

- **WHEN** a person hid their membership of a public Team they lead, and another user opens their Café
- **THEN** that Team's Topics are in neither the tiles nor the table, and the person and an admin still see them

#### Scenario: An Inspection stays off an admin's view of a Café

- **WHEN** an admin opens the Café of a person who owns a Security Inspection
- **THEN** the Inspection is in neither the tiles nor the table, and the person still sees it in both
