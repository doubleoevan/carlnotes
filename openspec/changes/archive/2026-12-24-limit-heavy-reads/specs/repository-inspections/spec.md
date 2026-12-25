## ADDED Requirements

### Requirement: A confirmed estimate is not read again

An estimate that a person asked for SHALL be stored for 15 minutes for that person, commit, baseline, selection, payer,
and model. A start that confirms the estimate SHALL use the stored one and SHALL NOT read the repository's source again
for it. A start whose person, commit, baseline, selection, payer, or model differs SHALL get an estimate of its own.

#### Scenario: A start inside the 15 minutes

- **WHEN** a person confirms an estimate ten minutes after they asked for it and the commit has not changed
- **THEN** the Inspection starts from the stored estimate and no second preview runs

#### Scenario: A push between the estimate and the start

- **WHEN** the default branch moves after a person's estimate
- **THEN** the stored estimate does not match the start, and the start estimates the read of the new commit

### Requirement: Each Inspection Repository stores its next check

Each Inspection Repository SHALL store the time the sweep next checks it, and the sweep SHALL read only the repositories
whose time has passed or is not set. A check SHALL store the next time from the repository's schedule. A push, a saved
schedule, a change of the owner's plan or role, an unpause, and a failed Inspection SHALL make the repository due at the
next sweep. A check that finds its repository changed since it was read SHALL leave the newer time in place.

#### Scenario: A repository that is not due is not read

- **GIVEN** an Inspection Repository whose next check is tomorrow
- **WHEN** a sweep runs
- **THEN** the sweep reads neither the repository's row nor its commit

#### Scenario: A push brings the check forward

- **GIVEN** an Inspection Repository whose next check is tomorrow
- **WHEN** GitHub sends a push to its default branch
- **THEN** the next sweep checks it

#### Scenario: A push during a check is kept

- **WHEN** a push arrives while a sweep checks the same Inspection Repository
- **THEN** the check's own next time does not replace the push's, and the next sweep checks the repository again

## MODIFIED Requirements

### Requirement: A large selection is estimated on the inspections worker

The api and the scheduled sweep SHALL measure a selection from the repository's tree listing and its root workspace
manifests, `package.json`, `pnpm-workspace.yaml`, `go.work` and `Cargo.toml`, before they read another file of it to
estimate a read. A person's estimate SHALL run on the inspections worker, and the api SHALL read none of the
repository's source for it. A selection whose measured size is at most 50,000,000 bytes SHALL take a slot on the
`inspection-previews` queue, and a larger one a slot on the `inspections` queue. The scheduled sweep SHALL estimate a
selection of up to 50,000,000 bytes itself and SHALL wait up to 5 minutes for a larger one. A preview that fails or
outlasts its caller's wait SHALL charge nothing and SHALL return the default quote of the Inspection's kind, except that
a client that polls SHALL get a pending response while the preview runs.

#### Scenario: A small selection

- **WHEN** a preview measures a selection of 50,000,000 bytes or less
- **THEN** a person's preview runs on the `inspection-previews` queue, and the sweep's own preview reads the selection
  in the sweep
- **AND** the api reads no file of the selection

#### Scenario: A large selection

- **WHEN** a preview measures a selection above 50,000,000 bytes
- **THEN** the calling process reads no file of the selection but the root workspace manifests
- **AND** the preview returns the quote that the inspections worker estimated

#### Scenario: A preview outlasts a request

- **WHEN** a person's request has waited 90 seconds for a large selection's preview
- **THEN** the request returns the default quote of the Inspection's kind and nothing is charged
- **AND** the preview keeps running for up to its 5 minutes

#### Scenario: A repeated request

- **WHEN** the same person asks for the same preview while it runs
- **THEN** the request joins that preview and no second read starts

#### Scenario: No slot is free in time

- **WHEN** no slot estimates a scheduled Inspection's large selection within 5 minutes
- **THEN** the scheduled Inspection uses the default quote of its kind, and the preview itself charges nothing

#### Scenario: A client that polls waits a few seconds a request

- **WHEN** the web app or the mobile app asks for an estimate that takes longer than 4 seconds
- **THEN** each request returns a pending response after 4 seconds, and a later one returns the estimate
- **AND** the person sees one loading state from the first request to the last

### Requirement: A stop publishes the work completed so far

Keep `inspection:start` authorization, 404 for hidden Topics and 403 for forbidden stops. Stop SHALL end only the
finding pass and publish a partial report. Return `stopped` for a durably accepted request or `idle` after the pass
closes. A stop SHALL return once its request is stored, waiting at most two seconds for the finding pass to take the
signal, and the status poll SHALL show the final state. Return 503 if acceptance cannot be confirmed. Preserve finishing
funds until their stages settle.

#### Scenario: An editor stops a pass

- **WHEN** the owner or an authorized editor stops after one verified issue
- **THEN** publish that issue once, name the stop in coverage and offer Inspect again

#### Scenario: No usable read

- **WHEN** a stop precedes any spend or usable evidence
- **THEN** publish the acknowledged stop with zero inspected lines, no invented grade and explicit unread coverage, then
  release unused funds

#### Scenario: A late stop

- **WHEN** the report already succeeded
- **THEN** return idle and leave the report alone

#### Scenario: A forbidden stop

- **WHEN** a reader without permission requests a stop
- **THEN** return 403 and continue the Inspection

#### Scenario: A turn was already authorized

- **WHEN** Stop arrives during a finder call and another request retries the stop
- **THEN** settle the in-flight turn and its verified findings once, authorize no further finder calls and run the
  remaining report stages once

#### Scenario: Stop races an outage or a completed pass

- **WHEN** a stop is recorded during a durable outage wait
- **THEN** end the wait without another paid probe and complete available report work
- **AND** a stop after finding ends cannot cancel comparison, recording or delivery

#### Scenario: A budget or authorization decision wins

- **WHEN** Budget exhaustion was recorded before Stop
- **THEN** preserve the Budget ending and remaining unread subjects
- **AND** revocation or deletion retains its existing restrictions on reading, spending and delivery

#### Scenario: A stop returns before the pass ends

- **WHEN** a stop is stored while the finding pass is inside a long model call
- **THEN** the response returns within about two seconds, and the status poll shows the published report once the pass
  ends
