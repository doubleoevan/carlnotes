# Tasks

## 1. Compare the disclosures with main

- [x] 1.1 Compare the two customer callouts in [CarlNotes Trust](https://app.notion.com/p/43662400378d81528c23d7a61368ea19) with the revision in the design. Confirm 16 subprocessor rows and 15 FAQ pairs. Flag any wording changes.
- [x] 1.2 Check every factual claim in Trust, the Security FAQ and the new Privacy text against main. Cover chat by payer and kind, HTML and plain text email, encryption, public and private snapshot deletion, staff and admin access, Langfuse tracing and all provider roles. Cite each mismatch and its file in the ship report. Keep the customer callouts verbatim and continue building.

## 2. Publish the Security FAQ in the docs

- [x] 2.1 Add `apps/docs/src/content/docs/topics/security-faq.md` and document it in the docs app guide. Verify the title, all 15 question and answer pairs, order and mail links against the customer callout.
- [x] 2.2 Link the FAQ from the Health Code Inspections guide. Run `bun run build:docs` and check the guide link, FAQ response, sidebar and docs sitemap at the trailing-slash URL. Run `bun run docs:embed` in development and verify the sync succeeds.

## 3. Render Trust and make it discoverable

- [x] 3.1 Inspect the Nightshift catalog with `bun run dev:storybook`. Share Privacy's legal Markdown table options and existing components. Run Privacy and render safety tests, allowing Trust as a static copy page and keeping dynamic content protections unchanged.
- [x] 3.2 Add the ordered subprocessor module, a separate `TrustPage` with Privacy's shared styling and the separate FAQ link. Compare rendered headings, text, lists, table cells and links with the Trust callout. Verify the page loads without Notion.
- [x] 3.3 Add the public `_layout/trust.tsx` route and head, plus the sitemap entry in `apps/api/seo.ts`. Update the web app guide. Add a route test for signed-out HTML, title, canonical URL and indexability. Extend the sitemap test and `apps/api/seo.smoke.ts` to verify one Trust URL and no FAQ URL in the app sitemap.
- [x] 3.4 Add `TrustPage.stories.tsx` with 375px and 1280px views in light and dark. Inspect all four for symmetric insets, section gaps, legible links, table scrolling and page overflow. Verify `bun run build:storybook` passes.

## 4. Bring Privacy and security reporting up to date

- [x] 4.1 Replace all public-only inspection language in Privacy. Extend the page tests for selected repositories, read-only contents and metadata, push events, transient installation tokens and CarlNotes' public token. Check the old restriction is absent.
- [x] 4.2 Align the provider table with the shared list. Test each named provider, Anthropic's coverage and data terms, GPT selection, all four customer credential options including chat, Gemini audio, Anthropic's Claude Opus for platform Security chat, Fireworks AI for other platform chat, Resend's private email with finding titles, Topic link and episode cover, title and link and Exa's two inputs. Preserve existing non-inspection disclosures.
- [x] 4.3 Describe the 90-day expiry of shared public snapshots, private snapshot deletion and finding retention and exact staff access text in Security. Check the administrator distinction under Public and shared topics. Verify the new dates, existing anchors and unrelated policy protections with the Privacy tests.
- [x] 4.4 Update `toSecurityTxt` and `SECURITY.md`. Test the exact security address in both and retain expiry, canonical URL, preferred language, private GitHub reporting, response times and general support links.

## 5. Connect web and mobile

- [x] 5.1 Add Trust beside Privacy in the shared footer and on every Enterprise tier in the shared plan card. Test both intervals, signed-in and visitor states, read-only plans, link order and unchanged purchase actions. Verify other cards have no Trust link.
- [x] 5.2 Adapt the web and mobile links through existing link components. Check every mobile Privacy entry, including sign-in, sign-up, renewal, Settings and the acceptance sheet. Test browser return, form state and unchanged acceptance behavior.
- [x] 5.3 Compare rendered web, iOS and Android states using the mobile accessibility checklist. Record shared components, adapter differences, wrapping, focus, touch targets, theme parity and any unverified states.

## 6. Verify the change together

- [x] 6.1 Run `bun run smoke:seo` and follow both FAQ links against the built site. Verify a cookie-free Trust request returns full HTML with no indexing exclusion and the docs URL resolves.
- [x] 6.2 Run `bun run check` and `openspec validate add-carlnotes-trust --strict`. Confirm both pass and include any remaining publication discrepancies in the review.
