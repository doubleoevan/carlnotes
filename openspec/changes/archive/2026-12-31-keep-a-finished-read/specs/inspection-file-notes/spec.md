# Spec Delta

## MODIFIED Requirements

### Requirement: An interrupted Swift pass keeps its evidence
A deployment SHALL preserve authorized pins, prior sessions, finished steps, findings and charges. A resumed pass SHALL retry only due work and settle each physical call once. No model SHALL inherit another model's checkpoint. A paid read SHALL deliver its report even across coverage gaps.

#### Scenario: Interruption between discovery and judgment
- **WHEN** the worker restarts after a note or finding settles and before the next judgment
- **THEN** the resumed pass reuses that step and its charge, restores the remaining work and sends at most one report email

#### Scenario: A dependency stays down
- **WHEN** independent work succeeds but a source remains unavailable after retries, permitted fallback and recovery
- **THEN** retain the findings, Fix Prompts, coverage, report card, episode and film
- **AND** grade only completed subjects
- **AND** retain the last complete baseline, unless only package lookups are missing
