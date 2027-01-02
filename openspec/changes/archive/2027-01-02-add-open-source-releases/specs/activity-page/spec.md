# Spec Delta

## ADDED Requirements

### Requirement: Activity shows offers of a transfer

Activity SHALL list the open offers that name the signed-in person and the end of each offer that they made, on web and
mobile. The count beside Activity SHALL include an offer until it is opened or ends, and the end of an own offer until
the sender has seen it. An entry SHALL open the page of the offer.

#### Scenario: An offer waits

- **WHEN** a person with an open offer opens the app
- **THEN** the count includes it, and its entry opens the takeover page

#### Scenario: An offer was taken over

- **WHEN** the recipient accepts
- **THEN** the sender's Activity says who took over which Inspection, until they have seen it

#### Scenario: An address without a proof

- **WHEN** an offer names an address that the account hasn't verified
- **THEN** Activity doesn't show it
