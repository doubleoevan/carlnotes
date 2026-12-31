# Spec Delta

## MODIFIED Requirements

### Requirement: Baselines advance only on success

A finished read SHALL save a versioned map, architecture note and evidence-backed module notes. Full reads replace
prior notes and incremental reads revise affected evidence and retire deleted references. A read is finished if its
finding pass read every area to its end and each gap of its report is a missed follow-up check. The follow-up checks are
the recheck of an earlier issue, the second check of an issue with its fix guidance, and the package lookups. In this
spec a complete read or baseline is a finished one, and a partial refresh is one that did not finish.

A finished read SHALL become the baseline with its commit and full-read date, even if its report is partial. Within its
limit for checks, the next Inspection SHALL make the follow-up checks that the baseline's Inspection missed, also in
files that did not change. Any other gap, such as an unfinished area, an outage, a Stop, a spent Budget or an incomplete
architecture read, SHALL store no read and SHALL retain the last complete baseline and full-read date. After it, select
the next mode exactly as after a Budget stop, independently of checkpoint eligibility.

#### Scenario: Resume

- **WHEN** a verified commit changes one module
- **THEN** preserve unrelated notes and publish updated edges, lines and citations together

#### Scenario: Interrupted update

- **WHEN** a read fails, loses its write race or stops short of required coverage
- **THEN** preserve the last usable baseline and its full-read date

#### Scenario: An error leaves partial coverage

- **WHEN** an owner requests the same commit after a partial report
- **THEN** allow a new Inspection, apply Budget-stop planning and consider only verified compatible progress for reuse
- **AND** after a finished read, plan an incremental read that judges no file again and makes the missed checks

#### Scenario: No earlier complete report

- **WHEN** the only prior read did not finish
- **THEN** plan a full read without promoting that result to a baseline

#### Scenario: Missing files

- **WHEN** a selected file was skipped or crashed the reader
- **THEN** do not infer a removal or retire evidence for that file

#### Scenario: One second check has no answer

- **GIVEN** a full read that finished every area and reported 255 issues
- **WHEN** one of their second checks gets no usable answer
- **THEN** the report is partial and names the gap, and the read becomes the baseline
- **AND** after a commit whose changes fit the read allowance, the next Inspection is incremental, judges what changed
  and makes that check

#### Scenario: An earlier issue may have moved

- **WHEN** a finished read cannot verify an earlier issue, because its file is gone and another file names its symbol
- **THEN** the issue stays open, the report is partial, and the read becomes the baseline

#### Scenario: A package has no readable release notes

- **WHEN** the registry or the release notes of one package cannot be read
- **THEN** the report is partial, and the read becomes the baseline
- **AND** no takeaway is retired on the incomplete package list
- **AND** the next Inspection looks up every package again

#### Scenario: A missed check beside an unfinished area

- **WHEN** one area was not read to its end and one second check is missing
- **THEN** store no read and keep the last complete baseline

### Requirement: An incremental Performance read follows changes to guardrails and worker placement

Performance SHALL follow changes in both directions between a call and its controls, and between a job, worker, queue, capacity signals and release. Include added, changed, renamed and removed definitions even without an import edge. Keep mandatory rechecks and the existing expansion limits. Require a fresh full-read estimate when the necessary evidence exceeds them.

#### Scenario: Only a proxy setting changes

- **GIVEN** a model call inherited its only deadline from a proxy
- **WHEN** the proxy drops that deadline and the call is unchanged
- **THEN** the incremental read checks the call, its callers and the current route for another effective deadline
- **AND** it can discover a new Inspection Finding at the unchanged call site

#### Scenario: Only the deployment or queue signal changes

- **WHEN** a release separates a long job from the interactive worker or a backlog alert starts watching the queue
- **THEN** the read revisits the unchanged registration and any affected Inspection Findings
- **AND** a later removal of that control also brings the registration back into the read

#### Scenario: Changes outside either new subject

- **WHEN** only an unrelated module changes
- **THEN** the static pre-pass on the full selection determines both subjects’ applicability without saved coverage references
- **AND** the report uses the whole selection to determine coverage even when the diff contains no relevant lines

#### Scenario: Required evidence cannot fit

- **WHEN** following a shared helper to every affected caller would exceed the existing byte allowance
- **THEN** the planner selects a full read for insufficient coverage and applies the existing estimate and confirmation rules
- **AND** an unfinished or failed read never advances the last complete baseline
