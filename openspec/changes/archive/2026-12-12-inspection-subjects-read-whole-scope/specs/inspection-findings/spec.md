# Spec Delta

## ADDED Requirements

### Requirement: A subject session ends only once its scope is read or its share is spent

A Performance, Quality, or Security subject session SHALL NOT end on the model's final message while a file in its
scope is unread and the subject has not spent its share of the Budget. The scope is the files given to the finder. A
file SHALL count as read once the session has read any of its lines. The pass SHALL tell the model how many files are
unread and name the next ones, the subject's static-check candidates first and then the files with the most callers.

#### Scenario: The model ends a subject after reading 13 of 2,400 files

- **GIVEN** a Security subject with 2,400 files in scope and most of its share left
- **WHEN** the model sends a final message after reading 13 files
- **THEN** the subject SHALL NOT end
- **AND** the next turn SHALL tell the model 2,387 files are unread and name the next files to read

#### Scenario: The model reads its whole scope

- **WHEN** a subject has read every file in its scope and the model sends a final message
- **THEN** the subject SHALL end as finished with that message's risk places

#### Scenario: Risk places from an early final message are kept

- **WHEN** the model names risk places in a final message that does not end the subject
- **THEN** those risk places SHALL be kept with the subject's final risk places

#### Scenario: A session that reads every subject at once

- **WHEN** a combined incremental session or a single-session pass sends a final message with selected files unread
- **THEN** the session SHALL NOT end and SHALL be told which files are unread

### Requirement: A session's record of reads counts only reads that ran and stays bounded

A file read SHALL count only once its tool call ran and returned no error, so a call of a turn cut off at its output
limit and a read that failed SHALL NOT count. A session's first message SHALL count the files in scope and the files
read, and name only the most recent reads and the next unread files, never every file read.

#### Scenario: A truncated turn holds a file read

- **WHEN** a turn is cut off at its output limit with a call that reads an unread file
- **THEN** that file SHALL stay unread

#### Scenario: A file read fails

- **WHEN** a call to read an unread file returns an error
- **THEN** that file SHALL stay unread

#### Scenario: A session restarts after reading 2,200 files

- **WHEN** a new conversation of a subject that has read 2,200 files starts
- **THEN** its first message SHALL say how many files are in scope and that 2,200 were read, and name only the last
  50 reads and the next 100 unread files

### Requirement: The pass's Budget is shared among the subjects still to run

When a subject session starts, its share SHALL be the Budget the pass has left divided by the number of subjects still
to run, that subject included. A subject that reaches its share SHALL get one last step with no tool calls and SHALL be
recorded as unfinished. A subject that ends under its share SHALL leave the rest to the subjects after it. A session
that reads every subject at once SHALL have the whole Budget.

#### Scenario: The first subject cannot spend the others' share

- **GIVEN** a Security pass with a Budget of 6,000 cents and six subjects
- **WHEN** the first subject has spent 1,000 cents with files still unread
- **THEN** it SHALL get one last step, be recorded as unfinished, and the second subject SHALL start

#### Scenario: Money a subject leaves goes to the subjects after it

- **GIVEN** a pass with a Budget of 6,000 cents whose first subject read its whole scope for 400 cents
- **WHEN** the second subject starts
- **THEN** its share SHALL be 1,120 cents, 5,600 cents divided among the five subjects left

#### Scenario: A pass with an unfinished subject is not finished

- **WHEN** a subject is recorded as unfinished and the pass ends
- **THEN** the Inspection SHALL record that its pass stopped at its Budget and show as a Partial read

#### Scenario: A final message that crosses the share

- **GIVEN** a subject with files in its scope unread
- **WHEN** the turn of the model's final message brings the subject to its share
- **THEN** the subject SHALL end without another turn and be recorded as unfinished

### Requirement: A finding pass ends at its time limit

A finding pass SHALL have a time limit of two of its stage's attempts, counted from its first run and kept across
retries, so the last attempt's time is left for the architecture read and for an attempt that failed. A session that
reaches the limit SHALL get one last step with no tool calls, the pass SHALL end after it, and every subject not yet
read SHALL be recorded as unfinished.

#### Scenario: A large repository's pass runs out of time before its Budget

- **GIVEN** a Security pass whose third subject is reading when the time limit passes
- **WHEN** that subject's last step ends
- **THEN** the pass SHALL end without starting the fourth subject
- **AND** the third through sixth subjects SHALL be recorded as unfinished and the Inspection shown as a Partial read

### Requirement: A subject that makes no progress is recorded as unfinished

A reminder after a final message and a restart after a refused, failed, or truncated turn SHALL each count as one
continuation. If a subject has three continuations in a row without reading a new file in its scope, the pass SHALL end
that subject, record it as unfinished, and start the next subject. A read of a file outside the scope or of a file
already read SHALL NOT count as progress.

#### Scenario: The model keeps ending without reading

- **GIVEN** a subject with unread files whose model has been told twice which files to read
- **WHEN** the model sends a third final message in a row without reading a new file in its scope
- **THEN** the subject SHALL end, be recorded as unfinished, and the next subject SHALL start

#### Scenario: A continuation that leads to new reads starts the count again

- **WHEN** the model reads a new file in its scope after a continuation and later sends another final message
- **THEN** that final message SHALL count as the first continuation in a row

### Requirement: A finding pass reuses only its own Inspection's checkpoint

A finding pass SHALL resume only from a checkpoint object written by its own Inspection. A checkpoint object that names
another Inspection or no Inspection SHALL be read as absent, and the pass SHALL start at its first step.

#### Scenario: A checkpoint written before checkpoints named their Inspection

- **GIVEN** a checkpoint object with no Inspection id whose pass ended
- **WHEN** a new Inspection pins the same commit with the same module paths
- **THEN** its pass SHALL start at its first step and read the repository

## RENAMED Requirements

- FROM: `### Requirement: A refusal by the model ends the finding pass as a limit does`
- TO: `### Requirement: A refused, failed, or truncated turn restarts its subject`

## MODIFIED Requirements

### Requirement: A refused, failed, or truncated turn restarts its subject

A refused turn, a request that fails after its retries, a truncated turn whose retry is also truncated, and a final
message with no text while files in scope are unread SHALL NOT end the subject. The subject SHALL start again in a
fresh conversation that keeps its record of the files read and its verified findings, as a continuation that the
no-progress rule counts. The inspection SHALL retain a partial result when any subject was left unfinished. A refusal
alone SHALL NOT mark any issue fixed.

#### Scenario: The model refuses mid-pass

- **GIVEN** a subject has produced three verified findings
- **WHEN** the model refuses its next turn
- **THEN** keep the three findings and start the subject again in a fresh conversation with its record of files read

#### Scenario: A stored finding the pass had not reached

- **WHEN** a refused session leaves an existing issue unreported
- **THEN** recheck it and keep its status unless the recheck verifies a change

#### Scenario: A subject repeatedly returns a truncated response

- **WHEN** the retry of a truncated response also ends early
- **THEN** start the subject again in a fresh conversation with its record of files read and its share left

#### Scenario: The model ends a session with no text

- **GIVEN** a subject with files in its scope unread
- **WHEN** the model's final message holds no text
- **THEN** start the subject again in a fresh conversation instead of answering that message with the files left
