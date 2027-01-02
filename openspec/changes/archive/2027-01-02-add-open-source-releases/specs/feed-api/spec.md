# Spec Delta

## MODIFIED Requirements

### Requirement: Skill cards are a distinct feed kind

Every Topic card query SHALL classify each visible Topic exactly once as topics, inspections, skills or releases. Apply
any requested subset to totals and rows before paging. Preserve single-kind requests, unfiltered reads, access rules,
episode membership and ordinary ordering.

#### Scenario: Two of three kinds

- **WHEN** a reader keeps Topics and Skills in a paged list
- **THEN** each count, page link and returned row excludes Inspections and Releases, even when a full unfiltered page
  would contain only Inspections

#### Scenario: Unfiltered older client

- **WHEN** a client supplies no kind
- **THEN** return every eligible Topic once using the existing row shape with the optional package and kind

#### Scenario: No kinds kept

- **WHEN** a reader deselects every Topic kind
- **THEN** show no Topic section and never interpret the explicit empty choice as all kinds

#### Scenario: A client names the three older kinds

- **WHEN** an installed app asks for topics, inspections and skills
- **THEN** the api accepts the choice and returns those three kinds without the Releases Topic
