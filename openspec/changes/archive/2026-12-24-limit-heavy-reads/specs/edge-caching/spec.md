## MODIFIED Requirements

### Requirement: One purge carries every tag of a write

A write that purges more than one tag SHALL send them together, at most 30 tags a purge request. The film backfill's
swaps SHALL clear origin copies alone and SHALL purge nothing, so the platform's own re-renders never spend the zone's
purge allowance.

#### Scenario: A Topic's visibility change sends one purge

- **WHEN** a Topic's save purges its page tag, its image tag, its owner's profile, and the home
- **THEN** one purge request names all of those tags

#### Scenario: A backfill's re-render purges nothing

- **WHEN** the backfill swaps a re-rendered film's files
- **THEN** the Topic's origin copies are cleared, and no purge request is sent

#### Scenario: A write with more tags than one request takes

- **WHEN** a write purges 70 tags
- **THEN** three purge requests send them, and each tag is in one of the three
