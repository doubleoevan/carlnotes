# Design

## Context

See [the proposal](proposal.md) for the customer need. The web app owns both legal pages. The API owns the
sitemap and security contact. Starlight builds the docs separately. Mobile opens hosted legal pages in its browser.

## Goals / Non-Goals

**Goals**

Keep the approved words stable across builds. Make provider omissions detectable and let visitors read Trust
without JavaScript, authentication or a Notion connection.

**Non-goals**

Leave inspection processing, email delivery, data lifetimes, provider contracts, mailbox setup and billing unchanged.
Keep the current Terms version. Reuse existing components, tokens and link adapters throughout. Add no mobile screen.

## Decisions

### Publish only the two customer callouts

Use [CarlNotes Trust](https://app.notion.com/p/43662400378d81528c23d7a61368ea19), edited
2026-12-14 at 18:53:48 UTC. Copy the callouts under “Trust page (customer copy)” and “Security FAQ (customer copy)”.
Preserve titles, order, wording, punctuation, tables and mail links. Exclude the surrounding directions, policies,
work queue and roadmap. Compare against that revision if the source changes.

Keep static Markdown in the repository. A live Notion read would expose visitors to editorial changes and outages.
Render each title once. Add the FAQ link as separate navigation outside the Trust copy. Use
`apps/docs/src/content/docs/topics/security-faq.md` with Starlight frontmatter and question headings.
The Topics sidebar already discovers that folder. Link to `/docs/topics/security-faq/` from Trust and the guide's
“Private repositories” section. The docs sitemap owns the FAQ.

### Keep the pages separate and share legal styles

Follow `apps/web/src/routes/_layout/privacy.tsx` for Trust's route, static head, description, preview and absolute
canonical URL. Use the existing public layout and title hook. Add `/trust` to `STATIC_ROUTES` in `apps/api/seo.ts`.

Route `/privacy` to `PrivacyPage` and `/trust` to `TrustPage`. Each page owns its title and static Markdown.
Only Privacy includes the policy dates. Add Trust to the static legal copy list in the render safety test.
Keep Terms and the rules for dynamic content unchanged.

Share `LEGAL_PAGE_CLASS` and `PAGE_TITLE_CLASS` for the centered width, safe gutters, equal vertical padding and
title. Both pages use `legalTableMarkdownOptions.tsx` for the legal typography, `AnchorLink`, `TableCard`,
scroll container and cell padding. Give equivalent sections equal gaps. Let wide tables scroll inside their cards.
Use 375 and 1280 CSS pixels for the four light and dark stories.

### Keep the provider list in one place

Store the 16 ordered provider and purpose pairs in one web module beside the pages. Generate Trust's table from it.
Key Privacy's detailed disclosures to those entries. Preserve the combined “Exa and Firecrawl” row on Trust and
identify each service's work in Privacy. Keep “Google (Gemini)” identifiable alongside the Google Gemini name.
Test the rendered provider names against the shared list, including grouped names.

Privacy also describes sign-in, device checks, stores, optional video and customer-selected providers.
Keep those disclosures separate. Replacing Privacy's table wholesale would lose them. Update the last-updated date
when publishing and preserve the effective date, existing anchors and unrelated policy sections.

### Put links in the shared components

Use `packages/core/components/Footer.tsx` and `PlanCard.tsx` for both apps. Use the existing Enterprise plan
predicate for Enterprise, Growth and Scale. Keep the link independent of prices, purchase actions and checked benefits.
Use the existing web and mobile link adapters. Mobile resolves the hosted path against `SITE_URL`.

Cover mobile `TermsAgreementText` on sign-in, sign-up and store renewal, plus the
`TermsAcceptanceNotice` links in `TermsAcceptanceSheet`. Keep Trust outside the acceptance sentence.
Check the Settings footer and any other mobile Privacy destinations at apply time. Adding a native route would
duplicate content and break the legal links' return behavior.

### Separate security reporting from support

Change the contact line in `toSecurityTxt` and the email link in `SECURITY.md`. Keep the private GitHub channel,
response times and general Contact links. The current terms-acceptance spec reserves every address for support.
Narrow that rule to general inquiries. Likewise, correct the licensing spec's blanket administrator access and
the docs spec's public-only restriction. The guide already covers connecting private repositories.

## Risks / Trade-offs

The release includes 68.09 and 68.095 before Trust. The owner confirmed the Manual checklist and mailbox.
Compare every factual statement with the fetched main commit, including model routing by payer and kind, both
email formats, storage, deletion, staff and admin access, tracing and provider roles. Cite each mismatch in
`logs/ship-report.md` and keep implementing. Preserve both customer callouts verbatim for the owner's Notion corrections.

- **Chat** → Privacy assigns platform Security chat to Claude Opus through Anthropic and other platform inspection
  chat to Fireworks AI. Customer credentials cover every model call on code including chat.
- **Private email** → Privacy lists finding titles, the Topic link and the episode cover, title and link.
- **Deletion** → Shared public snapshots expire within 90 days. Private snapshots also go with the inspection.

## Migration Plan

Publish the docs, web page and API documents together. Verify both public URLs before distributing mobile links.
Refresh the docs index through the existing job. No data migration is required. If a release fails, revert the
affected links and documents together. Keep the hosted destinations available while installed apps link to them.
