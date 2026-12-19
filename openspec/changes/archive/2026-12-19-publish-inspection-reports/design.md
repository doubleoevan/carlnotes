# Design

## Context

The comparison holds a Topic lock, writes findings and suppresses partial grades. Recovery skips succeeded rows. A provider wait happens before publication. Earlier rows can predate the encrypted progress cursor.

## Goals / Non-Goals

Keep paid evidence, expose gaps and avoid duplicate charges, mail or status changes. Never bypass access control, cross provider boundaries on a customer key, or restore a deleted Topic. Do not change a newer finding during historical recovery.

## Decisions

1. Start with Better Auth. Merge evidence by fingerprint within one Inspection and Topic. Use its own saved grade inputs. Publish under lock, invalidate after commit and retry outstanding media independently. Backfill suppresses mail and development media.
2. Distinguish unfinished, inapplicable and complete areas. Compare identical coverage only. When no area finishes, omit the numeric grade and show issue and area counts. Keep every issue available for a Fix Prompt.
3. Retry with backoff, attempt allowed routes and publish interim results during a durable provider pause. Keep the original reservation and revision fence. Only the final write releases report mail.
4. Select relevant paths once before measuring. Quality needs rulebooks, Security needs configuration and private delivery, Performance uses runtime evidence and Tech Stack needs manifest resolution and call sites. Tech Stack has a package pass instead of independent code sessions.
5. Use scoped bytes, shared prompt caching, bounded independent work and reserved verification. Choose cheaper routes only with measured parity. Use stored receipts only. Scale partial scope by files and bytes, weight complete samples higher and separate fixed work. Keep one Run button with an overage line.

## Delivery and measurement

- Store the interim card without a terminal timestamp. Keep the current media playable while the final script waits in an encrypted step. Replace the audio, script and chapters together on the same episode. Swap the film only if it still points to the previous key.
- Record at most three concurrent area sessions after the first real turn. Serialize checkpoint commits. Bound independent verification and guidance work at four. Leave Tech Stack on its local package shortlist.
- For each partial area, average its cost per opened file times eligible files and its cost per opened byte times eligible bytes. Use counts alone when the archived byte breakdown is missing. Impute an unread area's rate from the same Inspection only. Give a complete sample four times the weight of a projection. Print one estimate to the owner.
- Scope the existing monthly cutoff to a reminder. Respect customer-provider limits and account changes. Release one report email before enrichment and wait for film completion by signal on new workflow histories.

## Risks / Trade-offs

Historical snapshots may be absent. Report missing evidence separately. A partial grade cannot prove a fix or establish a complete incremental baseline. Preserve previous Temporal commands for replay. Require a green gate before changing the next group. Deployment needs a separately authorized release because this worktree must stay uncommitted.
