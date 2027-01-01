# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
