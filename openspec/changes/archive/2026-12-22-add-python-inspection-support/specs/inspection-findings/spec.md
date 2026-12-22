## MODIFIED Requirements

### Requirement: A pass that a new reader version interrupts ends with a report

A finding pass that a worker stop leaves unfinished SHALL end with a report if the next worker runs another map or
rules version. A full read SHALL continue from its checkpoint. An incremental read whose baseline has an earlier map
version SHALL finish its finding pass on the selection it pinned, publish its report with a gap that says the earlier
read could not be compared, and leave the Topic's next Inspection a full read. An incremental read that pinned no
selection before the deploy SHALL continue with a full read for reason `baseline`. No stored paid step SHALL be paid for again.

#### Scenario: A full read crosses the deploy

- **GIVEN** a full read stopped at step 40 with 900 cents spent under the earlier policy key
- **WHEN** a worker with a new map and rules version takes it over
- **THEN** it resumes at step 40 on the files it committed and the subject scopes it froze, with 900 cents spent
- **AND** the report is complete and each step is charged once
- **AND** its read evidence records the policy key that the pass started under

#### Scenario: An incremental read crosses the deploy

- **GIVEN** an incremental read with a verified finding, one finished subject, a pinned selection and a version 1
  baseline
- **WHEN** a worker with map version 2 takes it over
- **THEN** it finishes the other subjects on the pinned files and charges each stored step once
- **AND** it publishes one report with that finding and every subject graded
- **AND** the report records a gap that says the earlier read could not be compared
- **AND** the Topic keeps its baseline, and its next Inspection is a full read

#### Scenario: No paid step yet

- **WHEN** the deploy interrupts an incremental read before any attempt pinned its selection
- **THEN** the worker binds the full plan with reason `baseline` before its first finding step
- **AND** it reads every applicable subject, charges each step once and publishes its report

#### Scenario: A Tech Stack ranking was already paid for

- **GIVEN** a checkpoint that holds a paid ranking of package changes
- **WHEN** the new rules change the call sites that the ranking was scored on
- **THEN** the report keeps the verified order with no second ranking call

## ADDED Requirements

### Requirement: An issue reported in two subjects counts once

Every Inspection kind SHALL merge reports across subjects and primary files when their original citations overlap and their mechanisms describe the same discrepancy. Prefer higher verified severity, then impact, then direct code evidence. Retain the citations and related subjects. Count and grade the issue once, including on recovery. The pass SHALL record both locations and why overlapping reports stayed separate.

#### Scenario: The code and the glossary disagree about rounding

- **WHEN** Naming and comments and Agent readiness both cite the same omitted rounding step
- **THEN** the report shows one issue and one Fix Prompt with the second subject listed on the issue
- **AND** another issue on the same line with a different mechanism stays separate with a stored reason

#### Scenario: The guide and the code use different primary files

- **WHEN** the code report cites a numbered guide line and the guide report verifies that line
- **AND** both explain the same rule, symbol and worked conversion
- **THEN** keep one issue and both original sites
- **AND** never use a citation inherited from a merged report to match a third issue

### Requirement: Verification preserves the evidence for shared workers

Performance SHALL check a selected dispatch with a known duration and shared capacity against its registration, caller and deployment controls. An incremental recheck SHALL consider a selected static dispatch with no open issue. The static observation alone SHALL NOT create a finding.

#### Scenario: A watch changes beside an unchanged shared worker

- **WHEN** an incremental selection includes a neighboring dispatch which the previous read missed
- **THEN** verify its full pinned evidence, keep the original selection and require confirmation before reporting
- **AND** never repeat a saved decision or convert an isolated queue into a shared one

### Requirement: A partial read records its reason

A partial report and its fixture result SHALL record a nonempty list of coverage gaps even after all subjects finished.

#### Scenario: An earlier issue cannot be confirmed

- **WHEN** the finder finishes and a recheck has no usable decision
- **THEN** keep the earlier issue open and record an earlier recheck gap separately from architecture and guidance

### Requirement: A negative judgment cites the pinned evidence

Verification, guidance and rechecks SHALL retain a short reason and the proposed file and line for each rejected or removed finding. Guidance and model rechecks SHALL use Fable for Performance, Quality and Tech Stack and Opus for Security. An independent writing task MAY use another model only when it cannot remove an issue.

#### Scenario: The code contradicts a locally verified finding

- **WHEN** a judgment explains a contradiction and quotes the exact line of code in the pinned evidence it received
- **THEN** the read may remove the finding and SHALL save the stage, outcome, reason, finding location and contradiction location

#### Scenario: Guidance disputes an issue without a valid citation

- **WHEN** a negative judgment gives no contradiction, quotes a stale line or cites evidence outside the supplied context
- **THEN** keep the verified issue and record the doubt
- **AND** require independent confirmation before admitting any previously unverified static candidate

#### Scenario: A different deployment answers a recheck

- **WHEN** the served model cannot make the decision for this kind
- **THEN** disregard the judgment, preserve the prior issue and account for the call

### Requirement: Verification preserves qualifying evidence

Verification SHALL normalize qualifying naming reports to `<module>` for the module containing their cited lines. Each evidence kind SHALL retain its distinct-site minimum. For every kind, verification SHALL clamp a trailing end beyond the file only when the remaining citation matches pinned text. The private result SHALL record the correction.

#### Scenario: The reviewer names a function in a group

- **WHEN** the reviewer names a function and cites three distinct ordinary examples in one module
- **THEN** accept the group under the same module fingerprint as an explicit `<module>` report

#### Scenario: A group cannot be formed

- **WHEN** a citation falls outside the module or evidence is missing
- **THEN** identify the outside paths, missing or blank lines, absent evidence kind or distinct site shortfall

#### Scenario: Only the submitted end overruns the file

- **WHEN** a three-line file supports the cited text and focus of a range from line 1 to line 4
- **THEN** store lines 1 through 3 and record the submitted and corrected ends
- **AND** reject an invalid start, focus, width, symbol boundary or text mismatch on a primary or supporting site

### Requirement: Opus attempts preserve findings and identify the serving model

The Inspection SHALL record the model and charge of each attempt, preserve verified evidence when a response cannot be used and keep fallback on the original payer and provider.

#### Scenario: A locked output fails twice
- **WHEN** Opus 5.6 returns a schema enforcement stop or its Bedrock 400 equivalent
- **THEN** retry once before calling 5.5 and never consume an incomplete answer

#### Scenario: Security or cybersecurity content receives a refusal
- **WHEN** a defensive Security read or a cybersecurity check receives a cyber refusal on 5.6, including a Security refusal without a category
- **THEN** repeat that call on 5.5 with the original safeguards and no automatic 4.8 route

#### Scenario: The owner's key cannot meet the retention requirement
- **WHEN** a customer provider rejects 5.6 for data retention
- **THEN** keep that Inspection on verified 5.5 after a resume, explain it in the report and leave the account unchanged
