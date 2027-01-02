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

### Requirement: A small read asks a lead again only if its judge would be shown something else

A small shared read SHALL ask a lead without a verdict. It SHALL ask a lead again if its file or a direct neighbor
changed, if its verdict depends on a file that changed or is gone, or if the request would now show a changed file that
the verdict doesn't depend on. That includes a changed limit that another lead of the same file hides. It SHALL also ask
a lead again if a tool call of its judge would now show something else. It SHALL carry every other verdict over without
a request.

#### Scenario: A new queue limit

- **GIVEN** a verdict that no setting limits a queue
- **WHEN** a commit adds a `compose.yaml` with a queue limit and changes nothing else
- **THEN** ask that lead again, and carry the verdicts on the database queries over

#### Scenario: An old settings file gains a deadline

- **GIVEN** a verdict that no setting gives a model call a deadline
- **WHEN** a commit adds `model_timeout: 30` to `config/app.yaml`
- **THEN** ask that lead again

#### Scenario: Another lead hides the limits

- **GIVEN** a worker and a query in one file, judged together and so without any settings file
- **WHEN** a commit adds a queue limit
- **THEN** ask the lead about the worker again and carry the verdict on the query over

#### Scenario: A quiet repository

- **WHEN** a small read follows a finished read and no file has changed
- **THEN** carry every verdict over

#### Scenario: A note that has to be written again

- **GIVEN** an unchanged file whose note has expired
- **WHEN** a small read writes its note again
- **THEN** ask the leads of that file again

#### Scenario: A lead that was open during the deploy

- **GIVEN** a small read that an earlier release started, with an open lead that this release would not ask again
- **WHEN** this release continues the read
- **THEN** ask nothing about that lead and keep its last verdict
- **AND** keep every verdict that the started read has given

### Requirement: A verdict depends on a file as far as its request shows it

A verdict SHALL depend on the content of its own file and of each linked file that the request shows lines of. It SHALL
depend only on the name of a linked file that the request just names, so that a changed one asks nothing again and a
deleted one does. A file that moves from a name to shown lines SHALL ask the lead again. A search for a name SHALL count
with its matches in every file of the repository.

#### Scenario: A settings file that the request only names

- **GIVEN** eight settings files beside a worker, of which its request shows six and names two
- **WHEN** a commit changes one of the two named files
- **THEN** carry the verdict over
- **AND** ask the lead again once a commit deletes that file

#### Scenario: A changed line that names a package

- **GIVEN** a verdict on an unused package that seven files name, in a request that may look into only one of them
- **WHEN** a commit changes the line of that file that names the package
- **THEN** ask the lead again

#### Scenario: A verdict from before this rule

- **GIVEN** a verdict that depends on the content of every linked file
- **WHEN** one of these files changes
- **THEN** ask the lead again once and store the new verdict with this rule

#### Scenario: A rollback

- **GIVEN** a verdict that depends on the name of a file
- **WHEN** an earlier release starts the next Inspection
- **THEN** read the verdict without an error, and at most ask its lead again

### Requirement: A verdict depends on what the judge's own tool calls showed

The verdict of a judge that used tools SHALL list each different tool call with a digest of what it showed, also for a
search without a match and for a refused call. A small read SHALL make these calls again with the same input, over the
files that the lead may see now, and SHALL ask the lead again at the first one that shows something else. A verdict
without such a list SHALL depend on every file of the repository.

#### Scenario: A search that found nothing

- **GIVEN** a verdict that rests on a search without a match
- **WHEN** a commit adds the first match
- **THEN** ask the lead again

#### Scenario: A match that the judge may not see

- **GIVEN** a judge of a query, which may see only the files about the database
- **WHEN** a commit adds the searched name to a file that is not about the database
- **THEN** carry the verdict over

#### Scenario: A match after the shown ones

- **GIVEN** a search that showed 20 of 30 matches
- **WHEN** a commit adds a match after these 20
- **THEN** carry the verdict over
- **AND** ask the lead again if the judge had also looked at the next 20 matches

#### Scenario: A verdict from before this rule

- **GIVEN** a verdict of a judge that searched, without a list of its tool calls
- **WHEN** any file changes
- **THEN** ask the lead again once and store the new verdict with its list

#### Scenario: A judge that was searching during the deploy

- **GIVEN** a judge that began its tool calls in an earlier release
- **WHEN** this release continues with it
- **THEN** store its verdict without a list, because the first calls are unknown

#### Scenario: A rollback after this rule

- **GIVEN** a verdict with a list of tool calls
- **WHEN** an earlier release starts the next Inspection
- **THEN** read the verdict without an error, and ask its lead again after any changed file

### Requirement: A moved line or another size is no new evidence

The comparison of a repeated tool call SHALL leave out the sizes in a folder list and the line numbers of a search and
of the repository map, because an edit elsewhere in a file moves them.

#### Scenario: A longer file in a listed folder

- **GIVEN** a judge that listed the root folder
- **WHEN** a commit makes a file in it longer and adds a file to a folder below it
- **THEN** carry the verdict over
- **AND** ask the lead again once a commit adds a file to the root folder itself

#### Scenario: A new line above a match

- **GIVEN** a judge that searched for a name and read none of the files with a match
- **WHEN** a commit adds a line above one of the matches
- **THEN** carry the verdict over
- **AND** ask the lead again once a commit adds another line with that name

#### Scenario: A declaration that moves

- **GIVEN** a judge that looked up a folder in the repository map
- **WHEN** a commit moves a declaration of that folder to another line
- **THEN** carry the verdict over
- **AND** ask the lead again once a commit adds a declaration to that folder

### Requirement: A model switch pays for no unchanged file

After a switch an incremental read SHALL send the files that it would have sent without the switch, on the new model. A
file outside that selection SHALL count as covered by the baseline, also if the new model has no note for it. A note
SHALL stay with the model that wrote it. After a switch back, the notes that still match SHALL be used again.

#### Scenario: The new model has no notes

- **GIVEN** a full read on Opus that wrote a note for each of 500 files
- **WHEN** the owner switches to a model that also writes notes and one file changes
- **THEN** the read sends that file and its neighbors and none of the other files, and its price counts the same files

#### Scenario: A switch back

- **WHEN** the owner switches from Opus to Fable and back, with one incremental read in between
- **THEN** the next read on Opus uses every Opus note that still matches and pays for none of those files again

#### Scenario: A read by a model without notes

- **WHEN** an incremental read by a model that writes no notes comes between two reads by a model that does
- **THEN** the later read still knows the notes and the decisions of the earlier one

### Requirement: A takeover copies the file notes

Before a Topic gets a new owner, its file notes SHALL be copied to that person in batches, each with a new encrypted
payload that names them. A copy SHALL keep the end date of its original and SHALL count only once the Topic is theirs.
The old owner's notes SHALL stay as long as another Inspection of theirs uses them. An owner's pause SHALL delete no
file note.

#### Scenario: A copy keeps its age

- **WHEN** a note that ends in 12 days is copied
- **THEN** the copy ends on the same day

#### Scenario: A deploy stops the copy

- **WHEN** the server stops after the second batch
- **THEN** the old owner still has every note, the copies have no effect, and the next try copies only what is missing

#### Scenario: One kind moves and three stay

- **WHEN** Performance is taken over while Code Quality, Tech Stack and Security stay
- **THEN** both owners read their next change with the notes that they share, and the three reuse theirs

#### Scenario: A withdrawn offer

- **WHEN** an offer ends after a part of the notes was copied
- **THEN** the copies are deleted by the clean-up of file notes
