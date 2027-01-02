# Proposal

## Why

A Skill tells a coding agent what changed in a package after its model was trained. New major versions of popular
packages are where that helps most, and nothing on CarlNotes shows which package needs the next Skill. An ordinary Topic
on package releases repeats a few packages every week, shows several pages about one of them and includes packages that
already have a Skill.

A switch of an Inspection's model throws the baseline away today, so the owner pays for a full read of files that did
not change.

A check of a Go Skill sees only the root of a module, so the Skills of Kafka, Prometheus and Redis can prove almost
nothing about packages below it. The count on such a Skill also leaves out behavior that changed under a "Fixes"
heading.

A file in a nested npm workspace gets no version for a package that its parent declares. The Skill for that package then
stays silent about it.

An Inspection can't change hands. CarlNotes wants to inspect a company's public repository, pause the Inspection and
give it to the company, so that its next run reads only what changed. Today that company would start again with a full
read.

A person who starts an Inspection on a teammate's Topic sees its price and confirms it, and the owner gets the bill. A
full one is closed to everybody but the owner, and the window shows no way to pick another model.

## What Changes

- **One public Topic, Open Source Releases.** Its weekly Scan lists the 20 most used packages with a new major version
  and no Skill. Code makes the choice from public counts and release dates. A package that gets a Skill keeps its
  Finding outside the 20 places, and the Finding links to the Skill.
- **From a Finding to a Skill.** An admin's Make a Skill asks once and creates the Skill Topic with every field filled
  in. The Skill form opens only if a value is missing. Everyone else sees View Skill once the package has one.
- **A stored kind for every Topic.** `topics.topic_kind` holds `topic`, `inspection`, `skill` or `releases`, and the
  database ties it to the details. One shared definition per kind holds what differs, and the checks that guess the kind
  go away. This lands first and changes nothing a person can see.
- **A stored language for a team,** so that code picks the team of a new Skill without comparing names.
- **Each page says how it works.** One link under the name leads from every Skill, Open Source Releases and every
  Inspection to the docs page about Inspections, which starts with its steps and pictures. Skills and Open Source
  Releases also carry our own article as a link Topic Post, once it is public. The Skills docs page is rewritten for a
  developer who sees a Skill for the first time.
- **Names of their own.** A Skill's film, podcast and discoveries, and those of Open Source Releases, no longer borrow
  the names of an ordinary Topic.
- **A new model never forces a full Inspection read.** Every read runs on the model that was saved last. The baseline,
  the findings, the history and the schedule stay.
- **A Skill's check can name a part of its package.** A Go example may use composite literals and call a constructor
  that returns a value and an error, decided by Go's own grammar. Every listed change counts, also one that no check can
  prove.
- **An npm import takes its version from the nearest `package.json` that declares the package,** for Skills, Tech Stack,
  Cleanup and the call sites alike.
- **An admin hands an Inspection over to one person.** One menu item and one modal make the offer. The person sees
  the finished report, accepts with one tap and pays nothing until they start the next run, which reads only what
  changed. What the old owner paid stays with them.
- **Whoever starts an Inspection pays for it,** with its podcast and film, and may start a full one. Scheduled ones
  still bill the owner. On an own key the owner pays for everything, as before.
- **The Inspect window has a model select.** Another model shows the estimating line and then its prices, and counts for
  that Inspection alone. Security offers Claude Opus 5.6.
- **Unused schema goes away.** `resources.engagement`, `findings.viewer_count` and `package_skills.next_release_check`
  leave the TypeScript schema now and the database one release later.

## Capabilities

### New Capabilities

- `topic-kinds`: the stored kind of a Topic, its ties to the details and the one definition per kind that every client
  and service reads.
- `releases-topic`: the Open Source Releases Topic, the rules and the order of its packages, its Findings and its look.
- `topic-transfers`: the offer, the takeover page, what moves with an Inspection and what stays with its former owner.

### Modified Capabilities

- `package-skills`: an admin makes a Skill from a Finding, a Finding links its package's Skill, a check can name a part
  of its package, and the count holds every listed change.
- `topic-detail-page`: a link under the name to the page about Inspections, and the new name of a Skill's discoveries.
- `topic-video-player`, `topic-video-featuring`, `design-system` and `mobile-feed`: the film's and the discoveries'
  names follow the Topic's kind, and Coffee Break cinema and film are written in lower case.
- `monitoring-analytics`: a visit to the page about Inspections is counted.
- `topic-creation-chat`: the admin menu of New Topic offers Releases while no Releases Topic exists.
- `topic-editing`: Make a Skill is a second way to create a Skill.
- `teams`: a team can hold the Skills of one language.
- `topic-post-links`: the app publishes one link Topic Post of its own on each Skill and on Open Source Releases.
- `topic-posts`: that link Topic Post stays out of the Topic's Scan context.
- `topic-post-discussions`: that link Topic Post gets no first discussion.
- `seo`: its page is `noindex, follow` and stays out of the sitemap.
- `curation`: a Finding whose package has a public Skill stays outside the findings limit.
- `source-ingestion`: the package registries Source.
- `domain-schema`: the package on a Finding, the unused schema that goes away, the baseline of a running Inspection, the
  row of an offer, the time of a takeover and the payer of an Inspection.
- `feed-api`: Releases is a fourth kind of Topic card.
- `site-search` and `podcast-episode-search`: Releases is a kind of result, a filter and a rank, and the admin role
  finds no Inspection that the same person can't open.
- `scan-calendar`: the calendar counts, filters and marks the Scans of Releases.
- `mcp-server`: Topics carry their kind, Findings carry their Skill, and an agent can read offers.
- `inspection-read-planning`: a model or a new owner is no reason for a full read, the price follows the chosen model,
  and a full one is open to whoever pays for it.
- `inspection-model-access`: a saved model changes the next read's model alone, and the Inspect window offers the model
  select.
- `inspection-findings`: a new version of a scanner no longer ends an interrupted full read, and a teammate can go on
  with the owner's.
- `inspection-file-notes`: a switch reads the incremental files and reuses the notes that still match, and a takeover
  copies them.
- `inspection-skills`: no switch and no takeover repeats a finished review of a Skill entry, and a package of a parent
  workspace gets its Skill.
- `inspection-upgrades` and `quality-inspections`: both bind an npm import by the same rule.
- `repository-inspections`: whoever starts an Inspection pays for it, the plan and the Budget of that person decide, and
  an Inspection keeps its payer when its Topic changes hands.
- `monthly-budget-cutoffs` and `spend-reservations`: an Inspection counts in the month of the person who pays, and its
  hold is theirs.
- `inspection-podcast-episodes`, `podcast-episode-rendering` and `topic-video-rendering`: the podcast and the film bill
  the person who pays for their Inspection.
- `security-inspections`: a transfer shows Security to the recipient alone.
- `authorization`: only an admin who owns the Topic may hand it over.
- `admin-console`, `news`, `profile-featuring`, `public-profiles` and `tasting-notes`: the admin role opens no
  Inspection that the same person can't open, so its episodes, posts, tiles and notes stay out of an admin's view.
- `fix-prompts` and `invite-share-sheet`: Codex gets GPT-6.3 Astra, and a phone copies or shares a long Fix Prompt.
- `invite-links`: the address of an offer is no invite.
- `repository-memories`: the facts that a Topic wrote follow it.
- `account-closing`: a closed account leaves the reports on other owners' Topics behind.
- `email-delivery` and `activity-page`: both people hear of a transfer.
- `eval-harness`: an incremental suite can start from another model's baseline, and the note of a new major version has
  its own cases.
- `docs-site`: seven short pages explain Inspections in place of one long one, the Skills page explains Skills to a
  first-time reader, and a new page explains a takeover.

## Impact

- **Database:** migration 0252 adds two enum types, one value of `source_kind`, five columns and one trigger for the
  deploy overlap. The release job runs it, and nobody runs it on the shared database before. A later migration drops the
  three columns and the trigger. Migration 0253 adds the table of the offers and drops one unused index. Migration 0254
  puts GPT-6.3 Astra into the recommendations for Codex. Migration 0255 adds one empty column, the time of a takeover.
- **Requests:** the worker reads GitHub's API with the existing `GITHUB_PUBLIC_TOKEN` and the nine public registries
  that Tech Stack reads today. No new service, key, setting or dependency.
- **API and MCP:** `topicKind` stands beside `inspectionKind` and `packageSkill`, and a Finding gains an optional
  `skill`. The frozen contract accepts both. `POST /topics/releases`, `GET /topics/releases` and `POST
  /topic-findings/:id/skill` are new and admin only. So are the three routes of an offer under `/topics/:id/transfer`.
  The four routes under `/topic-transfers/:token` serve the page to every visitor, and the estimates and the two answers
  to the recipient alone.
- **Clients:** web and mobile get three menu items, one popup row, one section, one modal and an entry on Activity. The
  web gets one page at the invite's address. They reuse the existing rows, buttons, report cards and text styles.
- **Model spend:** one weekly Scan at the highest findings limit, with its podcast and film, plus one screening and one
  summary for each link Topic Post. The choice uses no model. The second part lowers what an owner pays. A new writer
  reads the guide of each published Skill once more, for at most $10 each. An Inspection costs what it did, and only the
  person who pays for it changes.
- **Outside this repository:** the public checker in `carlnotes/skills` changes by its own pull request, which merges
  before the deploy.
- **Out of scope:** Skills that make themselves, suggestions from the packages in customers' repositories, and a
  transfer of ordinary Topics, Skills and Releases.
