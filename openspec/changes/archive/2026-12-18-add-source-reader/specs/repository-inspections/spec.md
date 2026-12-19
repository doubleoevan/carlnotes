# Spec Delta

## ADDED Requirements

### Requirement: The inspection size limit follows measured headroom

`INSPECTION_SIZE_LIMIT_BYTES` SHALL be the largest measured size at which, with two slots at once, each reader process
tree, the snapshot child and the worker container stay under half of their memory and the read finishes in under half
of its time limit. It SHALL NOT be lower than 50,000,000 bytes. Selection order, selection hash rules, estimates,
reservations and the finding pass budget SHALL keep their formulas.

#### Scenario: A read at the limit

- **WHEN** the scaled benchmark reads a selection at the limit with two slots at once
- **THEN** every measured process peaks under half of its 768 MiB memory limit
- **AND** the whole container peaks under half of its 8 GB
- **AND** each read finishes in under 45 seconds

#### Scenario: The snapshot child reads an archive

- **WHEN** the snapshot child decodes a selected file
- **THEN** it passes the file on and keeps none of its text
- **AND** its memory does not grow with the size of the selection

#### Scenario: The rule gives less than 50,000,000 bytes

- **WHEN** a process misses its half below 50,000,000 bytes after every fix that leaves the finding pass as it is
- **THEN** the limit stays at 50,000,000 bytes
- **AND** the recorded measurements name that process and its peak

#### Scenario: A repository over the new limit

- **WHEN** a repository's eligible files exceed the limit
- **THEN** the existing ordered selection picks the files that fit
- **AND** the report lists the omitted files

#### Scenario: A selection that now fits whole

- **WHEN** a selection that the earlier limit cut now fits within the limit
- **THEN** its estimate and reservation come from the unchanged formulas applied to the larger size

### Requirement: A large selection is estimated on the inspections worker

The api and the scheduled sweep SHALL measure a selection from the repository's tree listing and its root workspace
manifests, `package.json`, `pnpm-workspace.yaml`, `go.work` and `Cargo.toml`, before they read another file of it to
estimate a read. They SHALL estimate a selection of up to 50,000,000 bytes themselves. A read preview workflow that
takes a slot on the inspections queue SHALL estimate a larger one. A preview that outlasts its caller's wait SHALL
charge nothing and start nothing.

#### Scenario: A small selection

- **WHEN** a preview measures a selection of 50,000,000 bytes or less
- **THEN** the calling process reads the selection and estimates the read
- **AND** no workflow starts

#### Scenario: A large selection

- **WHEN** a preview measures a selection above 50,000,000 bytes
- **THEN** the calling process reads no file of the selection but the root workspace manifests
- **AND** the preview returns the quote that the inspections worker estimated

#### Scenario: A preview outlasts a request

- **WHEN** a person's request has waited 90 seconds for a large selection's preview
- **THEN** the request ends as an unavailable estimate and nothing is charged
- **AND** the preview keeps running for up to its 5 minutes

#### Scenario: A repeated request

- **WHEN** the same person asks for the same preview while it runs
- **THEN** the request joins that preview and no second read starts

#### Scenario: No slot is free in time

- **WHEN** no slot estimates a scheduled Inspection's large selection within 5 minutes
- **THEN** nothing is charged or started
- **AND** the scheduled Inspection of that Topic waits for a later sweep

### Requirement: Stored read evidence is packed in pages

An Inspection's read evidence and its repository's read baseline SHALL be stored as gzipped pages of at most 500 files
inside the encrypted value. A value that an earlier release stored unpacked SHALL still read. A read of an Inspection
or of its repository that does not use the evidence SHALL NOT select it.

#### Scenario: A later Inspection loads the last read

- **WHEN** the read plan loads the repository's read baseline
- **THEN** the baseline is unpacked page by page after the source is read
- **AND** the plan keeps each file's hash, lets go of the last read's map and collects it

#### Scenario: A value from an earlier release

- **WHEN** a read baseline was stored before this change
- **THEN** it reads as it did before

#### Scenario: A publication

- **WHEN** a publication, a resume or a manual start reads an Inspection or its repository
- **THEN** the read evidence stays in the database

## MODIFIED Requirements

### Requirement: A repository that can no longer be inspected pauses its Inspection Repository

Pin and scheduled checks SHALL preserve archived and unavailable pauses. Only a wholly unreadable archive can cause a
size-related pause. Notify the owner once per pause. A Fix Prompt SHALL never set a pause.

#### Scenario: The picked modules grow past the limit

- **WHEN** selected workspaces grow from under the inspection size limit to over it
- **THEN** keep the workspaces, inspect what fits and report omitted files without a pause

#### Scenario: A small repository grows past the limit

- **WHEN** a whole-repository selection grows beyond the configured limit
- **THEN** offer the bounded selection without requiring workspace choices or sending a pause notice

#### Scenario: The sweep finds an archived repository

- **GIVEN** a scheduled inspection Topic whose repository was archived after its last Inspection
- **WHEN** the sweep's commit read reads the repository
- **THEN** the Inspection Repository is paused with the reason `archived`

#### Scenario: A pin finds the repository gone

- **GIVEN** an inspection Topic whose repository was deleted after its last Inspection
- **WHEN** a manual Inspection pins its commit
- **THEN** the Inspection Repository is paused with the reason `unavailable`, and the owner is sent the one notice

#### Scenario: A Fix Prompt sets no pause

- **GIVEN** an inspection Topic whose repository was deleted after its last Inspection
- **WHEN** a member opens a finding's Fix Prompt
- **THEN** the Fix Prompt shows, and the Inspection Repository is not paused

### Requirement: The picker offers each eligible kind

The Inspection choice SHALL open the shared picker for every signed-in user on web and mobile. Preview, creation and
subsequent pins SHALL require a supported manifest with source in its language in the selected module paths for Tech
Stack: a `package.json` with JS or TS source, or a `go.mod` with Go source. Unsupported choices SHALL grant no new
access.

#### Scenario: Mixed repository

- **WHEN** a reader chooses a JS package beside an unsupported workspace
- **THEN** identify the excluded code, offer the supported selection and obtain confirmation before starting

#### Scenario: Unsupported selection

- **WHEN** a selection contains only Python code
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge

#### Scenario: A Go module

- **WHEN** a selection contains Go source under a `go.mod`
- **THEN** offer Tech Stack for that selection

#### Scenario: Private access lost

- **WHEN** a public repository becomes private
- **THEN** pause the repository and require verified GitHub access before resuming

### Requirement: Selection uses the configured inspection size limit

Preview, create, edit, repeat inspection, sweep and pin SHALL apply identical kind and workspace rules, then select
whole files within INSPECTION_SIZE_LIMIT_BYTES, the limit that measured headroom sets. Prefer eligible manifests and
rulebook files, then production source, tests, fixtures including evals, examples, docs and generated files in order,
with UTF-8 path order within each group. Skip any file that does not fit and continue. Quote and reserve only the
selected work under existing pricing rules.

#### Scenario: Production sorts last by path

- **WHEN** a Quality selection is large enough that only one of `a.test.ts` and `z.ts` fits after required manifests and
  rulebooks
- **THEN** read `z.ts` and include the test in the skipped paths

#### Scenario: An exact fit

- **WHEN** eligible files total exactly the limit
- **THEN** include all files, display the limit in megabytes and record no size gap

#### Scenario: A smaller later file fits

- **WHEN** the selection is 50,000 bytes under the limit and the next files need 60,000 and 30,000 bytes
- **THEN** select the latter, which leaves 20,000 bytes unused, and name the omitted file and reason in the partial
  report
- **AND** preview, reservation, pin and snapshot agree regardless of archive order

#### Scenario: A smaller repository

- **WHEN** 14,800,000 eligible bytes are requested without workspace filters
- **THEN** read the whole eligible selection

#### Scenario: A quote changes

- **WHEN** a new pin would change the approved paid scope or price
- **THEN** obtain a fresh applicable confirmation or scheduled funding decision before charging

### Requirement: Workspaces are optional at every size

The picker SHALL show each workspace’s size and the running total against the limit. With no pick use the whole eligible
repository as input. With picks restrict input to those workspaces. Keep unknown paths invalid.

#### Scenario: A small pick

- **WHEN** the reader selects 12,400,000 eligible bytes
- **THEN** show 12.4 MB of the limit in megabytes and retain the choice

#### Scenario: An over-limit pick or no pick

- **WHEN** the requested scope holds 10,000,000 eligible bytes more than the limit
- **THEN** offer the selected subset and show how much fits before confirmation

#### Scenario: An invalid workspace

- **WHEN** a path names no detected workspace
- **THEN** refuse it without starting or charging
