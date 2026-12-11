# Apply notes: add-security-inspection

## Approvals (2026-12-10)

The owner approved the design on 2026-12-10 with three changes, now folded into the design and the specs:

1. A public Security create becomes private, as a private repository's public create does. It is not an error. The
   `topics_security_never_public` check constraint stays, and every later edit to public is refused with "Security
   inspections can't be public."
2. Members' surfaces get no Security-specific filter. Search, News and the other members-only surfaces follow the
   existing access model, as they do for private and invite-only Topics of every kind. Surfaces limited to public
   Topics stay as they are.
3. Podcast episode and film scripts never include exploit steps. Code stills redact only secret values (keys, tokens
   and passwords) and otherwise show code exactly as the other kinds do.

Approved as written:

- The six subjects and the 26 closed finding types.
- The severity rubric and its ceilings: Configuration and Cryptography at `high`, `regexDenialOfService` at `medium`,
  and test or example credentials at `low`.
- Speech and film render on the usual platform service.
- An own key falls back to the account's recommended Claude Opus model, the preview names that model, and an OpenAI
  key is refused.
- Ranking runs in code, as Quality's does.
- Security's finding titles run on Claude Opus.
- Fix Prompt model rows suggest Claude Code only.
- Growth inspects weekly.
- Takeaways flow inward only: Security writes only `security` Takeaways, and only Security Topics read them.

## Evaluation baseline

The baseline is the committed result in `evals/results/inspection-findings.json`, run on 2026-12-10 at `8edeee2b` with
the uncommitted changes that `61d22e6b` then committed. This change started from `61d22e6b`, so no inspection prompt,
alias, finder or model differed from the run.

| Kind | Fixture | Units passed | Cost | Duration |
|---|---|---|---|---|
| Performance | orders-api | 6/6 | $0.71 | 87s |
| Performance | inventory-service | 6/7 | $0.81 | 108s |
| Performance | shop-monorepo | 7/7 | $0.80 | 107s |
| Quality | quality-store | 20/20 | $2.82 | 385s |
| Tech Stack | tech-stack | 20/20 | $0.17 | — |

Overall: 59 of 60 units passed, $5.31 in all, bar met. The writers were `health-inspection-performance-full`,
`health-inspection-performance`, `health-inspection-quality-full` and `health-inspection-quality`, graded against
labels.

## Security evaluation

**The findings eval met the bar with the Security fixture, so `SECURITY_INSPECTIONS_ENABLED` is on.** On December 10,
2026 `inspectionFindingsEval.ts` ran at `61d22e6b` with this change's uncommitted work, through the throwaway LiteLLM on
port 4190 with the prompt registry off. 79 of 80 units passed for $6.62 in all. The result is in
`evals/results/inspection-findings.json`, uncommitted with the rest of the change.

| Kind | Fixture | Units passed | Cost | Duration |
|---|---|---|---|---|
| Performance | orders-api | 6/6 | $0.72 | 88s |
| Performance | inventory-service | 6/7 | $0.90 | 122s |
| Performance | shop-monorepo | 7/7 | $0.79 | 106s |
| Quality | quality-store | 20/20 | $2.82 | 362s |
| Security | security-portal | 20/20 | $1.22 | 256s |
| Tech Stack | tech-stack | 20/20 | $0.17 | — |

Performance and Quality matched the baseline. Performance again missed `build_stock_report` in inventory-service, and no
kind flagged a clean control.

Security found all 10 planted weaknesses: `searchOrders`, `renderBio`, `exportAllUsers`, `getInvoice`,
`PAYMENT_API_KEY`, `downloadAttachment`, `fetch_preview`, `hashPassword`, `createResetToken` and `corsOptions`. It
flagged none of the look-alikes or the excluded `legacy/` package, returned no extra finding for a person to classify
and leaked no secret marker. The eval fails a run if a Security call names an alias outside the Security set or another
model serves it, and the run passed. All 41 attempts resolved their cost, and the pass finished without compaction. One
fix effort differed from its label: `server/cors.ts corsOptions` was labelled medium and reported small. The eval
reports fix effort but does not grade it.

## Database

`0231_security_inspections` adds the `security` enum value and the `topics_security_never_public` constraint in one
migration. The migrator runs every pending migration in one transaction, so the constraint compares the kind as text,
and a marker table tells `packages/db/migrate.ts` to seed Security's Claude Code Fix Prompt rows after the commit.

On an isolated Postgres 16 with pgvector and the Neon WebSocket proxy, migrated to 0230 with a public Performance, an
invite-only Quality and a private scan Topic:

- 0231 applied after 0230 and all three Topics kept their rows.
- A private Security Topic saved.
- An insert of a public Security Topic and an update of the private one to public were both refused by
  `topics_security_never_public`.
- The three Security rows were seeded (Opus 5.5 at medium for small fixes, high for medium and large) and the marker
  table was dropped.

## Mobile contract snapshots

`bun scripts/check-contract-freeze.ts` reports that the one live snapshot, 0.1.0, stays compatible. No snapshot
changed. The snapshot's response fields read an inspection kind as `performance`, `quality` or `unknown`, so a released
app shows a Security Topic's kind and a `securityModelUnavailable` refusal as unknown, as it already does for Tech
Stack. `contracts/releases.json` lists no submitted or released app version yet.

## Model proxy

The four `health-inspection-security*` aliases each answered a one-line request through a throwaway LiteLLM on port 4190
that mounted this worktree's `litellm-config.yaml`. `bun run litellm:restart` was not run here because the compose
project is shared by every worktree, and recreating it from a worktree would mount the worktree's config into the main
dev proxy. Run `bun run litellm:restart` from the main checkout once this change lands.

## Security paired reads

**The paired reads measured one package, not CarlNotes, and no code defect makes the incremental read cost more.** Both
reads selected from `packages/client`: 47 files, 6,037 lines and 227,337 bytes. A Security read of the whole repository
at HEAD selects 4,326 files, 436,953 lines and 17,691,187 bytes, so the package is 1.3% of it by bytes. On the package
the incremental read cost 1.33 and 1.15 times the full read in two runs. The full read opened 7 of its 47 files, and the
incremental read opened all four of its files in each of its six subjects.

`pairedReadsEval.ts --security` ran twice on December 10, 2026 from this worktree through the throwaway LiteLLM on port
4190, with the prompt registry off so the bundled prompts ran. It bound every call as a Security inspection on Claude
Opus, and each read had Quality's 5,000-cent reservation. `git ls-tree` listed `packages/client` with the root guides
and four skills. Security's selection kept 47 of the 68 client files and left out the package's AGENTS.md, its 20 test
files and every guide. `claude-opus-5-5` served every attempt on a Security alias: `health-inspection-security-full` at
high effort for the full finder, `health-inspection-security-incremental` at xhigh for the incremental finder and
`health-inspection-security` at xhigh for the architecture calls. The platform paid every attempt. No read compacted,
and neither run found an issue, so no recheck or guidance ran.

The full read used a16d3503fb3fed1fd2613fce696e689f8162513e. Git confirmed that 8101895454379a1f46ee8615ad2cd74eded6330b
descends from it. The changed files were `fixPromptClient.ts` and `inspectionClient.ts`, 18,032 of 227,337 bytes
(7.93%). The planner returned incremental with no fallback reason, removed path or uncovered neighbor. It added their
neighbors `apiClient.ts` and `clientWrite.ts`, so the incremental read selected four files: 868 lines and 33,829 bytes.

Quality's pair, 60d5ef19 to 0bb1f3e5, makes a full Security read for coverage. Security leaves out the guides that
Quality reads, so its selection there is 45 files and 195,714 bytes. Its allowance for unchanged neighbors is 10% of
that, and one neighbor did not fit. So Security uses the latest pair of client commits, which it reads incrementally.

| Run | Read | Role | Attempts | Input | Cache read | Cache write | Output | Tool bytes | USD |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Full | architecture | 1 | 3,517 | 0 | 0 | 3,861 | 0 | $0.0912880 |
| 1 | Full | finder | 29 | 70 | 357,394 | 77,735 | 8,809 | 155,703 | $0.6366138 |
| 1 | Incremental | architecture | 1 | 4,199 | 0 | 0 | 3,688 | 0 | $0.0905560 |
| 1 | Incremental | finder | 36 | 84 | 430,169 | 113,304 | 11,231 | 266,795 | $0.8775098 |
| 2 | Full | architecture | 1 | 3,614 | 0 | 0 | 4,648 | 0 | $0.1074160 |
| 2 | Full | finder | 34 | 80 | 459,757 | 90,244 | 9,137 | 182,235 | $0.7262314 |
| 2 | Incremental | architecture | 1 | 4,461 | 0 | 0 | 4,190 | 0 | $0.1016440 |
| 2 | Incremental | finder | 32 | 76 | 391,863 | 113,556 | 10,624 | 265,747 | $0.8589366 |

Run 1's full read cost $0.7279018 and its incremental read $0.9680658. Run 2's cost $0.8336474 and $0.9605806. These are
metered model charges at the configured rates. The customer paid $0, and speech and film were not run.

### Why the incremental read cost more

The accounting holds. Run 2 recorded every tool call that the finder answered, and the counts matched the calls in the
saved steps for every subject. Each attempt counts once with its latest usage row, and every attempt's cost matches the
configured rates exactly. Those rates are Claude Opus 5.5's published prices: $4 per million input tokens, $0.20 for
cache reads, $5 for five-minute cache writes and $20 for output. The provider put every cache write in a five-minute
entry.

The difference is what each read opened:

- **The full read opened 7 of its 47 files.** Its six subjects searched the selection 21 times and read 818 distinct
  lines, 3 files whole. Security's subject prompt starts at the external entry points, and a client package has none.
  The static sink checks scanned all 47 files and found no candidate. The other 40 files were seen only through the map
  and the searches.
- **The incremental read opened its four files in every subject.** Its 33,829 bytes are 1,061 bytes over the 32 KiB
  limit under which `shouldCombineInspectionSubjects` in `inspectionFinder.ts` runs every subject in one session. So
  each subject ran its own session and read all 868 lines.

| Run 2 finder | Files opened | Distinct lines | Line reads | Searches | Tool bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full | 7 of 47 | 818 of 6,037 | 1,864 | 21 | 182,235 |
| Incremental | 4 of 4 | 868 of 868 | 5,208 | 11 | 265,747 |

The incremental finder made 2.8 times the full finder's line reads at 1.18 times its cost, because the prompt, the tools
and the map are most of each session at this size. Run 1 recorded no coverage, but its tool bytes show the same pattern:
each incremental subject read the same four files, 266,795 tool bytes in all against the full finder's 155,703. The full
finder runs at high effort and the incremental finder at xhigh, the efforts every kind shares.

On a repository with entry points, the full read opens more of its selection, while an incremental read stays near its
change: the planner adds unchanged neighbors up to 10% of the selection's bytes, at most 2 MiB. Neither run measured a
repository like that.

<details>
<summary>Run 2 by subject</summary>

| Read and subject | Attempts | Files | Distinct lines | Searches | File reads | Tool bytes | Cache read | Cache write | Output | USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Full · injection | 6 | 2 | 140 | 3 | 2 | 22,927 | 66,996 | 19,111 | 1,663 | $0.1423 |
| Full · accessControl | 5 | 3 | 516 | 0 | 4 | 36,744 | 68,889 | 15,827 | 1,358 | $0.1201 |
| Full · secrets | 6 | 4 | 290 | 5 | 4 | 31,984 | 86,246 | 14,368 | 1,531 | $0.1198 |
| Full · inputHandling | 6 | 3 | 168 | 4 | 3 | 28,361 | 82,539 | 13,202 | 2,068 | $0.1239 |
| Full · cryptography | 5 | 1 | 110 | 7 | 1 | 19,245 | 60,492 | 9,517 | 1,299 | $0.0857 |
| Full · configuration | 6 | 3 | 640 | 2 | 4 | 42,974 | 94,595 | 18,219 | 1,218 | $0.1344 |
| Incremental · injection | 4 | 4 | 868 | 0 | 6 | 43,081 | 40,621 | 22,505 | 1,590 | $0.1525 |
| Incremental · accessControl | 4 | 4 | 868 | 0 | 6 | 43,081 | 45,721 | 17,297 | 1,623 | $0.1281 |
| Incremental · secrets | 6 | 4 | 868 | 2 | 6 | 44,092 | 76,001 | 17,989 | 1,518 | $0.1356 |
| Incremental · inputHandling | 6 | 4 | 868 | 1 | 6 | 43,640 | 84,418 | 18,014 | 2,072 | $0.1484 |
| Incremental · cryptography | 6 | 4 | 868 | 5 | 6 | 45,256 | 69,057 | 18,367 | 1,636 | $0.1384 |
| Incremental · configuration | 6 | 4 | 868 | 3 | 6 | 46,597 | 76,045 | 19,384 | 2,185 | $0.1559 |

</details>

### Titles on Claude Opus

The full read found no issue, and a Security inspection with no untitled issue makes no titles call. So the Opus
titles difference on this read is $0. The harness still made one call over no issues, which production skips. Its 856
input and 10 output tokens cost $0.003624 on Opus and would cost $0.0000906 on the shared Haiku titles model. That is
$0.0035334 for the prompt alone.

For a figure per issue, a one-off script titled the eval's 10 Security findings in one call through
`requestInspectionFindingTitles`, as a Security inspection does. `claude-opus-5-5` served it on
`health-inspection-security-titles` and titled all 10. Its 1,732 input and 481 output tokens cost $0.016548. The same
tokens cost $0.0004137 on the shared Haiku titles model. The difference is $0.0161343, about $0.0016 per issue. No title
gave exploit steps or a secret value.

### Compared with Quality and with the estimate

Quality's paired reads of the same package cost $27.10 and $16.75 on Fable. They kept 20 and 30 open issues and spent
$13.45 on guidance. Quality's full finder read 1,978,625 tool bytes for 296,288 selected bytes, 6.7 times its selection,
and its incremental finder cost 60.8% of its full finder. Security's full finders read 0.7 and 0.8 times their selection
in tool bytes and found no issue. A repository where Security finds issues costs more per read, for rechecks and
guidance.

Before a Topic has a succeeded Inspection, the New inspection dialog estimates the package's 227,337 bytes at $10.37 for
Security, mostly the kind's $9 fixed part. That is 12 to 14 times the measured full reads. For the whole repository's
17,691,187 bytes the dialog estimates $115.15. No full Security read of a repository that size has run, so its cost is
unmeasured. Later estimates scale the default by the Topic's own succeeded Inspections, podcast episode and film
included (`toInspectionEstimateCents` in `inspectionSchedule.ts`), for every kind.

## Security pricing sensitivity

The catalog in `packages/contracts/plans.ts` is unchanged, so each plan's room for cost is Quality's. Each cell gives
the maximum combined monthly cost at a gross margin. Annual rows use monthly recognized revenue, ten payments over
twelve months. Amounts are US dollars.

| Plan | Payer | Billing | Revenue per month | 60% | 70% | 80% |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Enterprise | Platform | Monthly | 299.00 | 119.60 | 89.70 | 59.80 |
| Enterprise | Platform | Annual | 249.17 | 99.67 | 74.75 | 49.83 |
| Enterprise | Own key | Monthly | 149.00 | 59.60 | 44.70 | 29.80 |
| Enterprise | Own key | Annual | 124.17 | 49.67 | 37.25 | 24.83 |
| Growth | Platform | Monthly | 799.00 | 319.60 | 239.70 | 159.80 |
| Growth | Platform | Annual | 665.83 | 266.33 | 199.75 | 133.17 |
| Growth | Own key | Monthly | 399.00 | 159.60 | 119.70 | 79.80 |
| Growth | Own key | Annual | 332.50 | 133.00 | 99.75 | 66.50 |
| Scale | Platform | Monthly | 1,999.00 | 799.60 | 599.70 | 399.80 |
| Scale | Platform | Annual | 1,665.83 | 666.33 | 499.75 | 333.17 |
| Scale | Own key | Monthly | 999.00 | 399.60 | 299.70 | 199.80 |
| Scale | Own key | Annual | 832.50 | 333.00 | 249.75 | 166.50 |

Security reads monthly on Enterprise, weekly on Growth and on every push to the default branch on Scale. Scale reads
weekly without the GitHub App's push events. Security has no free Topic, so the model has no free uptake. Scheduled
reads use Quality's Light, Central and Heavy shares: 25%, 60% and 100% of opportunities have a changed head, and 5%,
10% and 25% of changed reads are full. Push reads assume 20, 60 and 160 pushes per repository per month. The upper
bound is one start an hour, 730 a month. A read is full at least every 90 days (`age` in `inspectionReadDecision.ts`),
so a repository read once a quarter or more has at least a third of a full read each month. Quality's model left that
rule out.

The Observed row keeps the Central counts and takes its full share from Security's decisions on the last 12 pairs of
client commits: 7 were full, 5 for coverage and 2 for change, and 5 were incremental. These are feature commits, not
single pushes. None of these ranges is a claim about customers' repositories.

| Usage | Monthly, full / incremental | Weekly, full / incremental | On every push, full / incremental |
| --- | ---: | ---: | ---: |
| Light | 0.250 / 0.000 | 0.333 / 0.750 | 1.000 / 19.000 |
| Central | 0.333 / 0.267 | 0.333 / 2.267 | 6.000 / 54.000 |
| Heavy | 0.333 / 0.667 | 1.083 / 3.250 | 40.000 / 120.000 |
| Observed | 0.350 / 0.250 | 1.517 / 1.083 | 35.000 / 25.000 |
| Upper bound, one start an hour | — | — | 73.000 / 657.000 |

**No measured read prices a repository.** The paired reads cost $0.73 to $0.97 for a 227,337-byte package, and the
dialog's default estimate for a full read of a repository the size of CarlNotes is $115.15. So this section gives the
most a read may cost on average while a plan keeps its margin, and compares that with both figures.

### Margin sensitivity at capacity

**Illustrative scenario, not actual gross margin.** As in Quality's notes, existing products and overhead take 20% of
revenue before Security, and every executed read adds $1 for unmetered reader, storage, speech and film costs, on
own-key plans too. Every inspection records a podcast episode and renders its film, and its budget check holds $15 for
the recording (`INSPECTION_RECORDING_RESERVATION_CENTS`). So $1 is a placeholder, not an estimate. The table uses the
Central counts with every repository slot in use: 0.6 reads a month on Enterprise's repository, 7.8 on Growth's three
and 600 on Scale's ten. No plan reaches 80%, because overhead alone takes 20%. With the owner's key the customer pays
for Security's model calls, so an own-key margin is the same at any model cost.

| Tier | Payer | Billing | Revenue | Reads | Margin with free model calls | Average read at 70% | At 60% |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Enterprise | Platform | Monthly | $299.00 | 0.6 | 79.8% | $48.83 | $98.67 |
| Enterprise | Platform | Annual | $249.17 | 0.6 | 79.8% | $40.53 | $82.06 |
| Enterprise | Own key | Monthly | $149.00 | 0.6 | 79.6% | — | — |
| Enterprise | Own key | Annual | $124.17 | 0.6 | 79.5% | — | — |
| Growth | Platform | Monthly | $799.00 | 7.8 | 79.0% | $9.24 | $19.49 |
| Growth | Platform | Annual | $665.83 | 7.8 | 78.8% | $7.54 | $16.07 |
| Growth | Own key | Monthly | $399.00 | 7.8 | 78.0% | — | — |
| Growth | Own key | Annual | $332.50 | 7.8 | 77.7% | — | — |
| Scale | Platform | Monthly | $1,999.00 | 600 | 50.0% | Misses | Misses |
| Scale | Platform | Annual | $1,665.83 | 600 | 44.0% | Misses | Misses |
| Scale | Own key | Monthly | $999.00 | 600 | 19.9% | — | — |
| Scale | Own key | Annual | $832.50 | 600 | 7.9% | — | — |

### Decisions at 70%

**Enterprise.** On annual platform billing, reads may average $40.53 and still keep 70%, more than 40 times the measured
package reads. The $115.15 default estimate of a CarlNotes-sized full read is above that, but the default estimate was
12 to 14 times the measured package reads.

**Growth.** On annual platform billing, reads may average $7.54, almost 8 times the measured package reads. A repository
whose full reads cost tens of dollars misses 70% at weekly reads.

**Scale.** Misses 70% on every billing option, own key included, even with free model calls. At 60 pushes per repository
a month, ten repositories make 600 reads a month. Their $600 of per-read placeholder alone is more than the $166.58 left
at 70% on annual billing. The $1,600 monthly budget pauses inspections once spend reaches it. Ways to bring push reads
within 70%, none of them in this change: record the podcast episode and film only if a push read changes the findings,
start push reads at most once a day, or charge for Scale's push reads.

Whether Enterprise and Growth keep 70% depends on what a large repository's reads cost, and no such read has run. Keep
the listed prices during validation, and withhold a final price decision until worker, media and other-product costs and
a full read of a large repository are measured. A budget ceiling is not observed spend. No Stripe setting changed.

## Follow-ups for every kind

These are access gaps for every inspection kind and every Topic, not only Security. This change fixes neither.

- A pending team invitee sees every Topic row on the team page, private and invite-only Topics included
  (`apps/api/team/teamPage.ts`).
- An admin reading a profile sees the owner's invite-only Topics, and private Topics whose Personal sources text was
  converted, without membership or a repository grant check (`toOwnTopicFilter` in `packages/db/profileReadAccess.ts`,
  read by `apps/api/profileCards.ts`).

## Decided: the incremental Security finder's effort

The incremental Security finder runs at the effort Performance's does. `health-inspection-performance-incremental` and
`health-inspection-security-incremental` both set `reasoning_effort: xhigh` in `litellm-config.yaml`, and both full
aliases set high. So the config already matches, and nothing changed.

## Decided: ratings of shared facts from a Security Topic

A Security Topic's members may rate every fact in its Codebase checklist. A vote on a shared fact applies to the pool
like any other Topic's vote, because a wrong fact is wrong for every kind and a vote holds no security content. Nothing
is refused, no button is hidden, and no migration was needed. Only security facts, with the correction notes and
rejected paths of their votes, stay inside Security. The repository-memories delta says so in its own requirement, and
`repositoryJournal.test.ts` checks that a Security Topic's down-vote on a `product` fact reaches Performance, Quality
and Security reads alike.


## Decided: chat on a Security Topic

Chat on a Security Topic runs on Claude Opus. `chatModel` in `packages/models/models.ts` returns
`health-inspection-security-chat` for a Security Topic's reply, which also serves the podcast player's questions, a
Topic Post's questions on that Topic and a team room's reply. `retrieve.ts` embeds no question on a Security Topic, and
`retrieveInspection.ts` embeds no issue, so issues rank by exact terms. The turn reserves at the alias's prices through
`maxChatTurnDollars`, and `toChatTurnCost` charges the tokens the alias served at those prices. A Security Topic's
turn gets no suggested reply.

A live check through a throwaway proxy with this worktree's config ran the three call shapes on the alias:

| Call | Result |
| --- | --- |
| Chat reply with a tool | Streamed in 2.1 s, 183 output tokens |
| Podcast reply, structured output | Parsed in 2.4 s, 129 output tokens |
| Suggested reply, 60 output tokens | Timed out at 2 s, and with 30 s it returned no parseable object in 1.8 s |

Opus 5.5 always thinks, and thinking spends the suggestion's 60 tokens, so Security skips the suggestion.

Calls that read no findings stay as they are: an attachment's description reads only the user's upload, and the team
chat reads only the Topic's name and prompt. A spoken reply sends Carl's finished text to the platform speech route,
and that text can quote issues. It stays on, as an episode's speech does.

## Decided after the ship review

- **The incremental Security read adds the controls its callers import.** The planner already selected each changed
  file's callers and imports, and the callers of its callers, for every kind, so the earlier note that the read saw
  only changed files was wrong. What it left out was the middleware a calling route imports. `expandSecurityReadPaths`
  in `inspectionReadDecision.ts` adds the files each selected file imports from the same allowance, and the read turns
  full if they don't fit. `inspectionReadDecision.test.ts` checks a changed helper, its handler, the route and the
  route's middleware.
- **A Security finding in an unchanged file keeps its result with no call.** `recheckInspectionFindings.ts` dropped the
  Security-only rule that any changed file sent every finding to the model. The planner's unchanged set already leaves
  out every file in a changed top-level folder and every direct caller or import of a changed file. A recheck on an
  incremental read also reads up to four changed files that import the finding's file or that it imports, 200 lines
  each, and `inspection-security-recheck.md` (version 2) says so. The scenario "A control added elsewhere" now names a
  route file that adds the check, and two scenarios cover the planner and the unchanged area. This ends the baseline
  cycle on Scale's every-push schedule.
- **The finder prompt asks a source and a reach only of Injection, Access control and Input handling findings.**
  `inspection-security-findings.md` is version 2, matching the verification rule.
- **Small incremental reads share one session up to 64 KiB.** `MAX_COMBINED_SUBJECT_READ_BYTES` in
  `inspectionFinder.ts` replaced the 32 KiB limit for every kind, so the 33,829-byte read measured above would now run
  its subjects in one session. `findInspectionFindings.test.ts` checks 40 KiB and 70 KiB selections.
- **The findings eval reran on the version 2 prompts on December 11.** It met the bar with 79 of 80 units for $6.64,
  and `evals/results/inspection-findings.json` now has the per-kind `suites` rows: Performance 9 of 10, Quality 10
  with one unlabelled extra, and Security 10 with no flags, no extras and no leaks. The extra says the `quality-store`
  fixture's `bun run lint` runs `tsc --noEmit` with no `tsconfig.json`, and it waits for a person to label. The eval
  runs no rechecks, so the version 2 recheck prompt rests on its unit tests.
- **No whole-repository Security read before release.** The $115.15 estimate stays unmeasured. Production reads will
  measure it, and the estimate will be revised from them.

## Decided in QA: Security gets a README badge

A Security Topic's README badge shows `security` and the score, like a private Topic's badge of another kind. It is
offered for any pick of workspaces: a rule limiting it to inspections of every workspace was considered and dropped,
because the badge names a kind and a score, not coverage, and the Topic page shows the workspaces. The living
`inspection-badges` spec still said non-public Topics get no badge, which `fd59128d` changed in code, so the delta
describes badges for every visibility.
