## MODIFIED Requirements

### Requirement: A stopped worker resumes the finding pass at its stored step

The pass SHALL commit the active conversation, including compaction blocks, in the encrypted private cursor with its step charge before queuing the checkpoint with the exact messages, step number and Budget. Loss of the object SHALL NOT repeat a committed tool turn. Only the step number goes in heartbeat details. A worker retry SHALL restore compatible saved progress and reconcile newer receipts before continuing. A reaper with publishable evidence SHALL finalize it.
A worker told to stop SHALL send no new request of the pass and SHALL save the open ones within its shutdown grace. The
checkpoint SHALL hold the conversation of every file that is still open. A pass SHALL resume from a checkpoint of the
previous release.

#### Scenario: A deploy stops the worker mid-pass

- **GIVEN** a finding pass whose checkpoint object holds step 230 and a Budget with 4,200 cents spent
- **WHEN** a deploy stops the worker and the activity is tried again
- **THEN** the pass SHALL resume at step 230 from the stored messages
- **AND** the findings reported and verified before the stop SHALL be kept
- **AND** the Budget SHALL start at 4,200 cents spent

#### Scenario: The reaper starts the Inspection again

- **WHEN** a workflow has no usable work or spend yet and qualifies for its first restart
- **THEN** reuse the pinned commit and uncharged preparation steps without creating a second row

#### Scenario: The reaper finds an interrupted Inspection

- **WHEN** a lost workflow left usable reports at step 31 with 1900 cents spent
- **THEN** publish them once as partial with the recorded spend

#### Scenario: Heartbeat details hold the step number alone

- **WHEN** the finding pass finishes a step and sends its heartbeat
- **THEN** the heartbeat details SHALL hold the step number
- **AND** they SHALL hold no messages and no Budget

#### Scenario: An assistant message is stored as returned

- **WHEN** the finding pass writes a step whose assistant message holds a tool call
- **THEN** the checkpoint object SHALL hold that message exactly as the model returned it
- **AND** a resumed pass SHALL send it back unchanged

#### Scenario: A pass resumed after a compaction

- **GIVEN** a checkpoint object whose latest assistant message holds a compaction block
- **WHEN** the pass resumes from it
- **THEN** it SHALL send the compaction block back as returned, and the model SHALL accept the turn

#### Scenario: A resumed pass keeps the same limits

- **GIVEN** a finding pass with a Budget of 10,200 cents that resumed with 10,000 cents spent
- **WHEN** its calls after the resume cost 200 cents more
- **THEN** it SHALL stop as a pass that reached its Budget does

#### Scenario: A lagging upload

- **WHEN** a worker dies with step 30 saved but 31 and 32 already charged
- **THEN** recover accepted results through 32, count each step once and resume remaining work without redispatching
  either completed step

#### Scenario: A deploy stops the worker with several requests open

- **WHEN** a deploy stops the worker while eight file requests are open
- **THEN** send no new request, save each answer that arrives within the shutdown grace and schedule the pass again without spending an attempt
- **AND** each open file SHALL go on from its own saved conversation

#### Scenario: A pass that started before the deploy

- **GIVEN** a checkpoint of the previous release that stopped in the file read or in the middle of a judgment
- **WHEN** the new release resumes it
- **THEN** go on from the saved step within the original time limit and pay for no saved answer again
