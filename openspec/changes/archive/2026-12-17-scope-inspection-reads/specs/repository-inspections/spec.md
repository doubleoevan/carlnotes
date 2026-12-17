# Spec Delta

## MODIFIED Requirements

### Requirement: A file is inspectable by its module, its size, and its extension

An inspectable file SHALL belong to the selected repository or modules and be at most 200,000 bytes. Keep approved source, config and schema extensions and root READMEs. Quality also admits scoped rules, safe data configuration and other text source languages. Performance and Security admit deployment and infrastructure files. Security also admits safe environment templates. Retain binary, generated, local credential, state and archive exclusions.

#### Scenario: A large source file is left out

- **WHEN** a source file is 250,000 bytes
- **THEN** it is not inspectable

#### Scenario: An image is left out

- **WHEN** an image has no listed extension and matches no allowed name or path
- **THEN** it is not inspectable

#### Scenario: A README at a module's root is kept

- **WHEN** a picked repository module has a `README` at its root
- **THEN** the `README` is inspectable

#### Scenario: A file outside the picked modules is left out

- **GIVEN** an Inspection Repository whose module paths hold `packages/api`
- **WHEN** a source file is at `packages/web/src/cart.ts`
- **THEN** it is not inspectable

#### Scenario: A Performance selection contains deployment files

- **WHEN** a selected service contains `Dockerfile`, `Dockerfile.worker`, `api.Dockerfile`, `Procfile`, `Procfile.production`, `main.tf` and `worker.tf.json`
- **THEN** Performance includes those files in both its measured size and its snapshot
- **AND** unrelated extensionless files, Terraform state and local environment files stay out

#### Scenario: Security checks deployment settings

- **WHEN** a selected service includes a Dockerfile, deployment workflow, environment template, local environment file and Terraform state
- **THEN** include the Dockerfile, workflow and template but exclude the local environment file and state from both measurement and snapshot

### Requirement: Selection uses the configured inspection size limit

Preview, create, edit, repeat inspection, sweep and pin SHALL apply identical kind and workspace rules, then select whole files within INSPECTION_SIZE_LIMIT_BYTES, currently 50,000,000. Prefer eligible manifests and rulebook files, then production source, tests, fixtures including evals, examples, docs and generated files in order, with UTF-8 path order within each group. Skip any file that does not fit and continue. Quote and reserve only the selected work under existing pricing rules.

#### Scenario: Production sorts last by path

- **WHEN** a Quality selection is large enough that only one of `a.test.ts` and `z.ts` fits after required manifests and rulebooks
- **THEN** read `z.ts` and include the test in the skipped paths

#### Scenario: An exact fit

- **WHEN** eligible files total 50,000,000 bytes
- **THEN** include all files, display 50.0 MB and record no size gap

#### Scenario: A smaller later file fits

- **WHEN** 49,950,000 bytes are selected and the next files need 60,000 and 30,000 bytes
- **THEN** select the latter for 49,980,000 total and name the omitted file and reason in the partial report
- **AND** preview, reservation, pin and snapshot agree regardless of archive order

#### Scenario: A smaller repository

- **WHEN** 14,800,000 eligible bytes are requested without workspace filters
- **THEN** read the whole eligible selection

#### Scenario: A quote changes

- **WHEN** a new pin would change the approved paid scope or price
- **THEN** obtain a fresh applicable confirmation or scheduled funding decision before charging

### Requirement: A stop publishes the work completed so far

Keep `inspection:start` authorization, 404 for hidden Topics and 403 for forbidden stops. Stop SHALL end only the finding pass and publish a partial report. Return `stopped` for a durably accepted request or `idle` after the pass closes. Keep the 20-second wait bound and return 503 if acceptance cannot be confirmed. Preserve finishing funds until their stages settle.

#### Scenario: An editor stops a pass

- **WHEN** the owner or an authorized editor stops after one verified issue
- **THEN** publish that issue once, name the stop in coverage and offer Inspect again

#### Scenario: No usable read

- **WHEN** a stop precedes any spend or usable evidence
- **THEN** publish the acknowledged stop with zero inspected lines, no invented grade and explicit unread coverage, then release unused funds

#### Scenario: A late stop

- **WHEN** the report already succeeded
- **THEN** return idle and leave the report alone

#### Scenario: A forbidden stop

- **WHEN** a reader without permission requests a stop
- **THEN** return 403 and continue the Inspection

#### Scenario: A turn was already authorized

- **WHEN** Stop arrives during a finder call and another request retries the stop
- **THEN** settle the in-flight turn and its verified findings once, authorize no further finder calls and run the remaining report stages once

#### Scenario: Stop races an outage or a completed pass

- **WHEN** a stop is recorded during a durable outage wait
- **THEN** end the wait without another paid probe and complete available report work
- **AND** a stop after finding ends cannot cancel comparison, recording or delivery

#### Scenario: A budget or authorization decision wins

- **WHEN** Budget exhaustion was recorded before Stop
- **THEN** preserve the Budget ending and remaining unread subjects
- **AND** revocation or deletion retains its existing restrictions on reading, spending and delivery

## ADDED Requirements

### Requirement: File group restrictions survive context expansion

Performance and Security SHALL exclude tests, fixtures, examples and evals from their subjects except Secrets in code. Keep those eligible files for Quality and the Security secret scan. Use the same path categories as partial selection across preview, quote, pin, archive, map, imports, callers and tools. Manifest priority cannot override the group restriction.

#### Scenario: Nonproduction files look like production

- **WHEN** a repository contains a fixture manifest, test helper, eval service and example worker alongside a real worker
- **THEN** only the real worker is eligible for the production subjects
- **AND** Quality retains all eligible files and the secret scan examines all admitted files

### Requirement: Stop preserves report publication and delivery

An authorized stopped Inspection SHALL publish recovered findings and mark success before eligible recording. Continue the Podcast Episode and its Topic Video, sending one report email when the episode publishes or promptly when recording is skipped, paused, fails or reaches its deadline. Keep report access independent of media completion. No checkpoint or object storage read may be required after the pass to recover report evidence.

#### Scenario: A healthy stopped read

- **WHEN** an editor stops a pass with verified findings and eligible media
- **THEN** the report has short titles, guidance, counts, inspected lines, architecture and partial coverage before recording starts
- **AND** create one episode, start its Topic Video, send one email linking the episode and let the Topic Video finish independently

#### Scenario: Recording cannot finish

- **WHEN** recording pauses, fails, is skipped or expires after a stopped report publishes
- **THEN** send the report email once without waiting for a Topic Video and never resend on later recovery

#### Scenario: The worker dies after Stop

- **WHEN** the stop is durable, the checkpoint is lost and a reaper races an activity retry
- **THEN** recover from committed evidence, publish each accepted fingerprint once and settle every step once
- **AND** one report, one permitted delivery and one release of unused funds survive the race

### Requirement: Existing executions keep their workflow behavior

New Inspection workflow commands SHALL be versioned. A deployment must preserve the recorded sequence for existing executions, their prior Stop behavior and original Budget. New starts use the scoped policy and pass-only Stop after compatible workers are available.

#### Scenario: A recorded workflow spans a deploy

- **WHEN** a real history captured immediately before this change replays through the updated worker
- **THEN** the same commands replay without nondeterminism through publication, recording and delivery
- **AND** the earlier pre-partial-report history still replays
