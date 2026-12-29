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
