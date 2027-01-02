# Spec Delta

## ADDED Requirements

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
