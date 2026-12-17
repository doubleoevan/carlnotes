# Spec Delta

## ADDED Requirements

### Requirement: Every Inspection reports the work Carl completed

Performance, Code Quality, Tech Stack and Security SHALL retry transient failures within their limits, record unfinished work and continue independent checks. A live Topic with any verified Inspection Finding SHALL receive a succeeded report. A meaningful read with zero findings SHALL also succeed. Record partial coverage whenever work remains unread or unverified.

#### Scenario: A later stage fails

- **WHEN** an Inspection has collected two verified issues and cannot finish a later check
- **THEN** both issues publish once with the missed work and reason

#### Scenario: A clean read

- **WHEN** all applicable checks complete and find no issue
- **THEN** the report succeeds with zero issues and complete coverage

#### Scenario: A partially clean read

- **WHEN** one subject finishes with no issues and another times out
- **THEN** the report succeeds with zero issues and names the unfinished subject

#### Scenario: An ancillary step fails

- **WHEN** titles, ranks or field notes fail after retries
- **THEN** keep the published issues and prior or fallback presentation, record the missed step and continue independent work

### Requirement: Failure requires zero spend and no publishable work

An Inspection SHALL fail only with zero model spend and no reportable evidence after recovery. Eligible causes are inability to pin, store the initial snapshot or read anything, deletion or a refused start. Preserve existing pre-admission refusals. A transient publication outage SHALL keep the recovered report pending until it can be written.

#### Scenario: Nothing to inspect

- **WHEN** nothing was spent and no evaluation or issue survives a failed pin, initial snapshot or read
- **THEN** record a failed row with the cause and release its reservation

#### Scenario: Deletion wins

- **WHEN** the Topic is deleted before publication
- **THEN** finalize paid or reportable work as partial before erasure, suppress delivery and retain no protected content

#### Scenario: Paid but no completed check

- **WHEN** any model spend is recorded before the first subject finishes and no issue has been confirmed
- **THEN** publish a succeeded partial report with actual spend for authorized readers, unfinished work and reason
- **AND** show neither a clean score nor an unsupported assurance about the repository

#### Scenario: Work cannot start

- **WHEN** an archive is wholly unreadable, a reservation is rejected or dispatch fails
- **THEN** keep the applicable refusal or failed row and release any hold without claiming a clean read

#### Scenario: A write acknowledgement is lost

- **WHEN** publication times out with issues available
- **THEN** check the durable result and complete exactly one publication when storage is available

### Requirement: Transient external failures are isolated at the boundary

Every Inspection external call SHALL retry transient errors with bounded exponential backoff and jitter within caller deadlines. Do not retry permanent errors. Honor cancellation. After exhaustion, record what could not finish and proceed with independent work. Preserve mandatory results and charges before spending again.

#### Scenario: A remote call recovers

- **WHEN** each of Postgres, GitHub, package registry, storage and model services fails twice transiently and succeeds on its third attempt
- **THEN** recover at each boundary without repeated effects or any unresolved coverage reason

#### Scenario: A permanent failure

- **WHEN** an external call receives an unambiguous non-retryable denial
- **THEN** make one attempt and preserve earlier work without bypassing permissions

#### Scenario: GitHub or a registry limits requests

- **WHEN** a pin, archive read or package lookup returns a rate limit, server error or network failure
- **THEN** retry transient errors respecting Retry-After without switching commit or package
- **AND** if the requested wait exceeds the deadline, record the limitation without retrying early

#### Scenario: The archive cannot be fetched

- **WHEN** the initial archive remains entirely unreadable and there is no spend or reportable work
- **THEN** apply the unreadable archive outcome after retries only

### Requirement: Selection uses the configured inspection size limit

Preview, create, edit, repeat inspection, sweep and pin SHALL apply identical kind and workspace rules, then select whole files within INSPECTION_SIZE_LIMIT_BYTES, currently 50,000,000. Prefer eligible manifests and rulebook files, then production source, tests, fixtures, examples, docs and generated files in order, with UTF-8 path order within each group. Skip any file that does not fit and continue. Quote and reserve only the selected work under existing pricing rules.

#### Scenario: Production sorts last by path

- **WHEN** only one of `a.test.ts` and `z.ts` fits after required manifests and rulebooks
- **THEN** read `z.ts` and include the test in the skipped paths

#### Scenario: An exact fit

- **WHEN** eligible files total 50,000,000 bytes
- **THEN** include all files, display 50.0 MB and record no size gap

#### Scenario: A smaller later file fits

- **WHEN** 49,950,000 bytes are selected and the next files need 60,000 and 30,000 bytes
- **THEN** select the latter for 49,980,000 total and name the omitted file and reason in the partial report
- **AND** preview, reservation, pin and snapshot agree regardless of archive order

#### Scenario: A smaller repository

- **WHEN** 14,800,000 eligible bytes are requested without workspace filters
- **THEN** read the whole eligible selection

#### Scenario: A quote changes

- **WHEN** a new pin would change the approved paid scope or price
- **THEN** obtain a fresh applicable confirmation or scheduled funding decision before charging

### Requirement: Archive availability depends on readable files

A large whole tree SHALL NOT itself cause refusal or a pause. Use bounded archive or pinned file reads. Only a wholly unreadable archive after recovery SHALL cause a size-related pause. Keep independent archive and access restrictions.

#### Scenario: Large assets

- **WHEN** a repository has 400,000 eligible bytes and two gigabytes of unrelated assets
- **THEN** offer the eligible files and inspect them when readable

#### Scenario: An archive grows

- **WHEN** an existing Topic has a tree over one gigabyte with readable selected files
- **THEN** keep the Topic active and report any selected files that could not be read

#### Scenario: A small tree

- **WHEN** a tree with 300 MB of images has readable source
- **THEN** inspect its selected source normally

### Requirement: Workspaces are optional at every size

The picker SHALL show each workspace’s size and the running total against the limit. With no pick use the whole eligible repository as input. With picks restrict input to those workspaces. Keep unknown paths invalid.

#### Scenario: A small pick

- **WHEN** the reader selects 12,400,000 eligible bytes
- **THEN** show 12.4 MB of 50.0 MB and retain the choice

#### Scenario: An over-limit pick or no pick

- **WHEN** the requested scope holds 60,000,000 eligible bytes
- **THEN** offer the selected subset and show how much fits before confirmation

#### Scenario: An invalid workspace

- **WHEN** a path names no detected workspace
- **THEN** refuse it without starting or charging

### Requirement: Publishing the report completes the Inspection

Saving the verified issues, coverage and publication marker SHALL make the Inspection succeeded before recording or delivery. Send its email once. A media pause, unavailable speech, failed podcast or failed film SHALL leave that status and the report intact. Finish the media stages when available work settles.

#### Scenario: The report publishes

- **WHEN** the worker saves findings while recording has yet to start
- **THEN** the report is readable, the Inspection is succeeded and its email waits for episode publication or the first skip, pause, failure or recording deadline

#### Scenario: Rendering fails

- **WHEN** the film fails after the episode publishes
- **THEN** keep the report and episode and finish without a film

### Requirement: Media switches leave report starts available

Creation, scheduled and manual Inspections SHALL remain available under the usual authorization and spend rules during recording or film pauses and when speech is unavailable.

#### Scenario: A paused film

- **WHEN** the sweep starts an eligible Inspection under a film pause
- **THEN** complete the report without starting a film

#### Scenario: A paused recording

- **WHEN** an owner confirms a manual read during a recording pause
- **THEN** start the read and apply the pause only to recording

#### Scenario: Speech is unavailable

- **WHEN** a scheduled or manual Inspection lacks a speech model
- **THEN** publish available findings and leave out unavailable media

### Requirement: A paused recording has its own deadline

An active recording wait SHALL check the pause every 15 minutes for up to a day without delaying the report or its email. Expiry SHALL end only the recording attempt.

#### Scenario: The pause ends within a day

- **WHEN** the pause clears after two hours
- **THEN** continue the recording within the next interval without another report or email

#### Scenario: The pause lasts a day

- **WHEN** recording is still paused after 24 hours
- **THEN** finish the wait, settle the hold and keep the Inspection succeeded

### Requirement: Each step records its cost before any checkpoint save

A paid step SHALL record its charge and adjust the remaining reservation before queuing a checkpoint. Resuming rows count inherited spend against the pass Budget and record only their own additional spend.

#### Scenario: A pass is ahead of storage

- **WHEN** twenty steps cost 1100 cents and no upload has finished
- **THEN** the month includes 1100 cents and the hold covers only the remainder

#### Scenario: A new row resumes

- **WHEN** a permitted retry adds 400 cents to a pass that already spent 2300 cents
- **THEN** the new row records 400 cents and the Budget counts 2700 cents

### Requirement: A stop publishes the work completed so far

Keep inspection:start authorization, 404 for hidden Topics and 403 for forbidden stops. A stop SHALL cancel further work, publish recoverable evidence as partial and release its hold. Keep the 20-second wait, stopped or idle response and reported 503 on failed cancellation.

#### Scenario: An editor stops a pass

- **WHEN** the owner or an authorized editor stops after one verified issue
- **THEN** publish that issue once, name the stop in coverage and offer Inspect again

#### Scenario: No usable read

- **WHEN** a stop precedes any spend or usable evidence
- **THEN** end failed with the stop reason and release the hold

#### Scenario: A late stop

- **WHEN** the report already succeeded
- **THEN** return idle and leave the report alone

#### Scenario: A forbidden stop

- **WHEN** a reader without permission requests a stop
- **THEN** return 403 and continue the Inspection

## MODIFIED Requirements

### Requirement: A preview reads the repository and writes nothing

A preview SHALL return the GitHub owner and name, module sizes, requested and selected bytes, size limit and estimate for the files that fit. Use the same selection for the shared dialog and create_inspection. The preview SHALL write, reserve and charge nothing. Require sign-in and repository access for every preview. The shared dialog SHALL allow a Performance, Quality or Tech Stack estimate before a plan upgrade. Security previews, `create_inspection` previews and every creation SHALL require `inspection:create`. Apply the repository and model refusals and check duplicates and account limits for eligible creators.

#### Scenario: A preview writes nothing

- **WHEN** a user on the Enterprise plan previews `https://github.com/acme/shop`
- **THEN** the preview returns `acme/shop`, its repository modules with their sizes, its measured size of 2,900,000
  bytes, and an inspection estimate of 3880 cents
- **AND** no Topic, no Inspection Repository, and no Inspection is written, and nothing is reserved or charged

#### Scenario: A preview of picked modules estimates what they pick

- **GIVEN** a repository of 14,800,000 measured bytes whose `apps/api` is 3,000,000 bytes
- **WHEN** a user previews it with the module path `apps/api`
- **THEN** the preview returns a measured size of 3,000,000 bytes and an inspection estimate of 4000 cents

#### Scenario: A preview refuses what the create refuses

- **WHEN** a user previews the url of an archived repository
- **THEN** the preview is refused as an archived repository, as the create would be

#### Scenario: A large preview

- **WHEN** an eligible selection exceeds the limit
- **THEN** return the smaller priced scope and its omissions without requiring a new selection

### Requirement: A repository's size is measured from the tree listing with no download

Measure inspectable files by blob size in the commit tree, using only the tree and workspace manifests. Read truncated listings by folder within safety limits. The measured size SHALL equal the bytes of whole files selected to fit. Record skipped files separately and distinguish planned files from unreadable files. Ignore tokens, lines and GitHub’s repository size field.

#### Scenario: A repository with large binaries

- **GIVEN** a repository with 400,000 bytes of inspectable files and 300 MB of images
- **WHEN** its size is measured
- **THEN** the measured size is 400,000 bytes

#### Scenario: Measuring reads no file

- **WHEN** a repository is measured for the picker
- **THEN** the reader's tree listing and its manifest read are the only reads

#### Scenario: A listing that GitHub cuts short

- **GIVEN** a repository whose tree listing GitHub cuts short at 100,000 entries
- **WHEN** its size is measured
- **THEN** the tree is read again folder by folder, and the measured size counts every eligible file that fits

#### Scenario: The measured size and the snapshot hold the same files

- **GIVEN** a repository measured at 900,000 bytes at commit `abc1234`
- **WHEN** an Inspection stores its snapshot of `abc1234` with the same module paths
- **THEN** the snapshot holds every file the measure counted and no other, 900,000 bytes in all

### Requirement: An editor picks the modules again

A user who passes topic:edit SHALL be able to change workspaces in Edit inspection from the Topic or episode page in both apps. Save valid module paths at any size or null for the whole repository. Show what fits and its estimate before saving.

#### Scenario: The action menu offers Edit inspection

- **WHEN** an editor opens the action menu of an inspection Topic's page or of one of its podcast episode pages, in
  either app
- **THEN** "Edit inspection" is its one option that edits the Topic, with no "Edit topic", and it opens the edit form
  with the saved workspaces switched on in the table at the bottom
- **AND** a follower's action menu shows no "Edit inspection"

#### Scenario: An editor drops a module

- **GIVEN** an Inspection Repository whose picked modules grew to 41,000,000 measured bytes
- **WHEN** an editor saves module paths that total 30,000,000 bytes
- **THEN** the Inspection Repository stores the new module paths

#### Scenario: An editor goes back to the whole repository

- **GIVEN** an Inspection Repository whose module paths hold `apps/api` in a repository of 14,800,000 measured bytes
- **WHEN** an editor saves no module path
- **THEN** the Inspection Repository's module paths are null

#### Scenario: A subscriber cannot pick

- **WHEN** a subscriber with no role on the Topic saves module paths
- **THEN** the save is refused

#### Scenario: An editor broadens a selection

- **WHEN** a saved pick exceeds the size limit
- **THEN** store the intended workspaces, show the bounded read and keep inspections active

### Requirement: An Inspection writes its stage as each step starts

Each step SHALL write its stage to `inspections.stage` as it starts and SHALL clear the Inspection's status read. The
stages in order SHALL be `pinning`, `snapshotting`, `reading`, `finding`, `comparing`, `recording`, `rendering`, and
`done`. A failed Inspection SHALL keep the last stage it reached.

#### Scenario: The stages follow the steps

- **WHEN** an Inspection pins its commit, stores its snapshot, reads its context, finds its Inspection Findings,
  rechecks and compares them, records its podcast episode, and renders its topic video
- **THEN** its stage reads `pinning`, `snapshotting`, `reading`, `finding`, `comparing`, `recording`, and `rendering` in
  turn

#### Scenario: A failed Inspection keeps its stage

- **WHEN** an Inspection spends nothing and cannot obtain any usable evidence during its finding pass
- **THEN** its status is `failed`, and its stage still reads `finding`

#### Scenario: A new stage shows on the next poll

- **WHEN** a step writes its stage
- **THEN** the next status read returns that stage

### Requirement: An Inspection stores one snapshot of the inspectable files

After pinning, store one bounded snapshot of the selected readable files at that commit. Record missing files. The finder, verification, rechecks and film stills SHALL use that pinned snapshot. Never treat a truncated snapshot as a complete cache entry. Fix Prompts read stored fields alone.

#### Scenario: The snapshot holds the picked modules alone

- **GIVEN** an Inspection Repository whose module paths hold `packages/api`
- **WHEN** its Inspection stores the snapshot
- **THEN** the snapshot holds no file of `packages/web`, and the finding pass can read none

#### Scenario: A Fix Prompt reads no snapshot

- **WHEN** a member opens the Fix Prompt of one of the Inspection's findings
- **THEN** the Fix Prompt is built from the finding's stored fields, and no snapshot is read or stored

#### Scenario: A force push after the Inspection

- **GIVEN** a stored snapshot of `abc1234`
- **WHEN** the default branch is force pushed and `abc1234` leaves it
- **THEN** every reader of that Inspection still reads the files as they were at `abc1234`

### Requirement: The archive is unpacked within limits and with no links

Use the isolated memory-limited archive reader. Keep only complete, valid, selected regular files. Reject links, devices and unsafe paths. Stop safely at the existing unpacked-byte or entry limit. The Inspection SHALL keep usable files, recover missing selections where possible and report remaining gaps.

#### Scenario: An archive that expands past the limit

- **WHEN** the reader reaches its unpacked-byte bound after a complete file
- **THEN** retain that file, discard incomplete entries and continue with available evidence

#### Scenario: An archive with too many entries

- **WHEN** reading reaches the 200,000-entry bound
- **THEN** stop extracting and publish a partial read if any selected work can be evaluated

#### Scenario: A large file that is not inspectable is not kept

- **GIVEN** an archive that holds 300 MB of images and 400,000 bytes of inspectable files
- **WHEN** the reader unpacks it
- **THEN** the snapshot holds the 400,000 bytes alone, and the Inspection goes on

#### Scenario: A symbolic link in the repository

- **WHEN** the archive holds a symbolic link to a path outside the repository
- **THEN** the link is skipped, and the snapshot holds no entry for it

#### Scenario: The reader's memory is limited

- **WHEN** the tar reader passes its memory limit
- **THEN** the child process ends, and the worker's other work goes on

#### Scenario: Unsafe entries

- **WHEN** a link, device or escaping path appears alongside a valid file
- **THEN** ignore unsafe entries and keep the valid file

### Requirement: A scheduled Inspection is skipped while the commit has not moved

Except for the weekly Tech Stack refresh, the sweep SHALL read a scheduled inspection Topic's default branch commit at most once a day, before it asks the start
gate. If the commit equals the Inspection Repository's `inspected_commit_sha`, the last complete Inspection’s commit SHA,
and the module paths have not changed and no later read was partial, the sweep SHALL write the Inspection Repository's `commit_checked_at`, start nothing,
write no `inspections` row, and send no notice. The Topic SHALL stay scheduled.

#### Scenario: A quiet repository

- **GIVEN** a scheduled Performance inspection Topic whose default branch is still at its `inspected_commit_sha`
- **WHEN** the sweep reaches it
- **THEN** `commit_checked_at` is written, no Inspection starts, and no row is written

#### Scenario: A quiet repository on a short budget sends no notice

- **GIVEN** a scheduled inspection Topic whose commit has not moved and whose owner's remaining monthly budget is under
  its inspection estimate
- **WHEN** the sweep reaches it
- **THEN** the start gate is not asked, and no skipped notice is sent

#### Scenario: The check is once a day

- **GIVEN** a scheduled inspection Topic whose `commit_checked_at` is two hours old
- **WHEN** the sweep reaches it again
- **THEN** it asks GitHub nothing for that Topic

#### Scenario: The commit moves after a skip

- **GIVEN** a Topic skipped on day 30 through day 34
- **WHEN** a commit is pushed and the sweep checks on day 35
- **THEN** a scheduled Inspection starts on day 35, and the 30 days are counted again from that start

#### Scenario: Changed module paths start an Inspection

- **GIVEN** a scheduled Performance or Quality inspection Topic whose commit has not moved and whose module paths an editor changed
- **WHEN** the sweep reaches it
- **THEN** a scheduled Inspection starts

#### Scenario: A Topic with no succeeded Inspection

- **GIVEN** a scheduled inspection Topic whose `inspected_commit_sha` is null, because its only Inspection failed
- **WHEN** the sweep reaches it
- **THEN** no commit is equal to it, and a scheduled Inspection starts

### Requirement: A repository that can no longer be inspected pauses its Inspection Repository

Pin and scheduled checks SHALL preserve archived and unavailable pauses. Only a wholly unreadable archive can cause a size-related pause. Notify the owner once per pause. A Fix Prompt SHALL never set a pause.

#### Scenario: The picked modules grow past the limit

- **WHEN** selected workspaces grow from 36 MB to 51 MB
- **THEN** keep the workspaces, inspect what fits and report omitted files without a pause

#### Scenario: A small repository grows past the limit

- **WHEN** a whole-repository selection grows beyond the configured limit
- **THEN** offer the bounded selection without requiring workspace choices or sending a pause notice

#### Scenario: The sweep finds an archived repository

- **GIVEN** a scheduled inspection Topic whose repository was archived after its last Inspection
- **WHEN** the sweep's commit read reads the repository
- **THEN** the Inspection Repository is paused with the reason `archived`

#### Scenario: A pin finds the repository gone

- **GIVEN** an inspection Topic whose repository was deleted after its last Inspection
- **WHEN** a manual Inspection pins its commit
- **THEN** the Inspection Repository is paused with the reason `unavailable`, and the owner is sent the one notice

#### Scenario: A Fix Prompt sets no pause

- **GIVEN** an inspection Topic whose repository was deleted after its last Inspection
- **WHEN** a member opens a finding's Fix Prompt
- **THEN** the Fix Prompt shows, and the Inspection Repository is not paused

### Requirement: An editor's Check again clears a pause that no longer holds

Check again SHALL let editors clear a resolved pause. Re-evaluate existing oversized pauses on check, valid edit or a bounded sweep. Clear those due only to measured size. Retain genuine unreadability and enforce installation and visibility checks.

#### Scenario: The repository is public again

- **GIVEN** an Inspection Repository paused as `unavailable` whose repository is public again
- **WHEN** an editor asks to "Check again"
- **THEN** the pause is cleared, and the Topic is scheduled again by the 30 day rule

#### Scenario: The reason still holds

- **GIVEN** an Inspection Repository paused as `archived` whose repository is still archived
- **WHEN** an editor asks to "Check again"
- **THEN** the pause stays

#### Scenario: The picker clears an oversized pause

- **GIVEN** an Inspection Repository paused as `oversized`
- **WHEN** an editor saves valid module paths for a readable repository at any size
- **THEN** the pause is cleared

### Requirement: A failed Inspection's reason shows to the Topic's editors

The page SHALL show a failed Inspection's failure reason to the users who pass `topic:edit`, and to no one else. The
reason `recordingPaused` SHALL read as a plain failure that the next scheduled Inspection will try again, so no copy
SHALL tell a user that a pause is on.

#### Scenario: An editor reads why

- **GIVEN** an Inspection that failed with the reason `archiveTooLarge`
- **WHEN** an editor opens the Topic's page
- **THEN** the page explains that Carl could not read the archive and offers to check again

#### Scenario: A recording pause is not named

- **GIVEN** an Inspection that failed with the reason `recordingPaused`
- **WHEN** an editor opens the Topic's page
- **THEN** the page says that the Inspection failed and that the next scheduled one will try again, and names no pause

#### Scenario: A subscriber reads no reason

- **WHEN** a subscriber who fails `topic:edit` opens the page of a Topic whose Inspection failed
- **THEN** the page shows no failure reason

### Requirement: The new inspection dialog creates an inspection Topic on web and mobile

For signed-in users, New Topic → Inspection SHALL open `NewInspectionDialog` as a web dialog or mobile sheet titled “Health Code Inspection”. Offer Connect GitHub, an authorized picker, a public URL field and Estimate cost. Gate Security previews and starting work on `inspection:create`. Show the upgrade action to a reader who can estimate but cannot start. After preview, show the default title, tags, schedule, visibility locked for private origins, workspace table, estimate, selected size, Cancel and Start inspection. Show refusals in place.

#### Scenario: A small repository

- **WHEN** a user on the Enterprise plan previews the url of a repository at or under the limit
- **THEN** the dialog shows the schedule, the visibility, and the workspaces table with every workspace off and the
  estimate under it, with Cancel and Start inspection in place of Cost estimate
- **AND** Start inspection with no pick takes the user to the new inspection Topic's page

#### Scenario: The title starts as the default name

- **WHEN** a user previews `doubleoevan/chatwar`
- **THEN** the Title field reads "Chatwar Performance", and a title the user types replaces it at the create

#### Scenario: A user picks a workspace of a repository under the limit

- **WHEN** the user switches on one workspace of a repository at or under the limit
- **THEN** the dialog previews again with that module path, shows its estimate, and creates with that module path

#### Scenario: A repository over the limit

- **WHEN** the user previews the url of a repository over the limit
- **THEN** both apps show what fits, the estimate, workspace controls, Cancel and Start inspection

#### Scenario: The workspaces table

- **WHEN** the dialog shows a repository's workspaces
- **THEN** a table titled "Workspaces" has a Workspace column and a Size column, with a switch on each row, and no
  button opens it

#### Scenario: The schedule and the visibility

- **WHEN** a preview returns
- **THEN** the Frequency reads "Monthly" with "Daily (soon)" and "Weekly (soon)" that can't be picked, then the week
  "First" of First, Second, Third, and Last, the day "Monday", and the time 9:00 AM, with no "UTC" beside it, and the
  visibility private
- **AND** Start inspection sends the picked time, week, day, and visibility as the new Topic's

#### Scenario: The dialog leaves out the rest

- **WHEN** the dialog shows a preview
- **THEN** it shows no max findings, no repository name under the url field, and no line about when a charge starts

#### Scenario: A refusal stays in the dialog

- **WHEN** the submitted url is refused as archived, not found, a duplicate or over the repository count limit
- **THEN** the dialog shows that reason and keeps the url field

#### Scenario: The app draws the same dialog

- **WHEN** a user on the Enterprise plan picks "Inspection" in the app
- **THEN** a sheet shows the same title, the same url field, the same two steps, and the same workspaces table,
  schedule, and visibility

### Requirement: A commit's hash shows its message's first line on hover

The pin SHALL store the first line of its commit's message. On web, hovering a short commit hash on the repository
line, a finding's info, the Inspection log, or a Fix Prompt's commit line SHALL show that line as a tooltip. A commit whose
message GitHub did not return SHALL show no tooltip. The app SHALL show none, because a phone has no hover.

#### Scenario: Hovering the repository line's commit

- **GIVEN** an Inspection pinned commit 60d5ef1, whose message begins "Load the cart once"
- **WHEN** a reader hovers 60d5ef1 on the inspection Topic's repository line
- **THEN** a tooltip reads "Load the cart once"

## REMOVED Requirements

### Requirement: The inspection size limit is 40,000,000 bytes, against abuse alone

**Reason**: The former number conflicts with the configured limit.

**Migration**: Use “Selection uses the configured inspection size limit”.

### Requirement: A repository whose tree is over 1 GB is refused at the create and paused at the pin

**Reason**: A tree byte sum cannot establish whether selected files can be read.

**Migration**: Use “Archive availability depends on readable files”.

### Requirement: The module picker is optional, and a repository over the limit must pick

**Reason**: Readers can inspect what fits without narrowing the selection.

**Migration**: Use “Workspaces are optional at every size”.

### Requirement: An Inspection is succeeded once its podcast episode publishes

**Reason**: Waiting for recording can hide a completed report.

**Migration**: Use “Publishing the report completes the Inspection”.

### Requirement: An admin's recording or topic video pause stops Inspections from starting

**Reason**: Media availability must not block a report.

**Migration**: Use “Media switches leave report starts available”.

### Requirement: An Inspection under way waits out a recording pause for up to a day

**Reason**: An administrative pause concerns only recording.

**Migration**: Use “A paused recording has its own deadline”.

### Requirement: The finding pass writes its cost with each checkpoint write, and a resumed row records its own calls

**Reason**: Coalescing checkpoints changes upload frequency independently of cost.

**Migration**: Use “Each step records its cost before any checkpoint save”.

### Requirement: A stop cancels the running Inspection, which fails as stopped

**Reason**: Stopping must preserve completed work.

**Migration**: Use “A stop publishes the work completed so far”.
