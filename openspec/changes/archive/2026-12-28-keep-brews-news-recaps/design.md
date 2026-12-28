# Design

## Context

Home and the unscoped updates list share one daily recap. A Café uses the selected period’s first page and the viewer’s audience. The app can refuse a reservation and the model service can reject the account’s budget separately.

## Goals / Non-Goals

Keep the last usable AI recap on Home and on the reader’s own Café without paying for another call. Keep the existing allowance, rate limits, first-generation behavior, reading state, MCP results and response shapes. No change to other readers, the visitor view, Teams or Specials.

## Decisions

- Keep one successful result per reader for Home and one per reader and period for the owner view of their Café. Use a 31-day Redis lifetime to cover one monthly cycle. Date the fallback in UTC so a week-old note cannot look current. Keep failures and budget decisions for only one minute. A dated note never goes into the fresh cache.
- Keep a digest of the original row identities, Topic names and titles. Reload saved Finding IDs under current subscription, permission and activation rules. Use the current authorized Café page when it still matches. Otherwise, replay the stored page cursor under today’s permissions. Omit closed Inspections from both pages. This lets new activity displace old rows without losing a safe recap. If any source changed or access cannot be verified, omit the note. Empty pages and non-budget errors retain their existing behavior.
- Keep the text inside the existing nullable string for all supported clients. Discard inactive text and hide it during failed or pending access checks. Let active queries refresh after a minute so a budget reset can restore fresh output.
- A separate allowance would authorize additional spending. The owner chose no extra calls. The account override remains independent.

## Risks / Trade-offs

A cache eviction or a source edit may remove the last usable note. The news itself stays readable. Check permission each time a budget marker is read. Preserve the five-second Home deadline. Store no raw source titles in the extra cache.

## Migration Plan

No database changes. Existing cached text has no source evidence. Start retaining recaps on successful writes after deployment. Redis expires retained entries automatically.
