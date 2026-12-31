# Spec Delta

## MODIFIED Requirements

### Requirement: Bursts produce one bounded rewrite per sender and Topic

The system SHALL coalesce changes separately for each (Topic, sender) and rewrite only that sender's context with one call to the verified private context writer per nonempty processed revision. Work SHALL start after 30 seconds of quiet or at the five-minute debounce ceiling. A sender with no live Personal Source Entries on that Topic SHALL clear only their context without a model call.

#### Scenario: Several entries arrive together
- **WHEN** ten entries arrive within one quiet window
- **THEN** one rewrite reads the resulting live set rather than issuing ten model calls

#### Scenario: Two senders contribute to the same Topic
- **WHEN** each sender has live entries on one Topic
- **THEN** each rewrite reads only its sender's entries and produces a separate sender-only summary
- **AND** clearing one sender's entries leaves the other's summary unchanged

#### Scenario: A sender contributes to multiple Topics
- **WHEN** one delivery files into several Topics
- **THEN** each Topic independently summarizes that sender's entries, with no shared global summary

#### Scenario: Content continues arriving
- **WHEN** changes continue for more than five minutes
- **THEN** rewriting starts by the debounce ceiling and later changes are coalesced for a subsequent revision

#### Scenario: Every entry is removed
- **WHEN** the live set becomes empty
- **THEN** context is cleared and no model call is made

#### Scenario: A new writer processes two senders

- **WHEN** two senders on one Topic each have a nonempty revision
- **THEN** each call sees only that sender's authorized context and preserves the same access checks, private handling, spend attribution and bounded output
