# Design

## Context

`loadSpendSince` joins films to Podcast Episodes for the billed owner and filters the film's entire cost by `topic_videos.created_at`. It also sums every `spends` row with a user into `otherDollars`. Adding owner film rows alone would count some charges twice.

## Goals / Non-Goals

Use the existing spend kinds, UTC windows and billed-user filters. Preserve the cost already accumulated on every film, including films created earlier on release day. Budget thresholds, eligibility rules and the Reaper's use of the film total keep their current contracts.

## Decisions

### Keep track of the portion of each film total that has dated rows

Add `topic_videos.cost_in_spend_rows` with the same fixed precision as `cost`, a constant default of zero and no historical update. Increase both columns by the same owner charge in one SQL update. The pre-release film cost is `cost - cost_in_spend_rows`. It counts on the film's creation date.

An untouched older film with a $4 total contributes $4 at creation. After a $1 rebuild its columns hold $5 and $1. It still contributes $4 at creation, and its dated row contributes $1 on the rebuild date. A new film's first charge increases both columns from zero, so its pre-release film cost is zero.

A release timestamp alone cannot split an older film's growing total. Subtracting all dated rows for each episode at read time would also recover the difference, but would make a cutoff read depend on spend outside its window. The extra column keeps both reads bounded by their respective dates.

### Pair each owner spend row with the update that applies its charge

Use the Podcast Episode's billed owner (`episodes.owner_id`), the episode ID, and the existing spend kind. Use the same six-decimal amount for the increment and insert. Carry the UTC instant the charge was incurred if saving it can cross a day boundary. Skip a zero increment.

Let `recordSpend` accept the caller's transaction, retaining its default database handle for existing callers. On owner writes, propagate a failed insert so the film update rolls back. Keep the existing null-user path through `recordPlatformTopicVideoSpend`, including its error reporting.

| Charge | Where the film cost changes | Spend kind |
| --- | --- | --- |
| First or replacement render | `saveRenderedFilm` in `topicVideoRows.ts` | `topicVideoRender` |
| Bookend rebuild | The guarded publication in `rebuildTopicVideo.ts` | `topicVideoRender` |
| Film image | The update that sets the image hash in `topicVideoImage.ts` | `topicVideoImage` |
| Generated chapter image | The paid draw in `generatedChapterImages.ts` | `topicVideoChapterImage` |
| Picture animation or planner call | `recordTopicVideoSpend` in the callbacks in `generatedPictureAnimation.ts` and `renderVideoScene.ts` | `topicVideoAnimation` or `topicVideoAnimationPlan`, respectively |

Reuse the first-render, replacement, and rebuild transactions. Put the film image, chapter image and animation updates and their corresponding inserts in short transactions. Record the spend only when the update applies the charge. A stale publication, lost image race, or missing film changes neither amount. Separate paid draws for the same episode each get their own row.

### Classify the same way for all three spend reads

Keep the existing film-to-episode join for the pre-release film cost. Sum `cost - cost_in_spend_rows` for films created at or after `since`, using the existing owner filter. In the existing `spends` aggregate, filter by `spends.created_at >= since` and the existing user or plan filter. Assign each row to one of three sums.

- Owner rows of the five film kinds contribute to `podcastEpisodeDollars`, alongside audio, Topic Post Discussions and pre-release film costs.
- Other user rows contribute to `otherDollars`.
- Rows with a null user contribute to `platformDollars` in the all-user read.

Classify by kind and payer. The episode foreign key can become null after episode deletion, so its presence cannot identify a film charge. Keep the current per-kind conversion to cents and request memoization.

## Risks / Trade-offs

- Concurrent charges on one film could lose an increment if a writer reads the total into application memory. Add both amounts in SQL on the film row in the same transaction as the spend insert.
- The migration introduces a second amount on each film. Exercise every owner writer, including the two animation callbacks, and assert that the increase in each column matches the inserted spend.

## Migration Plan

1. Generate and deploy the additive Drizzle migration. The zero default leaves every pre-release dollar attributable to the film's creation date and needs no backfill.
2. Deploy the new cutoff readers before enabling the paired writers. Replace or drain old film workers at the switch so work settled after release uses the paired write.
3. If the writers need to be rolled back, drain owner-billed work and keep the compatible reader and column while correcting the writers. An older reader would count an existing dated charge in both the film total and other user spend.
