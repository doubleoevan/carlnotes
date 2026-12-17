# Spec Delta

## ADDED Requirements

### Requirement: A reader can lose part of a snapshot

For each kind, the reader SHALL retry transient failures, narrow a failing batch to isolate bad files and continue over readable material. Retain working context and skip failed static checks. Mark affected scope and reason. Validate every reported issue under the same evidence rules.

#### Scenario: One file crashes the reader

- **WHEN** one input repeatedly kills its batch
- **THEN** read the surviving files in smaller groups, isolate the unread file and mark the report partial

#### Scenario: Static candidates fail

- **WHEN** a preliminary check fails after retries
- **THEN** continue on readable files without its hints, retain verified reports and record incomplete analysis

#### Scenario: Context is unavailable

- **WHEN** one context source or the whole context activity fails
- **THEN** keep usable context, record the gap and proceed within the selected scope

### Requirement: Failed work cannot erase accepted reports

Retry transient model, tool, turn, session and subject failures within the existing deadlines, spend and continuation limits. On exhaustion the pass SHALL preserve accepted reports, name the unfinished work and cause, and continue independent subjects. Stop further paid work on withdrawal of access, cancellation or an unresolved payer hold.

#### Scenario: A tool fails after accepting an issue

- **WHEN** a later call or tool fails repeatedly in the same subject
- **THEN** retain the verified issue once and start the next eligible subject

#### Scenario: A combined read breaks

- **WHEN** a session cannot finish its multiple subjects
- **THEN** record what remains unread and continue independently where time and Budget allow

#### Scenario: An activity cannot return

- **WHEN** the last attempt fails, the stage times out or the heartbeat expires
- **THEN** recover live or durable reports, including valid checkpoint data, mark missed work and proceed to publication

### Requirement: Every accepted report is durable immediately

The pass SHALL persist each verified Inspection Finding in Postgres in the transaction charging its step before acknowledging it. The published report SHALL use those private records. A retry, resume or eligible rerun SHALL reconcile finished steps and reuse their findings once. Never depend exclusively on a checkpoint.

#### Scenario: A process dies after reporting

- **WHEN** the worker crashes immediately after accepting three reports and all checkpoints are lost
- **THEN** the report still contains the three accepted issues once and charges each completed step once

#### Scenario: A turn reports several issues

- **WHEN** two valid reports belong to one paid step
- **THEN** both become durable with the single step charge and neither appears publicly before publication

#### Scenario: A fingerprint repeats

- **WHEN** a resumed pass reports a previously recorded issue
- **THEN** merge verified evidence without a second issue or a second charge for the original step

### Requirement: A checkpoint is a background resume cache

Ordinary checkpoint saves SHALL start at most once every 30 seconds. The pass SHALL continue while a save retries. Per key, allow one write in flight and only the newest unsent revision. Charge each step before queuing its save. Await the final revision with bounded storage retries at pass exit. A failed upload SHALL log a sanitized Sentry warning, leave progress intact and allow the next save.

#### Scenario: The next save uses the latest revision

- **WHEN** one save starts and five steps complete over the next 29 seconds
- **THEN** no ordinary save starts in those 29 seconds
- **AND** at the next eligible instant send only the latest revision once the writer is free

#### Scenario: Shutdown with a pending save

- **WHEN** a worker begins shutdown within the ordinary interval
- **THEN** flush the newest checkpoint within the worker shutdown grace period and reschedule without spending an attempt
- **AND** if the flush fails, resume from the latest committed work without another charge

#### Scenario: Slow storage

- **WHEN** step 10 is uploading while steps 11 and 12 complete
- **THEN** both steps advance and charge once before the upload finishes
- **AND** send 12 next and never send 11 or overlap writes

#### Scenario: Final flush

- **WHEN** the pass ends with a newer revision pending
- **THEN** bypass the ordinary interval, wait for the active save and then the newest save through success or bounded failure

#### Scenario: Permanent upload failures

- **WHEN** every checkpoint upload exhausts retries
- **THEN** warn on each failed save, attempt later revisions, and publish the complete verified result without a coverage gap caused solely by cache loss

#### Scenario: An old writer wakes up

- **WHEN** a timed-out attempt finishes after its replacement
- **THEN** it cannot replace the newer recovery point

### Requirement: Later stages receive bounded results independently of checkpoint availability

The finding activity SHALL return enough durable progress and result references for architecture, rechecks, comparison and field notes to read all applicable evidence from private Postgres result pages without any R2 access for evidence. Preserve stage results through worker loss. Fit every payload within Temporal limits and keep repository content and prompts out of workflow history.

#### Scenario: A report exceeds a single payload

- **WHEN** verified reports exceed the activity payload allowance and the cache is unavailable
- **THEN** all later stages can retrieve the complete authorized evidence without truncating it or exposing it in history

#### Scenario: The architecture read fails

- **WHEN** architecture retries are exhausted after valid findings
- **THEN** record the skipped read and continue rechecks and publication without invented architecture

### Requirement: A missed comparison does not block publication

After bounded comparison retries the Inspection SHALL write verified reports once without comparison. Preserve concurrent actions and dismissals, retain unjudged statuses, and mark missing comparisons. Use the same publication guard as normal comparison.

#### Scenario: The prior report is unreadable

- **WHEN** comparison cannot load prior evidence
- **THEN** publish verified issues and the omission, leave earlier unreported issues unchanged and show no invented counts

#### Scenario: A late successful retry

- **WHEN** a retry follows a committed fallback
- **THEN** change no status, write no duplicate issue or event and send no duplicate email

### Requirement: Owner retries can resume compatible interrupted work

An owner retry, including Full in the Inspect dialog, after failure or error-partial publication SHALL reuse compatible progress only within the same Topic, repository, kind, commit, selection and policy. Validate predecessor identity, access and payer. Carry forward spent Budget once and charge the new Inspection only for new steps.

#### Scenario: Full with a pre-change checkpoint

- **WHEN** Full follows a failed Performance read at `215ebd3` and the old checkpoint names that Inspection and matches Topic, kind, commit and module paths
- **THEN** resume its messages and verified findings without requiring new metadata or recharging completed work
- **AND** reject any mismatch even for the same repository

#### Scenario: Same selection

- **WHEN** an owner retries at the same commit after an error with completed and unfinished subjects
- **THEN** load this predecessor’s private Postgres findings and compatible checkpoint, reconcile paid steps and retry only unfinished work

#### Scenario: No checkpoint survives the rerun

- **WHEN** an owner retries eligible failed work with stored findings and no checkpoint
- **THEN** include those findings once and skip completed steps without adding their cost to the new row

#### Scenario: A different Topic or selection

- **WHEN** a matching repository is inspected in another Topic, or kind, commit or selection changes
- **THEN** start independently without using earlier messages, findings or charges

#### Scenario: Ineligible endings

- **WHEN** the predecessor completed the selected read, stopped at Budget or was stopped by hand
- **THEN** do not resume that predecessor on a new Inspection

#### Scenario: A checkpoint lacks an Inspection ID

- **WHEN** a new Inspection encounters a nameless or unrelated checkpoint
- **THEN** treat it as absent and never import its contents

#### Scenario: A chain of retries

- **WHEN** two eligible retries follow a 2300-cent pass and the first adds 400 cents
- **THEN** the second starts with 2700 cents spent against the Budget and no inherited charge on its own row

## MODIFIED Requirements

### Requirement: A refused, failed, or truncated turn restarts its subject

A refused turn, a request that fails after its retries, a truncated turn whose retry is also truncated, and a final
message with no text while files in scope are unread SHALL NOT by itself end the subject while retries remain. The subject SHALL start again in a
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

### Requirement: A stopped worker resumes the finding pass at its stored step

The pass SHALL commit the active conversation, including compaction blocks, in the encrypted private cursor with its step charge before queuing the checkpoint with the exact messages, step number and Budget. Loss of the object SHALL NOT repeat a committed tool turn. Only the step number goes in heartbeat details. A worker retry SHALL restore compatible saved progress and reconcile newer receipts before continuing. A reaper with publishable evidence SHALL finalize it.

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
- **THEN** recover accepted results through 32, count each step once and resume remaining work without redispatching either completed step

### Requirement: The checkpoint object is keyed by the Topic, the commit SHA, and the module paths

Scope each checkpoint to the Topic, kind, commit and normalized module selection with its file policy. A compatible scheduled retry SHALL reuse prior progress in that Topic only. Skip completed work. Reject a changed selection or unproven provenance.

#### Scenario: The next day's retry at the same commit

- **GIVEN** a scheduled Inspection that failed with its checkpoint object at step 44 and 2300 cents spent
- **WHEN** its Topic is scheduled again a day later and the Inspection pins the same commit SHA with the same module
  paths
- **THEN** the pass SHALL resume at step 44 with 2300 cents of its Budget already spent

#### Scenario: A retry at a newer commit

- **GIVEN** a scheduled Inspection that failed with its checkpoint object at step 44
- **WHEN** its Topic is scheduled again a day later and the Inspection pins another commit SHA
- **THEN** the pass SHALL start at its first step under a new checkpoint key

#### Scenario: Two owners inspect one repository at one commit

- **GIVEN** two owners' inspection Topics on one repository, the first with a checkpoint object at step 30 of commit
  `abc1234`
- **WHEN** the second Topic's Inspection pins `abc1234` with the same module paths
- **THEN** its pass SHALL start at its first step under its own Topic's key
- **AND** it SHALL read none of the first Topic's messages

#### Scenario: The activity is tried again after the pass ended

- **GIVEN** a finding pass that its checkpoint object marks complete
- **WHEN** the activity is tried again
- **THEN** the finder SHALL make no model call
- **AND** the verified reports SHALL include saved reports and newer committed results

### Requirement: The finder writes a checkpoint only if its caller passes a checkpoint store

The finder SHALL take its checkpoint store from its caller. The Inspection's activity SHALL pass one. The evaluation
scripts SHALL pass none, so an evaluation SHALL start each pass at its first step and SHALL write no checkpoint object.

#### Scenario: The finding evaluation starts a pass

- **WHEN** `bun run eval:inspection-findings` starts the finding pass on a fixture
- **THEN** the pass SHALL start at its first step
- **AND** it SHALL read and write no checkpoint object

#### Scenario: An Inspection's pass

- **WHEN** `findInspectionFindings` calls the finder
- **THEN** it SHALL pass the checkpoint store, and the pass SHALL offer each step for coalesced saving

### Requirement: The finding activity has 8 hours an attempt and 3 attempts

`findInspectionFindings` SHALL have 8 hours an attempt and 3 attempts. An attempt that a worker shutdown cuts SHALL be
scheduled again without counting against the 3, as the topic video's render is.

#### Scenario: A deploy cuts an attempt

- **WHEN** a worker shutdown cuts the activity's first attempt
- **THEN** the activity SHALL be scheduled again
- **AND** it SHALL still have 3 attempts

#### Scenario: An attempt that reaches 8 hours

- **WHEN** an attempt of the activity reaches 8 hours
- **THEN** that attempt SHALL end and count as one of the 3
- **AND** a remaining attempt SHALL resume from reconciled progress

#### Scenario: Attempts exhausted

- **WHEN** the third attempt fails with a verified result
- **THEN** finish the pass as partial and publish that result with the failure reason

### Requirement: The finding activity calls the inspection kind's finder and then the architecture read

The finding activity SHALL run the selected kind’s finder on the snapshot and context and pass verified results to the architecture read during finding. Performance uses the tool loop. Attempt architecture only where possible. A skipped or failed read leaves verified results available.

#### Scenario: A Performance inspection's finder

- **WHEN** a Performance inspection reaches its `finding` stage
- **THEN** the activity SHALL call Performance's finder, which is the tool loop
- **AND** it SHALL then call `readInspectionArchitecture` with the stage still `finding`

#### Scenario: The finder returns verified reports alone

- **WHEN** Performance's finder ends with 6 reports that verification accepted and 2 that it refused
- **THEN** the finder SHALL return the 6

### Requirement: The rechecks are made by their own activity before the comparison and each result is stored

Recheck after finding and before comparison in a separate activity on the inspections queue. Persist each judgment and spend independently of cache uploads. A retry SHALL skip completed judgments. Retry transient failures, keep the pass reports on failure, continue remaining checks and record missed rechecks.

#### Scenario: The rechecks come before the comparison

- **WHEN** an Inspection's finding activity ends with 6 stored findings that the pass did not report
- **THEN** `recheckInspectionFindings` SHALL end before the comparison starts
- **AND** the Inspection's stage SHALL be `comparing` while it makes its calls

#### Scenario: A retry skips the stored results

- **GIVEN** a recheck activity that stored the results of 9 of 14 findings with 120 cents of its Budget spent and was
  then stopped
- **WHEN** the activity is tried again
- **THEN** it SHALL make a call for each of the other 5 alone
- **AND** its Budget SHALL start at 120 cents spent

#### Scenario: No row lock is held across a recheck call

- **WHEN** `recheckInspectionFindings` makes a model call
- **THEN** the comparison's transaction SHALL NOT be open and the Topic's row lock SHALL NOT be held

#### Scenario: An entire recheck activity fails

- **WHEN** no recheck can finish after retries
- **THEN** retain every verified report, mark unrechecked issues and preserve prior statuses

### Requirement: The comparison is written once

A successful comparison SHALL apply the pass's reports and the stored recheck results in one transaction under the Topic's row
lock, taken `for no key update`. It SHALL read each stored status again under the lock before it applies them. It SHALL
write its rows and its Inspection Finding Events and set `inspections.findings_written_at` in that transaction. A retry
that finds the mark set SHALL write nothing.

#### Scenario: The activity is tried again after its write

- **GIVEN** an Inspection whose comparison committed and whose activity then failed
- **WHEN** the activity is tried again
- **THEN** it SHALL insert no row, change no status, and write no event

#### Scenario: A failure before the commit

- **WHEN** the comparison fails before its transaction commits
- **THEN** no row, no status, and no event of that comparison SHALL be stored
- **AND** `inspections.findings_written_at` SHALL stay unset, so the retry writes the whole comparison

#### Scenario: The comparison makes no model call

- **WHEN** the comparison's transaction is open
- **THEN** it SHALL apply the recheck results that `recheckInspectionFindings` stored
- **AND** it SHALL make no model call

### Requirement: The comparison counts what changed in each Inspection

A completed comparison SHALL give the Inspection four counts. New counts the Inspection Findings this Inspection first
reported. Fixed counts the findings it set to `fixed`. Reopened counts the findings it set to `reopened`. Still open
counts the findings that stay `open` or `reopened`: reported again, found present by a recheck, or not yet rechecked
at the recheck limit. A dismissed finding and a finding that stays `fixed` or `fixedUnverified` SHALL be in no count.

#### Scenario: A later Inspection's counts

- **GIVEN** a Topic with 5 open findings and 1 dismissed finding
- **WHEN** the next Inspection reports 2 of the open findings again, reports 1 finding for the first time, and the
  recheck sets the other 3 open findings to `fixed`
- **THEN** the counts SHALL be 3 fixed, 1 new, 2 still open, and 0 reopened

#### Scenario: A finding marked fixed that is still present counts as reopened

- **GIVEN** a Topic with 2 open findings and 1 finding marked fixed
- **WHEN** the next Inspection reports the 2 open findings again and the recheck of the finding marked fixed returns
  present
- **THEN** the counts SHALL be 0 fixed, 0 new, 2 still open, and 1 reopened

#### Scenario: One set of counts everywhere

- **WHEN** an Inspection's counts are shown by the findings read, said in its podcast episode's opening, and sent in
  the inspection email
- **THEN** all three SHALL be the counts the comparison wrote

### Requirement: The findings list shows ten rows to a numbered page

On web and mobile the findings list SHALL read one page of ten findings at a time and SHALL show the page numbers under
its card, as the Inspection log does. Each row SHALL keep its number across the pages. A checked or unchecked status filter
SHALL open the first page, and the page shown SHALL stay until the next one loads.

#### Scenario: 137 findings show on fourteen pages

- **WHEN** a user opens an inspection Topic with 137 `open` findings
- **THEN** the list shows rows 1 to 10 and the page numbers 1 to 14 under its card, and page 14 shows rows 131 to 137

#### Scenario: A filter opens the first page

- **WHEN** a user on page 3 checks "Dismissed" in the status menu
- **THEN** the list shows the first page of the checked statuses

#### Scenario: The app matches the web

- **WHEN** the same Topic is opened in the mobile app
- **THEN** it shows the same ten rows and the same page numbers under the card

### Requirement: Independent checks preserve confirmed inspection findings

An inspection SHALL keep verified work after an isolated request failure, an incomplete confirmation or a skipped recheck. It SHALL retain its last complete baseline when a required check is incomplete. A cancelled attempt, failed storage or provider outage with no spend, usable work or verified reports SHALL NOT produce a clean report. Any paid work SHALL yield a report even when no issue was confirmed.

#### Scenario: One recheck fails

- **WHEN** the provider returns a server error for one recheck after retries
- **THEN** preserve the issue's status, evaluate the next issue and record a partial read

#### Scenario: Invalid guidance

- **WHEN** one new report lacks a usable confirmation and another receives valid fix guidance
- **THEN** publish only the confirmed report and count both paid responses against the budget

#### Scenario: Preliminary checks fail

- **WHEN** preliminary hints cannot be produced from the approved selection
- **THEN** continue the model read on that selection and mark the read partial

#### Scenario: Optional context is missing

- **WHEN** the homepage or README is unavailable
- **THEN** retain the other permitted context sources under the existing URL rules

## REMOVED Requirements

### Requirement: A finding pass reuses only its own Inspection's checkpoint

**Reason**: Only checking the current row prevents an authorized owner from resuming a failed Inspection.

**Migration**: Use “Owner retries can resume compatible interrupted work”.
