# Spec Delta

## ADDED Requirements

### Requirement: Skill cards are a distinct feed kind

Every Topic card query SHALL classify each visible Topic exactly once as topics, inspections or skills. Apply any requested subset to totals and rows before paging. Preserve single-kind requests, unfiltered reads, access rules, episode membership and ordinary ordering.

#### Scenario: Two of three kinds

- **WHEN** a reader keeps Topics and Skills in a paged list
- **THEN** each count, page link and returned row excludes Inspections, even when a full unfiltered page would contain only Inspections

#### Scenario: Unfiltered older client

- **WHEN** a client supplies no kind
- **THEN** return every eligible Topic once using the existing row shape with optional package information

#### Scenario: No kinds kept

- **WHEN** a reader deselects every Topic kind
- **THEN** show no Topic section and never interpret the explicit empty choice as all kinds
