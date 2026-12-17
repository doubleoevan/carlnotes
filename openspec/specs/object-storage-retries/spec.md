# object-storage-retries Specification

## Purpose
Keep temporary object storage failures from interrupting work while preserving data integrity, privacy and the caller’s deadline.

## Requirements

### Requirement: Remote operations recover from transient failures

Every remote read, write, existence check, stat, list page and delete SHALL retry HTTP 429, 500, 502, 503, 504 and transient network errors. Use jittered exponential backoff within about 60 seconds total, including calls. Stop on cancellation or an earlier caller deadline. Return success immediately or throw the last failure to the caller. Local signing, other HTTP statuses and permanent failures SHALL NOT retry.

#### Scenario: A write recovers

- **WHEN** the first two writes return 500 and the third succeeds
- **THEN** the caller observes one success after three attempts

#### Scenario: A forbidden read

- **WHEN** a read returns 403
- **THEN** the caller receives that failure after one request

#### Scenario: An outage outlasts the deadline

- **WHEN** a listing keeps losing its connection
- **THEN** stop retrying the current page at the shared deadline and surface the failure

#### Scenario: Existing caller outcomes

- **WHEN** a read returns 404, a conditional write returns 412 or a pending delete exhausts retries
- **THEN** retain missing-object, conflict and pending-deletion handling respectively

### Requirement: Retries preserve content and request semantics

Remote retries SHALL preserve the requested object, range, content, version constraints and pagination boundaries. Restart replayable sources safely. Never duplicate bytes already delivered or join two versions.

#### Scenario: A stream breaks after delivery

- **WHEN** a client has received a prefix of a range and the connection fails
- **THEN** resume at the next byte of the same version or terminate the stream if safe continuation is impossible

#### Scenario: A file upload or download restarts

- **WHEN** a transfer fails partway and retries
- **THEN** the completed file matches the original bytes exactly and cancellation prevents further work

#### Scenario: A list page is retried

- **WHEN** the second page fails once
- **THEN** request it again from the same cursor and include each returned object once

### Requirement: Storage retry diagnostics reveal no object identity

Each retry SHALL produce one structured log line and one Sentry breadcrumb when monitoring is enabled. Include the operation and status or network class. Exclude keys, paths, URLs, Topic IDs, repository names, raw error text and bodies.

#### Scenario: A private key appears in an error

- **WHEN** a 503 response echoes a signed object URL
- **THEN** the log and breadcrumb identify the operation and 503 and contain no object identity or secret
