## ADDED Requirements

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
