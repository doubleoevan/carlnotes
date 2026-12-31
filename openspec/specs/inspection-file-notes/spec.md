# inspection-file-notes Specification

## Purpose
Reuse a verified read of an unchanged file across authorized Inspections. Keep the note private, preserve every lead and fall back to the ordinary finder when a file cannot produce a usable note.

## Requirements

### Requirement: Reuse only a file’s own evidence

Carl SHALL reuse encrypted notes only for the same authorized owner, numeric repository, path, bytes, model, prompt, local hints and policy. Cross-file facts SHALL never change the discovery key. Preserve every lead and charge each attempted call to its own payer.

#### Scenario: A different kind reads the same files
- **WHEN** a second eligible kind selects unchanged files
- **THEN** reuse the matching notes and rebuild the selected map evidence without another paid discovery read

#### Scenario: A note includes source text
- **WHEN** a prose field contains code marks or a copied source line
- **THEN** remove the marks or line locally and keep the valid facts and leads
- **AND** reject secret-bearing text before and after cleaning

#### Scenario: A file has no valid note after two attempts
- **WHEN** a file is still missing a note after two settled attempts
- **THEN** run the established finder for that file with the authorized map and controls
- **AND** count verified coverage without storing a fabricated note or forcing a full read of existing Topics

### Requirement: Skill changes preserve the discovery read
The system SHALL keep entry data, package bindings added for Skills, review history and publication identity out of file discovery, local hints and the identity of a reusable note. Deliver matching entries only to analysis. A package name in note prose needs independent confirmation.

#### Scenario: A new entry for an unchanged file
- **WHEN** a new entry is published between two eligible Inspections with identical file inputs
- **THEN** preserve the discovery prompt, hints, digest and cached note, pay for no new discovery and schedule the new entry for analysis

#### Scenario: Partial discovery
- **WHEN** a package use has no usable note or the note names a different package
- **THEN** use the source reader's verified binding, preserve the existing fallback and create no synthetic note or lead

### Requirement: Swift works on both finding paths
A qualified platform read SHALL cover each selected Swift file once across authorized kinds. Its masked local facts and leads SHALL support later judgments with fresh map evidence. An unqualified deployment, customer key, compatible ordinary incremental pass or existing subject session SHALL keep the ordinary finder. Both paths SHALL cover the same eligible Swift code and dependency checks.

#### Scenario: A caller changes
- **WHEN** three eligible kinds read a commit, a later edit changes only a caller and the selection then expands
- **THEN** matching notes are reused, discovery reads only changed or newly uncovered inputs and each due judgment sees current relationships

#### Scenario: Reading a file fails twice
- **WHEN** two settled attempts leave a range with no valid answer
- **THEN** the ordinary finder covers missing work with masked evidence and no invented note
- **AND** Tech Stack checks packages even if the valid notes have no leads

#### Scenario: Ordinary compatibility
- **WHEN** an eligible model follows a compatible ordinary baseline with no file notes
- **THEN** the next incremental read keeps its ordinary selection and quote until a qualified full pass establishes note reuse

### Requirement: An interrupted Swift pass keeps its evidence
A deployment SHALL preserve authorized pins, prior sessions, finished steps, findings and charges. A resumed pass SHALL retry only due work and settle each physical call once. No model SHALL inherit another model's checkpoint. A paid read SHALL deliver its report even across coverage gaps.

#### Scenario: Interruption between discovery and judgment
- **WHEN** the worker restarts after a note or finding settles and before the next judgment
- **THEN** the resumed pass reuses that step and its charge, restores the remaining work and sends at most one report email

#### Scenario: A dependency stays down
- **WHEN** independent work succeeds but a source remains unavailable after retries, permitted fallback and recovery
- **THEN** retain the findings, Fix Prompts, coverage, report card, episode and film
- **AND** grade only completed subjects
- **AND** retain the last complete baseline, unless only package lookups are missing

### Requirement: File batches and judgments run side by side

The shared read SHALL keep at most eight requests of one Inspection open at once, for file batches and for judged files.
The first request of each phase SHALL run alone until its answer is saved. Files SHALL start in priority order, and one
file's requests SHALL run one after another. Each answer SHALL commit its notes, verdicts, usage and charge together.
The order of the answers SHALL NOT change a note, finding, verdict or total.

#### Scenario: A large read starts

- **WHEN** an Inspection has twelve file batches to read
- **THEN** send the first batch alone and at most eight of the others at once

#### Scenario: Answers arrive in another order

- **WHEN** the provider answers the third file before the first
- **THEN** save each answer once and return the same notes, findings, verdicts and totals as one request at a time

#### Scenario: A request depends on the reports of an earlier file

- **WHEN** a correction or a tool session starts while an earlier file that can report a finding at its lines is open
- **THEN** wait for the earlier file, so its reports are known to the later request
- **AND** let a first judgment wait only for the files that can report the same repeated query

#### Scenario: The remaining Budget cannot hold every open request

- **WHEN** a request's hold does not fit beside the holds of the open requests
- **THEN** send it again once the open requests have settled, and send the rest one at a time
- **AND** end the pass at its Budget only if the hold does not fit alone

#### Scenario: The pass must end while requests are open

- **WHEN** a Stop, the time limit, the Budget or an outage ends the pass with several requests open
- **THEN** start no new request and save every open answer with its notes and charge before the pass ends

#### Scenario: The provider stays down

- **WHEN** one file's request fails three times in a row on a rate limit or an unavailable provider, or the provider
  refuses it for another reason without a charge
- **THEN** pause the Inspection, and resume it from the saved answers within its time limit

#### Scenario: A short incident meets every open file

- **WHEN** eight open requests of different files each fail once or twice on an unavailable provider
- **THEN** send each of them again and do not pause the Inspection

#### Scenario: Two kinds read the same files

- **WHEN** two kinds of one repository read side by side
- **THEN** each file is paid for once, and neither Inspection blocks the other

### Requirement: A file that one Inspection gives up is free for the others

An Inspection SHALL release its claim on a file once a range of it has failed twice and none of its file reads is open.
Another Inspection of the same owner and repository SHALL then read the file at its own charge. A late answer of the
first Inspection SHALL NOT replace the new reader's note or end its claim.

#### Scenario: Another Inspection waits for the file

- **WHEN** a Performance Inspection has given up a file and still judges the others, and a Security Inspection waits for
  that file
- **THEN** the Security Inspection reads that file alone and goes on before the Performance Inspection ends

#### Scenario: File reads are still open

- **WHEN** an Inspection has given up a file while other file reads are open
- **THEN** it keeps the claim until these reads have ended, so no two Inspections pay for one file

#### Scenario: The worker restarts after the read

- **WHEN** an Inspection that has given up a file restarts
- **THEN** it releases the file without another read, also a claim that an earlier version left in place
- **AND** it goes on without waiting for the new reader, which keeps its claim and saves its note

#### Scenario: The next Inspection fails on the file too

- **WHEN** two reads of the file fail in each of the two Inspections
- **THEN** each one sends the file to the ordinary finder
- **AND** if the finder cannot read it either, that Inspection ends with the subjects of the file as unfinished

#### Scenario: One Inspection saves while the other one asks

- **WHEN** an Inspection saves the notes of several files while another one asks for the same files
- **THEN** both succeed at their first attempt
