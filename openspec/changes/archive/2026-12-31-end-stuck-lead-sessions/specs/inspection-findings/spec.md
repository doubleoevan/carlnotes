## MODIFIED Requirements

### Requirement: Judge evidence once for each repair

Carl SHALL apply the full verdict rules, include nearby callers and mapped deployment controls, and allow one follow-up on exact masked lines. Require visible citations for a rejection. Merge only verified reports needing the same change, including across subjects, before writing independent guidance.

#### Scenario: Two subjects identify the same repair
- **WHEN** two supported reports need the same change at the same operation
- **THEN** retain all cited sites and write guidance once
- **AND** keep a distinct repair at the same function separate

#### Scenario: A lead needs more evidence
- **WHEN** a lead remains open after the bounded follow-up
- **THEN** continue in a checkpointed session with the existing scoped read tools until the lead is decided, the pass is
  stopped or the session ends without progress
- **AND** include its usage and accept only verified reports or rejections with visible lines

## ADDED Requirements

### Requirement: A correction names the rule that an answer failed

Carl SHALL name the failed rule and explain it briefly in every correction, in the one follow-up of a file's judgment
and in a tool session. The rule SHALL come from a closed list that covers every refusal of every kind. A tool session's
correction SHALL name every rule that the session has failed, the last one first.

#### Scenario: The range of a report is over 200 lines

- **WHEN** a Quality report cites lines 1 to 683 of a file
- **THEN** refuse it and name the limit of 200 lines in the correction
- **AND** accept the corrected report on lines 280 to 290

#### Scenario: A report cites lines that the model has not seen

- **WHEN** one related site of a report comes from a search result alone
- **THEN** name the field and the number of the line, without its path

#### Scenario: A field breaks the report schema

- **WHEN** a field is missing, too long or holds a value that the schema refuses
- **THEN** name the field and the problem, with the limit of a text or a list that is too long

#### Scenario: A session fails two rules in turn

- **WHEN** a report cites an unseen line and the next one has a range over 200 lines
- **THEN** name both rules in the correction after the second report

### Requirement: A correction holds no private text

A correction SHALL hold only rule names, the field names of the report schema, its limits and the numbers of lines that
exist in a permitted file. It SHALL never repeat the answer, the verifier's reason, a path, a symbol or an unknown key.

#### Scenario: A report holds private text

- **WHEN** a refused report holds text from the repository or the model in any of its fields
- **THEN** keep that text out of the correction, the usage and the logs

### Requirement: The verifier decides on every complete answer

Carl SHALL check every complete answer of a tool session, whatever the session answered before. An answer of a wrong
model, a refusal and a cut-off answer SHALL never settle a lead.

#### Scenario: A valid answer follows two equal refusals

- **WHEN** a model sends a valid report after two equal refusals without calling a tool
- **THEN** accept the report

#### Scenario: Another model answers

- **WHEN** a model that may not decide for the kind sends a valid report
- **THEN** refuse it and count it as a refused answer

### Requirement: A tool session without progress ends

After three refused answers in a row without new evidence a tool session SHALL start once more, in a fresh conversation
that shows the lines it has read. After three more it SHALL end. Every session SHALL end at its 30th response. New
evidence is a line, a folder, a search result or a map result that the session has not seen. The lead of an ended
session SHALL stay unresolved, never rejected.

#### Scenario: A model repeats one refused answer

- **WHEN** a model sends the same refused report six times and reads nothing in between
- **THEN** start the session again after the third report and end it after the sixth
- **AND** go on with the next lead

#### Scenario: A model reads new lines between refused answers

- **WHEN** a model reads new lines or gets a new search result between two refused answers
- **THEN** count its refused answers from zero
- **AND** still end the session at its 30th response

#### Scenario: A model reads the same lines again

- **WHEN** a model repeats a read or a search between its refused answers
- **THEN** go on counting

#### Scenario: A worker restarts during a session

- **WHEN** a worker restarts after the second refused answer
- **THEN** count the next refused answer as the third
- **AND** start at zero for a checkpoint of the version before, which has no count

#### Scenario: Too many sessions of a subject end

- **WHEN** seven of the hundred leads of a subject end without a verdict
- **THEN** report the subject as incomplete
- **AND** report it as read, with the gap, if only five of them do

#### Scenario: The next Inspection meets an ended lead

- **WHEN** the lead of an ended session is still due in the next Inspection
- **THEN** give it one more session

#### Scenario: The usage shows the ended sessions

- **WHEN** a session ends without a verdict
- **THEN** count it by the public model name and the last failed rule in the usage of the Inspection

### Requirement: A code fence around a whole answer is no failure

Carl SHALL read a verdict, a Skill review and a file note that one code fence encloses. The schemas and the verifiers
SHALL still decide on the content.

#### Scenario: A fence encloses the whole answer

- **WHEN** a model returns a valid JSON array inside one code fence
- **THEN** check it as if the fence were not there

#### Scenario: Text follows the JSON

- **WHEN** an answer holds text before or after its JSON
- **THEN** refuse the answer, because that text can take it back
