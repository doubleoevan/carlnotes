# Tasks

## 1. Account for pre-release film cost and dated spend

- [x] 1.1 Add a non-null, six-decimal `cost_in_spend_rows` with default zero to the film schema in `packages/db/schema/podcast.ts`. Run `bun run db:generate` and verify an existing film keeps its total and has zero cost in spend rows with no data backfill.
- [x] 1.2 Update `packages/db/recordedSpend.ts` to sum the pre-release film cost by film creation time. Classify dated rows by payer and the five film kinds. Extend `recordedSpend.test.ts` to verify the owner, free non-admin plan, and all-user sums, including Podcast Episode, other user, and platform dollars separately.
- [x] 1.3 Exercise the production spend query against timestamped fixtures. Test an October film rebuilt in November, an untouched film from earlier in the release month, and a release-day film charged again that day. Assert exact UTC day and month totals across midnight, including a post-release first render counted once.
- [x] 1.4 Update the `recordedSpend.ts` and `spends.ts` entries in `packages/db/AGENTS.md` and the spend schema comments. Check the documented payer, date, pre-release film cost, and category against the fixtures.

## 2. Record each owner charge with its film update

- [x] 2.1 Allow `recordSpend` to write on the caller's transaction. Use the episode owner, existing spend kind, incurred time and same rounded amount for each paired write. Verify a zero charge inserts nothing and a failed insert rolls back both film amounts.
- [x] 2.2 Wire the first and replacement render writes in `topicVideoRows.ts` and the bookend rebuild in `rebuildTopicVideo.ts`. Test successful publication, repeated publication, and a lost rebuild race. Assert one row per applied charge and the expected running film total.
- [x] 2.3 Pair the guarded film-image write in `topicVideoImage.ts` and each paid chapter draw in `generatedChapterImages.ts`. Verify a losing film-image update records nothing and two distinct chapter draws each add their own amount.
- [x] 2.4 Pass the picture animation and animation-plan kinds from both callers of `recordPictureAnimationCost`. Test both owner charges and the platform-paid animation on an owner's film. Assert payer, kind, episode and film total.
- [x] 2.5 Verify `recordPlatformTopicVideoSpend` still uses the null-user path, including its existing failure behavior. Check the pipeline guide's film billing entry against the owner and platform writer tests.

## 3. Verify the full accounting path

- [x] 3.1 Read back a pre-release film after an owner-billed rebuild through the cutoff sum. Assert the old amount, new amount, displayed total, and all-user total match the dated fixtures. Check that the Reaper still uses the film's running cost.
- [x] 3.2 Run `openspec validate date-owner-film-spend --strict` and `bun run check` and confirm both pass.
