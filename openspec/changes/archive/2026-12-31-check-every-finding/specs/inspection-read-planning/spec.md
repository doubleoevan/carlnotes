# Spec Delta

## ADDED Requirements

### Requirement: The estimate includes the checks of the findings

The first estimate of a Topic SHALL price each lead with its judgment and with the second check of the share of leads
that becomes a finding. A price that comes from the Topic's own Inspections already includes these checks and SHALL stay
as it is. The estimate of both read modes SHALL also include a recheck and a second check for each open finding that an
earlier Inspection left unchecked. Tech Stack checks no finding and SHALL add nothing.

#### Scenario: A first Quality Inspection

- **WHEN** Carl prices 100 leads of a Topic that has no measured price for the standard Claude model
- **THEN** the leads SHALL cost 640 cents, 240 of them for the second checks of 40 findings

#### Scenario: The last report left findings unchecked

- **GIVEN** a Topic with 94 open findings that have no second check
- **WHEN** Carl estimates its next Inspection on the standard Claude model
- **THEN** the estimate SHALL be 846 cents higher than without them, and the reservation SHALL hold twice that amount
