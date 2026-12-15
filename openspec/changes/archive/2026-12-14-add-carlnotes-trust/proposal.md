# Proposal

## Why

Customers deciding whether to connect a private repository need to know who can read their code and how long copies last.
Privacy still describes Health Code Inspections as reading public repositories only.

## What Changes

- Publish an indexed, server-rendered `/trust` page in the sitemap. Use the customer copy and subprocessor table
  from [CarlNotes Trust](https://app.notion.com/p/43662400378d81528c23d7a61368ea19) verbatim.
- Give Trust its own page and route. Share Privacy's head pattern, Markdown options, Nightshift components and link adapters. Give both pages equal opposing margins and consistent section spacing.
- Link Trust beside Privacy in the footer, on every Enterprise plan card in both apps, and wherever mobile links Privacy.
- Publish the same source's Security FAQ verbatim in the docs. Link it from Trust and the Health Code Inspections guide.
- Update Privacy to explain private repository access, provider roles, customer credentials, retention and staff access.
  Keep its provider table aligned with the single subprocessor list.
- Publish `security@carlnotes.com` in the security contact file and repository policy. Keep general support unchanged.

## Capabilities

### New Capabilities

- `customer-trust` covers the public Trust page, navigation, subprocessor list and Health Code disclosures in Privacy.

### Modified Capabilities

- `seo` adds Trust to the public sitemap.
- `docs-site` adds the Security FAQ and corrects the guide requirement that still excludes private repositories.
- `licensing` distinguishes administrative access to ordinary Topics from private inspections in Privacy.
- `terms-acceptance` distinguishes general support from security reporting while preserving the agreement.
- `supply-chain` specifies the address shared by the repository policy and the site's security contact file.

## Impact

The change touches web routes and pages, shared components, mobile link adapters, API documents, Starlight docs and
`SECURITY.md`. Verification covers route rendering and indexing, provider parity, navigation, four Storybook views
and the docs build. No new dependencies, data migrations or changes to inspection processing are planned.

The release includes 68.09 and 68.095 first. The Trust checklist and security mailbox are complete.
Check all three texts against main and cite each discrepancy in the ship report. Keep both customer callouts
verbatim. Write Privacy for the approved release behavior. Keep the two web pages separate. Reuse existing Nightshift components, tokens and mobile screens.
