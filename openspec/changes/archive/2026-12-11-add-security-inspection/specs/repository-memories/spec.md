# Spec Delta

## ADDED Requirements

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
