# Spec Delta

## ADDED Requirements

### Requirement: Free public Quality admission accounts for every plan

Before creation or scheduled dispatch the system SHALL check the daily scheduled-work and podcast limits against UTC free-plan spend plus free inspection costs from other plans and outstanding free inspection reservations, counted once. Admit only a fully funded read, guidance, podcast and film. Reconcile actuals and release unused reservations. Keep other daily decisions unchanged.

#### Scenario: At the lower limit

- **WHEN** either daily allowance cannot cover the estimate
- **THEN** refuse creation without writing a Topic or defer scheduled work to the next eligible sweep, without disclosing internal thresholds

#### Scenario: Concurrent starts

- **WHEN** two starts would collectively exceed an available daily allowance
- **THEN** admit only work that fits after an atomic recheck

#### Scenario: A paid owner chooses the free topic

- **WHEN** the platform pays for that Topic
- **THEN** include its costs once in free Quality admission while keeping ordinary paid activity outside it

#### Scenario: A cutoff passes during recording

- **WHEN** the start already reserved the episode
- **THEN** complete the episode under the reservation without shortening it
