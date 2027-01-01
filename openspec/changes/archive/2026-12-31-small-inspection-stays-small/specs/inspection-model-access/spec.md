# Spec Delta

## MODIFIED Requirements

### Requirement: Repeated model failures pause spending

Across all kinds, three consecutive logical steps exhausting transient model retries SHALL pause all new paid work for that Inspection. Include provider and LiteLLM outages and owner-key throttling. Save progress and wait using durable workflow timers with backoff for at most one hour. An outage that starts after new model responses SHALL get an hour of its own. Release activity capacity during waits. Prefer free health checks. When unavailable, resume the next real step as the probe after each wait. A successful step resets the streak. While files are read or judged side by side, count the steps of each file alone.

#### Scenario: No free check

- **WHEN** the route lacks a free health check
- **THEN** resume one pending step after each wait, with no charge on confirmed failure
- **AND** commit a success once, resume other work and issue no synthetic request

#### Scenario: A provider recovers after ten minutes

- **WHEN** a ten-minute outage spans multiple exhausted steps
- **THEN** make no paid calls while waiting, recover the checkpoint and stored reports and finish outstanding work once
- **AND** clear any resolved gaps and preserve the original payer and Budget

#### Scenario: An outage persists

- **WHEN** the provider remains down at the one-hour deadline
- **THEN** publish the available report as partial with the outage reason, including a paid read with zero verified issues
- **AND** skip further billable calls and retain any outstanding settlement obligation

#### Scenario: A worker restarts while paused

- **WHEN** the worker restarts after 40 minutes of an outage
- **THEN** the same deadline applies and no second wait or charge starts

#### Scenario: An owner stops the wait

- **WHEN** a stop arrives during an outage
- **THEN** end the finding pass promptly, finish independent report work and publish available evidence without another paid probe or waiting for the next timer

#### Scenario: Budget exhaustion

- **WHEN** the pass reaches its Budget while handling a transient failure
- **THEN** end at Budget without starting or extending an outage wait

#### Scenario: Permanent rejection

- **WHEN** a request fails validation
- **THEN** do not apply transient retries or enter a provider outage timer for that rejection

#### Scenario: Refused access or missing credit

- **WHEN** the provider refuses the account's access, or the account has no credit left
- **THEN** wait as in a provider outage, for at most one hour

#### Scenario: The provider fails again after new responses

- **WHEN** the provider answers new requests after an outage and goes down again
- **THEN** wait for at most one hour from the start of the second outage
- **AND** keep the first deadline if no request was answered in between

#### Scenario: One incident meets several open files

- **WHEN** a short incident fails the open requests of eight files once each
- **THEN** send each request again without pausing the Inspection
