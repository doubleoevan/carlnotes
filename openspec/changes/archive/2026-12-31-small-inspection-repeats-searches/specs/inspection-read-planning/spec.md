# Spec Delta

## ADDED Requirements

### Requirement: The estimate adds the tool sessions that the asked leads need

The estimate of a small shared read SHALL add the price of a tool session for each lead that it asks again and whose
last verdict came from a session, as far as their number exceeds the share of such verdicts in the last read. The
average price of a lead includes that share. A lead without an earlier verdict SHALL count with the average price
alone. The estimate of a full read SHALL add no session.

#### Scenario: Verdicts from before their tool calls were listed

- **GIVEN** a finished read with 1,000 leads, of which 60 verdicts came from a session and don't list its tool calls
- **WHEN** Carl estimates the small read of a commit that changes one file without a lead
- **THEN** the estimate counts these 60 leads and adds about 56 sessions, because 6% of them are usual

#### Scenario: A usual share of sessions

- **GIVEN** the same finished read
- **WHEN** a small read asks 50 of its leads again, and 3 of their verdicts came from a session
- **THEN** the estimate adds no session
