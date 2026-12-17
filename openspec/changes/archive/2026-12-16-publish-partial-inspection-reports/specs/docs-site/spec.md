# Spec Delta

## ADDED Requirements

### Requirement: Customer language describes verified findings

Customer copy, docs, emails and MCP descriptions SHALL present Health Code Inspections as reports of issues Carl verified within the stated scope. The only permitted customer use of “audit” SHALL be “Audit log” for the list of Inspections on an inspection Topic. An Inspection, a finding and a report SHALL never be called an audit, a certification or a guarantee. The Binder SHALL keep “inspection note”.

#### Scenario: Branding stays in customer copy

- **WHEN** the report identifies who read the repository or found an issue
- **THEN** the reader sees “Carl”, including “Files Carl could not read” for an unread file
- **AND** code identifiers, variables and test names describe the Inspection role or operation

#### Scenario: The Inspection log has one customer name

- **WHEN** web, mobile, an accessible label, an email, the guide or an MCP description names that list
- **THEN** the reader sees or hears “Audit log” and the pagination label says “Audit log pages”
- **AND** code, tests and spec names use Inspection log

#### Scenario: A reader checks incomplete work

- **WHEN** the reader opens the guide, report or Inspection log
- **THEN** explain what finished and what did not, without claiming a clean result from missing evidence

#### Scenario: A reader rates a note

- **WHEN** the guide describes the Binder feedback control
- **THEN** the text refers to an inspection note

## MODIFIED Requirements

### Requirement: The Health Code Inspection page explains the module picker

The guide SHALL explain optional workspaces, sizes, switches, Everything else and the running total against the current size limit. Explain how Carl chooses files that fit, estimates only that scope and lists omissions.

#### Scenario: A reader's repository is over the size limit

- **WHEN** a reader previews more than 50.0 MB of eligible files
- **THEN** the guide explains that the reader can proceed with what fits or narrow the workspace selection

#### Scenario: A reader wants to inspect part of a repository

- **WHEN** a reader looks for how to inspect fewer workspaces
- **THEN** the page says that any repository's workspaces can be switched on and that the estimate follows what is
  picked

#### Scenario: A reader is on another plan

- **WHEN** a reader on the free, Plus, or Premium plan reads the page
- **THEN** it says that the Enterprise plan includes one repository for inspections and links the plans and limits page

#### Scenario: A smaller selection

- **WHEN** the chosen workspaces fit
- **THEN** explain that the size limit excludes none of their eligible files

### Requirement: The Health Code Inspection page explains when an inspection starts

The page SHALL say that the first inspection starts at creation, how often a Performance inspection is scheduled after
it, that "Inspect" on the Topic's page starts one sooner with the saved workspaces, and that the pause beside "Carl is
Inspecting…" stops it. It SHALL name who may press either in the customer's words: the topic's owner and the members
of its team.

#### Scenario: A reader asks how often an inspection starts

- **WHEN** a reader looks for the schedule of a Performance inspection
- **THEN** the page says that the first one starts at creation and each next one on the first weekday of a month at
  the time the owner picks, in UTC, the first Monday at 9:00 AM by default, and that a month holds at most one
  scheduled inspection
- **AND** it says that a scheduled one is skipped if the repository has no new commit
- **AND** it says that a scheduled one the monthly budget cannot pay for is skipped, and that the owner is emailed
  once that month

#### Scenario: A reader wants an inspection now

- **WHEN** a reader looks for how to start an inspection before the next scheduled one
- **THEN** the page says that "Inspect" on the Topic's page starts one, for the topic's owner and the members of its
  team, while the owner is on the Enterprise plan
- **AND** it says that the pause beside "Carl is Inspecting…" stops it
- **AND** it explains that a confirmed owner Full inspection can repeat the same commit and selection, including after a partial report. A failed or error-partial read on the same Topic and kind resumes eligible work. A complete read, Budget stop or user stop starts fresh.

#### Scenario: A stop after spending

- **WHEN** a reader checks how stopping works
- **THEN** explain that paid work produces a report and completed issues remain available

#### Scenario: An outage

- **WHEN** a reader checks how a provider interruption affects cost
- **THEN** explain that spending pauses for up to an hour, recovered work resumes and prolonged outages leave a partial report

#### Scenario: An eligible retry

- **WHEN** the owner repeats an error-interrupted read at the same commit and selection
- **THEN** explain same-Topic reuse, carried Budget and no second charge for completed steps

### Requirement: The Health Code Inspection page explains what an inspection makes and its Inspection Findings

The page SHALL describe the report and any available podcast episode of up to about 150 minutes, with an opening, a
chapter for each of Carl's top 30 findings, and a closing, and an optional topic video of diagrams and code. It SHALL say that the
podcast episode's page links each finding chapter's code on GitHub at the pinned commit. It SHALL name the findings
list's five statuses, "Open", "Marked fixed", "Verified fixed", "Dismissed", and "Reopened", and say the status filter
can pick several at once.

#### Scenario: A reader marks a finding fixed

- **WHEN** a reader looks for what marking an Inspection Finding fixed does
- **THEN** the page says the finding reads "Marked fixed" until the next inspection, which sets it to "Verified fixed"
  or to "Reopened" with a note that names the date and the commit
- **AND** it says that the topic's owner and the members of its team may mark a finding fixed, dismiss it, and
  restore it

#### Scenario: A reader dismisses a finding

- **WHEN** a reader looks for what dismissing an Inspection Finding does
- **THEN** the page names the two reasons, "Won't fix" and "False positive"
- **AND** it says that later podcast episodes leave a dismissed finding out, or give it one line if its code changed,
  and that restoring it sets it back to "Open"

#### Scenario: A reader asks what changed since the last inspection

- **WHEN** a reader looks for how a later inspection differs from the first
- **THEN** the page says that each podcast episode after a Topic's first with comparison data opens with the counts of Inspection Findings
  fixed, new, still open, and reopened

#### Scenario: An inspection finds more than thirty findings

- **WHEN** a reader looks for a finding that has no chapter
- **THEN** the page says that Carl ranks the open findings by severity, that the podcast episode narrates his 30 most
  severe and the Topic's page lists them first, and that the closing counts the findings left out
- **AND** it says that the findings list shows every finding, ten to a page, with the page numbers under it

#### Scenario: A reader picked some of a repository's modules

- **WHEN** a reader looks for what an inspection says about a module that was not picked
- **THEN** the page says that the podcast episode's opening names each module left out once
- **AND** it says that a problem that depends on code in a module left out gets no finding and no fix prompt

#### Scenario: An inspection finds nothing to fix

- **WHEN** a reader looks for what a podcast episode says if no finding is open
- **THEN** the page explains the architecture chapter when evidence is available and limits its claims to the scope Carl actually read

#### Scenario: No playable media

- **WHEN** an episode fails or stays paused
- **THEN** the page explains how to read the issues and receive the report email without an episode

### Requirement: The Health Code Inspection page explains a paused repository

The page SHALL explain archived and unavailable repositories, using “is private or was deleted” for unavailable. Only an archive Carl cannot read at all warrants a size-related pause. Explain the one owner notice, blocked starts during a genuine pause, preserved reports and Check again.

#### Scenario: A reader's repository was archived

- **WHEN** a reader looks for why inspections of an archived repository stopped
- **THEN** the page says that the inspection is paused, that the Topic's page says why to the topic's owner and the
  members of its team, and that its podcast episodes, issues, and fix prompts stay as they were
- **AND** it says that no scheduled inspection starts and "Inspect" is refused until the pause is cleared

#### Scenario: A reader's repository is private or was deleted

- **WHEN** Carl can no longer access a repository after a visibility change or deletion
- **THEN** the page says that the inspection is paused because the repository "is private or was deleted"
- **AND** it says that the Topic is set to private and that its visibility cannot be changed while that pause lasts
- **AND** a private repository that remains accessible through its GitHub App grant continues to be inspected

#### Scenario: A reader's picked modules grew past the size limit

- **WHEN** the reader looks for what happens at the next commit
- **THEN** the guide offers an inspection of what fits and explains where to find the unread files

#### Scenario: A reader presses Check again

- **WHEN** a reader looks for how to start inspections again after a pause
- **THEN** the page says that "Check again" on the Topic's page reads the repository and clears the pause if its
  reason no longer holds
- **AND** it says that the topic's owner and the members of its team may press it
