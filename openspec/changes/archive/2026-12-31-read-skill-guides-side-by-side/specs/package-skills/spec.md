## ADDED Requirements

### Requirement: Read every waiting Skill job side by side

Each unfinished Skill job SHALL run in a workflow of its own until its sections are read, its allowance is used up, or
its Skill is paused or withdrawn. The number of jobs that run at the same time SHALL be limited. A Journal update SHALL
never wait behind a Skill job.

#### Scenario: Several Skills wait

- **WHEN** more Skills wait than there are slots
- **THEN** every slot runs a job, each run that ends gives its slot to a waiting job, and a Journal update still starts
  at once

#### Scenario: A new Skill is saved

- **WHEN** an admin saves a public Topic with a package
- **THEN** the package's guide starts after the save is committed and never delays or fails the save

#### Scenario: A start fails

- **WHEN** a job cannot start after a save or in a sweep
- **THEN** report the failure, start the other jobs and start this one in the next sweep

#### Scenario: A job is started twice

- **WHEN** a sweep starts a job that is already running
- **THEN** the running job goes on alone

#### Scenario: A guide takes longer than one activity

- **WHEN** a run's time for new requests is over before every section is read
- **THEN** the job goes on in another run and pays for no section twice

#### Scenario: A worker stops during a guide

- **WHEN** a deploy or a restart stops the worker that reads a guide
- **THEN** the request in flight is saved, no other one starts there and another worker goes on with the next section

#### Scenario: A request is cut off

- **WHEN** a worker ends before a request settles
- **THEN** its hold stays on the allowance, the request is never sent again and its section is read in a later pass

#### Scenario: The provider refuses a request

- **WHEN** the model provider refuses a request for its rate limit
- **THEN** its hold is released and the job sends the request again after a wait

#### Scenario: A guide takes too long to collect

- **WHEN** a documentation page keeps the collection busy past its time limit
- **THEN** only that collection stops, every other job and Scan of the worker goes on, and the job tries again later

#### Scenario: GitHub refuses a request for the guide

- **WHEN** GitHub refuses or fails a request while a job collects its sections, or the worker has no GitHub token
- **THEN** the job stays open and tries again later, and a job that is a day old closes with what was found

#### Scenario: A guide cannot be read

- **WHEN** a guide's page fails while a job collects its sections
- **THEN** the job reads its other sections, tries that guide once more and closes without it only if it fails again,
  whatever worker runs the job next

#### Scenario: Another account scans the Topic

- **WHEN** a Scan of a Skill Topic belongs to an account that does not own the Topic
- **THEN** no job starts for that Scan

#### Scenario: A Topic is deleted during a request

- **WHEN** a Topic is deleted while a request for its guide is in flight
- **THEN** the request settles, its cost is saved without the Topic and no other request starts

#### Scenario: A Skill is withdrawn during its guide

- **WHEN** an admin clears the package while its guide is read
- **THEN** no other request starts, the job stays open and the package's next Topic goes on with the same receipts and
  allowance
