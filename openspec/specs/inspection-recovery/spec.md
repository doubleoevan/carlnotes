# inspection-recovery Specification

## Purpose
Retain paid Inspection evidence through failures and recover missing reports without repeating the read.

## Requirements

### Requirement: Deliver paid evidence once

Every kind SHALL publish findings, Fix Prompts, a report with coverage and an issue count, an episode, a film and one
report email across gaps. Grade only finished applicable areas. Retry failed work with backoff, try eligible fallback
routes, then pause and automatically resume before recording a gap.

#### Scenario: Provider access fails

- **WHEN** every permitted route fails
- **THEN** notify the owner once, publish interim work within minutes and retain the checkpoint for an automatic retry
- **AND** keep customer key traffic with its chosen provider and identify the model used

#### Scenario: The platform's provider account has no credit

- **WHEN** Anthropic refuses a request of the read or of the later checks because the account has no credit left or
  reached its spending limit
- **THEN** charge nothing, pause at once as in any outage, and go on by itself if the provider answers within the hour
- **AND** after that hour publish what is there and keep the saved position for the owner's next start

#### Scenario: Recover a historical report

- **WHEN** a December 1 or later report has stored evidence and no card
- **THEN** recover the report once without new finding calls or mail, filling missing media only in production
