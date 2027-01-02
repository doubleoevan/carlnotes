# Spec Delta

## ADDED Requirements

### Requirement: The emails of a transfer are account emails

The email that makes an offer and the one that says it was taken over SHALL each go to one person, be retried under a
stable key and carry no unsubscribe link, as an invite does. Neither SHALL hold the text of a finding or Security's
grade. An email about a private repository SHALL name nothing about it.

#### Scenario: A private repository

- **WHEN** an Inspection of a private repository is offered
- **THEN** subject and text say "a private repository", without its name, its owner or a grade

#### Scenario: Security is part of the offer

- **WHEN** the offer holds a Security Inspection
- **THEN** the email says that one is included and that the person has to sign in to see it
