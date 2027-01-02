# repository-memories Specification

## Purpose
Let members correct what Carl learns about a codebase without crossing account, team or publication boundaries.

## Requirements

### Requirement: Repository facts respect ownership

An account or team SHALL have its own repository memory pool per GitHub repository ID. Each fact SHALL hold one sentence, a file and symbol or heading, learned SHA, origin and one tag. Product evidence SHALL come from README, docs, routes or UI copy. Inspection Findings remain separate.

#### Scenario: Shared evidence

- **WHEN** two permitted kinds inspect the same repository for the same team
- **THEN** show the same allowed facts in each Journal, filterable by Performance, Security, Tech Stack or Product

#### Scenario: Same public repository

- **WHEN** another account or team inspects it
- **THEN** expose none of the first pool’s facts, corrections or votes

#### Scenario: Ownership changes

- **WHEN** a Topic moves between teams
- **THEN** resolve the new ownership boundary without copying the former pool

### Requirement: The audience limits every use

Active non-Security facts SHALL feed all authorized kinds’ reads and scripts. Security evidence SHALL reach only authorized Security reads and private Security scripts. Every Journal SHALL require Topic access and source permission.

#### Scenario: Security canary

- **WHEN** a Security fact has a unique marker
- **THEN** exclude it from all other kinds, public pages, public Security playback, film frames, prompts for public outputs and cached copies

#### Scenario: Private source

- **WHEN** a public Topic shares a pool with restricted evidence
- **THEN** withhold that evidence and its derivatives from wider audiences

### Requirement: Members correct the shared claim

A member SHALL be able to thumb a visible claim up or down with an optional description. Up prioritizes active evidence. Down rejects it throughout the pool, invalidates cached uses and supplies the correction separately to the next eligible read.

#### Scenario: Down with description

- **WHEN** a member rejects a claim from a second Topic
- **THEN** exclude equivalent claims immediately, repair linked notes before reuse and never present the rejected claim as evidence

#### Scenario: Changed fact

- **WHEN** a later commit disproves a claim
- **THEN** mark it outdated with date and SHA and exclude it from active inputs

### Requirement: Inspection and codebase checklists share one Binder

The Binder SHALL open on Inspection checklist and count only its notes beside the Inspection log as “1 note” or “N notes”. Codebase checklist SHALL read authorized repository facts separately.

#### Scenario: Filter the Codebase checklist

- **WHEN** the reader opens Codebase checklist
- **THEN** check Performance, Product, Tech Stack and Security by default, with no All option and no subject names beside Filter
- **AND** show authorized facts matching any checked subject, filtering before pagination
- **AND** keep inspection notes in Inspection checklist even when the repository has no matching facts

#### Scenario: Binder independence

- **WHEN** a member corrects a Binder field note or rates an issue
- **THEN** preserve existing feedback on that Topic alone and never migrate or pool it

#### Scenario: Inspection note labels

- **WHEN** a reader views the Binder or rates a note
- **THEN** use inspection note and count only notes in the Inspection checklist

### Requirement: Quality shares only authorized Codebase Takeaways

Quality SHALL start from active facts with every permitted tag except security in the owning account or team’s repository pool. Publish quality-tagged conventions and vocabulary with pinned evidence on success. Apply audience and source checks before every use, including drafts, scripts and Journal reads.

#### Scenario: A mixed pool

- **WHEN** the pool holds product, performance, upgrades, quality and security facts
- **THEN** use the first four where authorized and omit security everywhere in Quality

#### Scenario: Different ownership

- **WHEN** another account inspects the same GitHub repository
- **THEN** do not expose the first pool’s notes, feedback or facts

### Requirement: Tech Stack uses permitted project facts

Tech Stack SHALL use only permitted product, performance, quality and upgrades Repository Memories from the current ownership pool. It SHALL save cited usage and runtime facts under `upgrades`. Only supported release, maintenance, runtime and performance evidence may affect replacement eligibility and ranking.

#### Scenario: Unrelated evidence

- **WHEN** the current ownership pool contains facts from an unrelated inspection kind
- **THEN** exclude those facts from ranking, responses, Fix Prompts, podcasts and films while retaining permitted citations

### Requirement: Security Takeaways flow inward only

Security SHALL read active product, performance, quality and upgrades facts in the pool under the existing audience
checks, and publish only cited `security` facts, such as where authentication is enforced. Only security facts, with
the correction notes and rejected paths of their votes, SHALL stay inside Security: in Security reads, Security scripts
and a Security Topic's Codebase checklist. A security fact SHALL never suppress another Topic's claim.

#### Scenario: A mixed pool

- **WHEN** the pool holds product, performance, upgrades, quality and security facts
- **THEN** Security uses all five where authorized, and Performance, Quality and Tech Stack read none of the security
  facts

#### Scenario: Security publishes no shared facts

- **WHEN** a Security read finishes on a repository that Performance also inspects
- **THEN** it writes only `security` facts and no `product` or `performance` fact

#### Scenario: Corrections stay with Security

- **WHEN** a member down-votes a security fact and its correction note names a path
- **THEN** a sibling Performance read on the same repository never reads that note or rejected path

#### Scenario: A matching claim on another Topic

- **WHEN** a Performance read publishes a fact whose claim matches an existing security fact
- **THEN** the Performance fact is still written

#### Scenario: The Codebase checklist of another kind

- **WHEN** a member opens the Codebase checklist on the same Team's Performance Topic and checks Security
- **THEN** it shows no security fact

#### Scenario: The Codebase checklist of a Security Topic

- **WHEN** a member of the Security Topic opens its Codebase checklist
- **THEN** it shows the authorized security facts beside the other permitted tags

#### Scenario: No secret values

- **WHEN** a Security read learns where a credential is loaded
- **THEN** the fact names the file and loader and never a credential value

### Requirement: A Security Topic's votes on shared facts reach the pool

A vote by a Security Topic's member on a fact of a shared tag SHALL apply to the pool like any other Topic's vote, with
its correction note and rejected path. Every item of a Security Topic's Codebase checklist SHALL keep its rating
controls.

#### Scenario: A Security Topic's vote on a shared fact

- **WHEN** a member of a Security Topic down-votes a shared `product` fact with a correction note
- **THEN** the fact is rejected in the pool, and sibling Performance and Quality reads read its note and rejected path
  as they read any other Topic's

### Requirement: The facts that a Topic wrote follow it

When a Topic gets a new owner, the facts that this Topic wrote SHALL belong to the new owner's boundary, with their
corrections and votes. Facts that other Topics wrote SHALL stay with the old owner. No fact SHALL be copied.

#### Scenario: The new owner opens the Journal

- **WHEN** a Tech Stack Inspection is taken over
- **THEN** the facts that it wrote are there for the new owner, and no longer for the old one

#### Scenario: Another Inspection wrote a fact

- **WHEN** the old owner keeps Code Quality of the same repository
- **THEN** its facts stay with the old owner, and the new owner doesn't see them
