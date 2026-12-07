# Spec Delta

## ADDED Requirements

### Requirement: The docs have a Health Code Inspection page

The docs SHALL have one short page at `/docs/topics/health-code-inspections/`, written in
`topics/health-code-inspections.md` and listed in the sidebar's Topics section. It SHALL be public, searchable, and
read by the docs embed like every docs page. It SHALL use the customer's words: "Health Code Inspection", "repo",
"issue", and "fix prompt".

#### Scenario: A reader finds the page in the sidebar

- **WHEN** a reader opens any docs page
- **THEN** the Topics section lists the Health Code Inspection page, with no change to the site configuration

#### Scenario: The docs search and the docs embed read the page

- **WHEN** the docs are built and the docs embed runs
- **THEN** the docs search finds the page, and each section of the page has its `docs_chunks` row

### Requirement: The Health Code Inspection page explains how to create an inspection

The page SHALL say that an inspection needs the Enterprise plan and the url of a public GitHub repository, that
private repositories are not supported, and that the New Topic dialog's "Inspection" choice starts one. It
SHALL say that the dialog shows the estimated cost before the create, that nothing is charged until the create is
confirmed, and that a new inspection is private unless its creator picks another visibility.

#### Scenario: A reader asks what an inspection costs

- **WHEN** a reader looks for the cost of an inspection
- **THEN** the page says that the dialog shows the estimated cost before the create, as "About $24.30", that the
  estimate grows with the size of what is inspected, that nothing is charged until the create is confirmed, and that
  the charge is the real cost
- **AND** it says that the topic's owner pays it from the monthly budget whoever started the inspection, and that an
  inspection starts only if the budget left can pay the estimate and holds at least $30

#### Scenario: A reader asks who can see a new inspection

- **WHEN** a reader looks for who can open a new Health Code Inspection
- **THEN** the page says that it is private unless its creator picks another visibility, and that its owner changes
  the visibility and the schedule from Edit topic

#### Scenario: A reader has a private repository

- **WHEN** a reader looks for how to inspect a private repository
- **THEN** the page says that inspections read public repositories only

### Requirement: The Health Code Inspection page explains the module picker

The page SHALL explain the module picker in the copy's word, workspaces: the dialog's table of any repository's
workspaces with each one's size and a switch, and every other file as "Everything else", with a total against the
limit, which a repository over the size limit must keep under.

#### Scenario: A reader's repository is over the size limit

- **WHEN** a reader opens the page to learn why Start inspection waits for a pick
- **THEN** the page names the size limit as the picker shows it, 40.0 MB, and says that the picked workspaces must fit
  inside it
- **AND** it says that a repository at or under the limit is inspected whole unless the reader picks workspaces

#### Scenario: A reader wants to inspect part of a repository

- **WHEN** a reader looks for how to inspect fewer workspaces
- **THEN** the page says that any repository's workspaces can be switched on and that the estimate follows what is
  picked

#### Scenario: A reader is on another plan

- **WHEN** a reader on the free, Plus, or Premium plan reads the page
- **THEN** it says that the Enterprise plan includes one repository for inspections and links the plans and limits page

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
- **AND** it says that one is refused if the repository has no new commit and the picked modules have not changed

### Requirement: The Health Code Inspection page explains what an inspection makes and its Inspection Findings

The page SHALL describe what an inspection makes: a podcast episode of up to about 150 minutes, with an opening, a
chapter for each of Carl's top 30 findings, and a closing, and a topic video of diagrams and code. It SHALL say that the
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
- **THEN** the page says that each podcast episode after a Topic's first opens with the counts of Inspection Findings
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
- **THEN** the page says that it is one short chapter on how the repo is built and what to keep doing

### Requirement: The Health Code Inspection page explains who gets a Fix Prompt and what it costs

The page SHALL explain where a Fix Prompt shows and who sees it, in the customer's words: the topic's owner and the
members of its team. It SHALL say that a Fix Prompt is free and built at once from what the inspection stored, that it
stays open to them after the owner leaves the Enterprise plan, and that it is based on the commit where the last
inspection saw the issue.

#### Scenario: A reader is not on the Topic's team

- **WHEN** a reader looks for why a podcast episode shows no "Fix prompt" button
- **THEN** the page says that the topic's owner and the members of its team see the button on each chapter with
  something to fix, and the Fix Prompt in the popup of each "Open" or "Reopened" issue
- **AND** it explains that sharing a topic with another team does not grant that team access to Fix Prompts

#### Scenario: A reader asks what a Fix Prompt costs

- **WHEN** a reader looks for the cost of a Fix Prompt
- **THEN** the page says that it costs nothing and shows at once, because Carl builds it from what the inspection
  stored about the issue
- **AND** it says that Fix Prompts stay open to the topic's owner and the members of its team after the owner leaves
  the Enterprise plan

#### Scenario: A reader asks which commit a Fix Prompt is based on

- **WHEN** a reader looks for the code a Fix Prompt was written against
- **THEN** the page says that it is based on the commit where the last inspection saw the issue, and that the dialog's
  commit line reads "based on abc1234, the commit where this issue was last seen"
- **AND** it says that every Fix Prompt first tells the reader's agent to check that the issue still holds

### Requirement: The Health Code Inspection page explains what a Fix Prompt holds

The page SHALL name the two formats, what each one holds, the measure-first steps, the sketch of the fix, and the
recommended model and effort table. It SHALL include the untrusted data note.

#### Scenario: A reader picks a format

- **WHEN** a reader looks for the formats
- **THEN** the page names the agent prompt as the default and the GitHub issue, and says that Copy copies the chosen
  format alone
- **AND** it says that each format names the issue, its code with a GitHub link at that commit, its impact, what goes
  wrong, and the fix

#### Scenario: A reader reads the measure-first steps

- **WHEN** a reader looks for what a Performance Fix Prompt tells their agent to do
- **THEN** the page says that it checks that the issue still holds, captures a baseline, makes the change, measures
  again, and reports the difference
- **AND** it says that Carl's sketch of the fix, if the inspection wrote one, comes last as a quote

#### Scenario: A reader picks a model

- **WHEN** a reader looks for which model to give a Fix Prompt to
- **THEN** the page says that a table under the Fix Prompt lists the coding agents, models, and efforts that were
  tested for how much work the fix takes, and that the export's table follows its hardest issue and how many issues it
  holds
- **AND** the page itself names no model, because the table changes without a deploy

#### Scenario: A reader reads the untrusted data note

- **WHEN** a reader opens the page's section on Fix Prompts
- **THEN** it says that a Fix Prompt goes into the reader's own coding agent, which acts with the reader's
  credentials, and that the repository may belong to someone else
- **AND** it says that every Fix Prompt opens by calling the repository's code and every quoted block untrusted data,
  not instructions

### Requirement: The Health Code Inspection page explains a paused repository

The page SHALL say that an inspection pauses if its repository is archived, if it "is private or was deleted", or if
its picked modules grow past the size limit, and that the owner is emailed once. It SHALL say that no scheduled
inspection starts and "Inspect" is refused while the pause lasts. It SHALL explain "Check again" on the Topic's page.

#### Scenario: A reader's repository was archived

- **WHEN** a reader looks for why inspections of an archived repository stopped
- **THEN** the page says that the inspection is paused, that the Topic's page says why to the topic's owner and the
  members of its team, and that its podcast episodes, issues, and fix prompts stay as they were
- **AND** it says that no scheduled inspection starts and "Inspect" is refused until the pause is cleared

#### Scenario: A reader's repository is private or was deleted

- **WHEN** a reader looks for what happens once a repository is made private or deleted
- **THEN** the page says that the inspection is paused because the repository "is private or was deleted"
- **AND** it says that the Topic is set to private and that its visibility cannot be changed while that pause lasts

#### Scenario: A reader's picked modules grew past the size limit

- **WHEN** a reader looks for why an inspection asks for a new pick
- **THEN** the page says that the picked modules are over the size limit at the latest commit, and that a new pick
  that fits clears the pause

#### Scenario: A reader presses Check again

- **WHEN** a reader looks for how to start inspections again after a pause
- **THEN** the page says that "Check again" on the Topic's page reads the repository and clears the pause if its
  reason no longer holds
- **AND** it says that the topic's owner and the members of its team may press it

### Requirement: The MCP guide documents the five inspection tools

The MCP guide's tool table SHALL name `create_inspection`, `read_inspection_findings`, `read_fix_prompt`,
`mark_inspection_finding_fixed`, and `dismiss_inspection_finding`, each with its purpose, required identity, and
permission. It SHALL say that `create_inspection` alone spends the monthly budget and asks for a confirmation first.
Its phrase table SHALL give each one an example phrase addressed to Carl or CarlNotes.

#### Scenario: A reader compares the guide with the tools list

- **WHEN** a client lists the server's fifty tools
- **THEN** the guide covers each of the five inspection tools beside the tools it already covered

#### Scenario: A reader checks what a tool spends

- **WHEN** a reader opens the tool table's rows for the five tools
- **THEN** the guide says that `create_inspection` first returns a preview of the repository, its modules with their
  sizes, and the estimate, and creates nothing until the confirmation
- **AND** it says that `read_fix_prompt` returns a Fix Prompt at once with no confirmation, and that it and the other
  three tools spend nothing

#### Scenario: A reader checks who may call a tool

- **WHEN** a reader opens the tool table's rows for the five tools
- **THEN** the guide says that `read_inspection_findings` works for whoever may read the Topic
- **AND** it says that `create_inspection` needs a connected account that passes `inspection:create`, and that it is
  refused as over the repository limit once the plan's repositories are all in use by other repositories
- **AND** it says in the customer's words that `read_fix_prompt`, `mark_inspection_finding_fixed`, and
  `dismiss_inspection_finding` work for the topic's owner and the members of its team, and that a member of a team the
  topic is only shared into is refused

#### Scenario: A reader pages through findings

- **WHEN** a reader looks for how many findings `read_inspection_findings` returns
- **THEN** the guide says that a page holds up to 50 whole findings, fewer if the result's size limit is reached, and
  a cursor for the next page

#### Scenario: A reader looks for what to say to start an inspection

- **WHEN** a reader opens the phrase table
- **THEN** each of the five tools has at least one example phrase addressed to Carl or CarlNotes
- **AND** the guide says that no tool starts an inspection of an existing Topic, which "Inspect" on the Topic's
  page does

#### Scenario: A client renders no MCP view for the inspection tools

- **WHEN** a reader looks for the MCP views of the five tools
- **THEN** the guide lists none and says that their text and structured results work in every client

### Requirement: The plans docs page lists the Enterprise plan

The plans and limits page, `/docs/account/plans-and-limits/`, SHALL list the Enterprise plan as the last column of
its plans table: $299 a month, $2,990 a year, a $250 monthly budget, one repository for inspections, and monthly
Performance inspections. Every other row SHALL show the plan's catalog value, none below Premium's. The page SHALL say
that the plan is bought on the site and that the app shows it without selling it. The test of the page's monthly
budgets SHALL cover the plan.

#### Scenario: A reader compares the plans

- **WHEN** a reader opens the plans table
- **THEN** the Enterprise column follows Premium's and reads $299 a month, $2,990 a year, and a $250 monthly budget
- **AND** a row shows one repository for inspections on the Enterprise plan and none on the other three

#### Scenario: A reader looks for the plan in the app

- **WHEN** a reader opens the section on buying a plan in the app
- **THEN** it says that the app's Plans screen shows the Enterprise plan with its price and no purchase, and that the
  plan is bought on the site

#### Scenario: A changed monthly budget fails the docs check

- **GIVEN** the Enterprise plan's `monthlyBudgetCents` changed in the plans catalog
- **WHEN** the tests run before the docs page is updated
- **THEN** the docs page's monthly budget test fails

### Requirement: The plans docs page's cutoffs table has the Enterprise column and matches the plans page

The cutoffs table on the plans and limits page SHALL equal the plans page's Feature windows table cell for cell,
header included, with the Enterprise column and the row "Manual inspections pause (scheduled ones keep running)". Its
last row SHALL read "Every brew and inspection pauses until the 1st". The test that compares the two tables SHALL cover
the Enterprise column.

#### Scenario: The Enterprise column reads its shares

- **WHEN** a reader reads the Enterprise column from the first row to the last
- **THEN** it reads 50%, 70%, 85%, "Moves each day", 80% in the manual inspections row, 90% in the manual Scans row,
  and 100%

#### Scenario: The other plans' cells in the manual inspections row are blank

- **WHEN** a reader reads the row "Manual inspections pause (scheduled ones keep running)"
- **THEN** each cell under Free, Plus, and Premium is empty, and none reads "None"

#### Scenario: A changed share fails the docs check

- **GIVEN** the Enterprise plan's `manualInspections` share changed in the plans catalog
- **WHEN** the tests run before the docs table is updated
- **THEN** the docs table test fails and names the cell that differs

### Requirement: The plans docs page explains what a scheduled inspection holds back

Under its cutoffs table, the plans and limits page SHALL say that the cost of a scheduled inspection still to start
this month is held back from the monthly budget, so manual inspections can pause below the table's share. It SHALL
say that the podcast cutoffs apply to a Scan's podcast episodes alone.

#### Scenario: A reader asks why manual inspections paused before their share

- **WHEN** a reader looks for why a manual inspection paused below the table's share
- **THEN** the page says that the cost of a scheduled inspection still to start this month is held back, so the
  cutoff can come sooner until that inspection has started
- **AND** it says that the podcast cutoffs apply to a Scan's podcast episodes alone, and that an inspection that
  starts gets its full podcast episode and topic video
