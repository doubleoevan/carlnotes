# Spec Delta

## ADDED Requirements

### Requirement: A small read asks a lead again only if its judge would be shown something else

A small shared read SHALL ask a lead without a verdict. It SHALL ask a lead again if its file or a direct neighbor
changed, if its verdict depends on a file that changed or is gone, or if the request would now show a changed file that
the verdict doesn't depend on. That includes a changed limit that another lead of the same file hides. It SHALL carry
every other verdict over without a request.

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
