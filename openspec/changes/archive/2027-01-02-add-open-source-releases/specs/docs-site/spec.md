# Spec Delta

## ADDED Requirements

### Requirement: The Skills page explains Skills to a first-time reader

The page at `/docs/topics/skills/` SHALL explain in this order: what a Skill is and why a coding agent needs it, how
each entry is tested before it is published, how to install and update one, how Inspections use the Skill that fits the
installed version, and in two sentences where the next Skills come from, with a link to Open Source Releases. It SHALL
say only what the code does.

#### Scenario: A developer sees a Skill for the first time

- **WHEN** a developer who never saw a Skill opens the page
- **THEN** its first section says what a Skill is and why a coding agent needs it, before any command

#### Scenario: Open Source Releases does not exist yet

- **WHEN** the docs are built before the Topic is made
- **THEN** the page has no dead link to it

### Requirement: The docs explain Inspections on short pages in a section of their own

The docs SHALL explain Inspections on short pages in a sidebar section named "Inspections". The page at
`/docs/topics/health-code-inspections/` SHALL keep its address, come first and link every other page of the section.
Each other page SHALL sit at `/docs/inspections/` and explain one thing: what each kind checks, the report card, the
issues and Fix Prompts, the languages, the costs, private repositories, or a takeover. Every page SHALL say only what
the code does.

#### Scenario: A reader looks for one thing

- **WHEN** a reader opens any page of the section
- **THEN** the sidebar names what each page explains
- **AND** the docs search and the chat find each page's sections on their own

#### Scenario: A reader follows an older link

- **WHEN** a reader follows a link to the address that the one long page had
- **THEN** the first page of the section opens

### Requirement: The first Inspections page shows how an Inspection works

The first page SHALL start with how an Inspection works, in steps with pictures of the product: Carl reads the code,
explains it with Vienna, answers questions, shows where the repository stands, writes a Fix Prompt and inspects again.
It SHALL then say what each kind answers and how to start one. It SHALL state no price and no score in its text. It
SHALL link the Topic Post about Inspections once that one is public, and never before.

#### Scenario: A reader follows the link under a Topic's name

- **WHEN** a reader presses "How CarlNotes inspections work" on a Skill, on Open Source Releases or on an Inspection
- **THEN** the page opens and its first section says what an Inspection does, step by step

#### Scenario: A reader has no plan with Inspections

- **WHEN** a reader on the free, Plus or Premium plan reads how to start one
- **THEN** the page says that they can choose a repository and see what its Inspection costs, that starting it needs an
  Enterprise plan, and that nothing is charged before the start

#### Scenario: The Topic Post becomes public

- **WHEN** somebody sets the address of the Topic Post about Inspections and the docs page does not link it
- **THEN** a test fails, and it also fails if the page links it before the address is set

### Requirement: The docs say what each kind of Inspection checks

One page SHALL list the subjects of each kind and say what Carl leaves out. For Security it SHALL also give the meaning
of each severity, say who can see such an Inspection, and show a Fix Prompt that starts with a failing test, with the
secret redacted. For Tech Stack it SHALL say what Carl recommends and that he never edits the repository. It SHALL say
that Inspections use the published Skills.

#### Scenario: A reader looks up a subject

- **WHEN** a reader sees a subject on a report and looks it up
- **THEN** the page says what Carl reads for it and when it gets no score

#### Scenario: A reader looks for Security

- **WHEN** a reader wonders who can read a Security Inspection
- **THEN** the page says that it is never public and that a secret shows at most its last four characters

### Requirement: The docs explain the report card, the issues and the Fix Prompts

The docs SHALL explain how a report card computes its score, what its change compares, how to show it in a README, and
what an Inspection that stops early leaves. They SHALL name each status of an issue, who can change it, who reads a Fix
Prompt, what it holds and costs, and how the Binder learns. They SHALL say that a Fix Prompt treats the repository's
text as data. They SHALL name no recommended model in their text, because an admin can change it without a deploy.

#### Scenario: An Inspection stops early

- **WHEN** a reader looks for what happens after Stop, a spending limit, an error or an outage
- **THEN** the page says that the report is published, how to go on in each case, and what the reader pays

#### Scenario: A reader isn't on the Topic's Team

- **WHEN** a reader looks for why they see no Fix Prompt
- **THEN** the page says that the Topic's owner and the members of its Team see it, and that sharing a Topic with
  another Team gives that Team none

### Requirement: The docs explain the costs, the models and the schedule of an Inspection

One page SHALL say how the estimate comes about, who pays, where Carl stops, which models read and review, what the
size limit does, when the next Inspection runs on each plan, what it reads, and how to use an own key. It SHALL state
the size limit and the plans as the code has them.

#### Scenario: An owner checks what an Inspection can cost

- **WHEN** an owner sees an estimate and wonders how much more Carl can spend
- **THEN** the page says that looking for issues can cost up to twice the estimate, within the funds reserved, and that
  a report is published at the limit

#### Scenario: A teammate wonders who pays

- **WHEN** a teammate reads who pays for an Inspection that they start
- **THEN** the page says that whoever presses Inspect pays from their own coffee fund, a full inspection included, and
  needs an Enterprise plan for it
- **AND** it says that scheduled inspections are on the owner's coffee fund, and that on an own key the owner pays for
  every inspection

#### Scenario: An owner changes the model

- **WHEN** an owner reads what a saved model changes
- **THEN** the page says that every later read runs on the model saved last, and that saving starts no work and no full
  read
- **AND** it names the reasons for a full read and no model among them

#### Scenario: A scheduled Inspection doesn't run

- **WHEN** an owner looks for why a scheduled Inspection didn't run
- **THEN** the page says that Carl skips a commit that he has read already, and that he skips one that the Budget can't
  pay for and emails the owner once that month

### Requirement: The docs show how far Inspections follow each language

One page SHALL have a section for each language that the source reader parses, with the language's logo beside its name.
Each section SHALL say what the local checks look for, which files name its packages, which registry Carl asks, what
counts as a test, what he skips, and the limits. The page SHALL say that Carl reads every other inspectable language as
text. The logo SHALL stay out of the Markdown, so that the docs search and the chat read only the name.

#### Scenario: A reader has a Go service

- **WHEN** a reader checks whether Go is supported
- **THEN** the page lists Go with full support and says that Tech Stack reads `go.mod`

#### Scenario: A new language gets full support

- **WHEN** the source reader parses a language that has no section or no logo on the page
- **THEN** a test fails

#### Scenario: A reader uses the dark theme or a screen reader

- **WHEN** the page shows a logo that is black or nearly black
- **THEN** it takes the color of the heading's text
- **AND** a screen reader reads the heading without the logo

### Requirement: The docs explain private and paused repositories

One page SHALL say how to connect a private repository, which providers get its code and how long they keep it, who sees
the results, how Carl decides that a package's name is public, what a model reads in place of a private package
server's name, and what to do after a repository moves, turns private, is deleted, is archived or outgrows the size
limit.

#### Scenario: Carl loses access

- **WHEN** an owner looks for why an Inspection is paused
- **THEN** the page says for each reason what Carl does and what the owner can do

### Requirement: The docs explain a takeover

The docs SHALL have a short page for the person who takes over an Inspection, written for somebody who has never seen
CarlNotes: what they get, what stays with the old owner, what the next run costs and who can read along. The deployment
guide SHALL hold the steps for the admin who makes an offer.

#### Scenario: A company reads before it accepts

- **WHEN** a person follows the link on the takeover page
- **THEN** the page answers these four questions before any setting or command

### Requirement: A docs link to another site opens in a new tab

On every docs page a link to another site SHALL open in a new tab and show the launch icon that the app shows after such
a link. A link to CarlNotes itself and a link within the page SHALL open in the same tab without the icon.

#### Scenario: A link to GitHub

- **WHEN** a reader of the Skills page presses **Hono**
- **THEN** its repository opens in a new tab, and the docs page stays open

#### Scenario: A link to the app

- **WHEN** a reader presses a link to the plans page
- **THEN** it opens in the same tab

## RENAMED Requirements

- FROM: `### Requirement: The sidebar is five sections, autogenerated and ordered by frontmatter`
- TO: `### Requirement: The sidebar's sections fill from their folders and follow the frontmatter`

## MODIFIED Requirements

### Requirement: The sidebar's sections fill from their folders and follow the frontmatter

The sidebar SHALL list six sections in this order: Start here, Topics, Inspections, Your topic feed, Teams, Account.

#### Scenario: Sidebar entries and ordering

- **WHEN** the docs sidebar is built
- **THEN** Topics, Inspections, Your topic feed, Teams, and Account SHALL each be autogenerated from their own
  subdirectory under the docs content directory, so adding a page there adds a sidebar entry with no configuration
  change. Start here SHALL name its three pages explicitly, because they sit at the content root: the landing page a
  reader reaches at `/docs`, the quickstart one segment below it, and the "Get the app" page beside it. Keeping them out
  of a subdirectory keeps those urls short, which is worth naming three pages in configuration. Inspections SHALL also
  name its first page, which keeps its address after `/docs/topics/`. A page's position within an autogenerated section
  SHALL come from `sidebar.order` in that page's frontmatter.

#### Scenario: The sections appear in the configured order

- **WHEN** a reader opens any docs page
- **THEN** the sidebar shows Start here, Topics, Inspections, Your topic feed, Teams, and Account in that order

#### Scenario: A new page appears without configuration

- **WHEN** a markdown file is added to a section's subdirectory
- **THEN** it appears in that section's sidebar with no edit to the site configuration

#### Scenario: Frontmatter sets the page order

- **WHEN** two pages in one section declare different `sidebar.order` values
- **THEN** the lower value is listed first

#### Scenario: Start here lists its two pages

- **WHEN** a reader opens any docs page
- **THEN** Start here lists the landing page, the quickstart, and the "Get the app" page, in that order

## REMOVED Requirements

### Requirement: The docs have a Health Code Inspection page

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The docs explain Inspections on short pages in a section of their own" replaces it.

### Requirement: The Health Code Inspection page explains how to create an inspection

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The first Inspections page shows how an Inspection works" replaces it.

### Requirement: The Health Code Inspection page explains the module picker

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The docs explain the costs, the models and the schedule of an Inspection" replaces it.

### Requirement: The Health Code Inspection page explains when an inspection starts

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The docs explain the costs, the models and the schedule of an Inspection" replaces it.

### Requirement: The Health Code Inspection page explains what an inspection makes and its Inspection Findings

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The docs explain the report card, the issues and the Fix Prompts" replaces it.

### Requirement: The Health Code Inspection page explains who gets a Fix Prompt and what it costs

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The docs explain the report card, the issues and the Fix Prompts" replaces it.

### Requirement: The Health Code Inspection page explains what a Fix Prompt holds

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The docs explain the report card, the issues and the Fix Prompts" replaces it.

### Requirement: The Health Code Inspection page explains a paused repository

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The docs explain private and paused repositories" replaces it.

### Requirement: The Health Code Inspection page explains the Security inspection

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The docs say what each kind of Inspection checks" replaces it.

### Requirement: The Health Code Inspections guide explains scoped reads and spending

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The docs explain the costs, the models and the schedule of an Inspection" replaces it.

### Requirement: The Health Code Inspection page lists language support

**Reason**: The one long page became short pages, and this requirement fixed the wording of a section that no longer
exists.

**Migration**: "The docs show how far Inspections follow each language" replaces it.
