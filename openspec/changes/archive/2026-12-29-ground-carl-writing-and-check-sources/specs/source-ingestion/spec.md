## ADDED Requirements

### Requirement: Keep complete terms in search queries
The search writer SHALL preserve complete search terms within the existing query limits.

#### Scenario: A long query exceeds the limit
- **WHEN** a word crosses the allowed length
- **THEN** the emitted query ends at a complete word or is replaced with a complete alternative
