## ADDED Requirements

### Requirement: A client polls slow work instead of holding a request open

A request that starts slow work SHALL return 202 with a pending status after a few seconds if its client sent the header
`X-Pending-Wait: poll`, and the client SHALL ask again until the work ends. The client's last request SHALL send
`X-Pending-Wait: final` and SHALL get the work's fallback if it has not ended. A request without the header SHALL wait
for the work, so an app version that does not poll keeps working.

#### Scenario: Work that ends after two polls

- **WHEN** a client polls work that takes nine seconds
- **THEN** its first requests return 202, a later one returns the result, and the work ran once

#### Scenario: An app version that does not poll

- **WHEN** a request arrives with no `X-Pending-Wait` header
- **THEN** the response waits for the work and is never a 202

### Requirement: A poll joins the work already running

A repeated request SHALL join the work that its earlier request started and SHALL NOT start it again. A client whose
person leaves or cancels SHALL stop polling.

#### Scenario: A second request for the same work

- **WHEN** the same person sends the same request while its work runs
- **THEN** the request joins that work, and the work runs once

#### Scenario: The person cancels

- **WHEN** a person closes the dialog that started the work
- **THEN** the client sends no further poll
