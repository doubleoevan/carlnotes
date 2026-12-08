# Health Code inspection implementation and measurements

The owner approved the design on December 7, 2026. Apply A through E without a pricing pause. Evan runs ship. No agent commits or pushes.

- Escalate scheduled work to a funded full read automatically and notify. Reconfirm manual work only.
- Permit a confirmed owner Full re-read on the same SHA.
- Start with 200 lines, 16 KiB and 20 search hits. Raise limits when evidence suffers.
- Keep at least $500 for the full-read ceiling unless the owner approves a reduction. Available plan funds still apply.
- Use 70% target gross margin with 60% and 80% sensitivities in milestone C.

The historical $180.983195 at 08dcada is a comparison point. Record the new instrumented measurement separately. Keep rates, model, effort, selected files and commits constant when comparing each cut.

## Launch pricing

Monthly and annual launch prices are $299 and $2,990 for Enterprise ($149 and $1,490 with your own key), $799 and $7,990 for Growth ($399 and $3,990 with your own key), and $1,999 and $19,990 for Scale ($999 and $9,990 with your own key). Use separate Stripe test and live prices. Keep existing subscriptions on their original prices. When revising a price, create a new price and archive the previous one.

## Starting evaluation

At a020edc3 the December 7 development run found 10/10 defects, 0 flagged clean symbols and 0 unlabelled findings. Fix size matched 9/10. The three fixtures cost $1.1786286 in 166 seconds. The full report is in baseline-findings.json.

## External checks after the local ship gate

Evan approved merging after local checks on December 7. These checks remain open. The unchecked tasks in this change retain their original acceptance criteria, including the items that combine implemented code with live verification.

- [ ] Route `github-dev.carlnotes.com` to the existing `carlnotes-dev` tunnel. Run `cloudflared tunnel route dns carlnotes-dev github-dev.carlnotes.com` and use the checked-in ingress for `/api/webhooks/github-app`. Test signed delivery, redelivery, removal during a read and reconnection. Reconnect development grants created before we stored the verified GitHub user ID.
- [ ] Grant sandbox Prices read access. Verify all twelve Enterprise prices, checkout, portal changes, cancellations and event ordering against the sandbox.
- [ ] Supply dedicated provider test credentials and a spending limit. Verify Anthropic, OpenAI, Bedrock and Vertex routing, interruption, receipt settlement and model eligibility before approving customer execution. A pending charge stays reserved until a verified result settles the original attempt. Investigate missing receipts with the provider before resuming.
- [ ] Check signed-in iOS and Android flows for GitHub access, private visibility, the Binder, estimates, key setup and recovery. The owner tested a private repo locally. The signed-in device flows remain unverified.
- [ ] Rehearse migration and rollback on staging, including a pre-upgrade workflow history. Reconcile shared development migration history before updating that database. Check grant removal across private media and public discovery.
- [ ] Measure a seven-day change that fits the incremental threshold. The week we sampled required a full read. Keep synchronous calls until the proxy supports compatible batches. Durable partial-batch settlement and rollback remain unimplemented.

## GitHub connection checks on December 7

GitHub matched each app’s name, slug, ID and OAuth client ID using the configured signing key. Uncached Doppler reads matched the runtime values. Both apps initially failed OAuth. After Evan updated the settings, CarlNotes Dev and CarlNotes each returned `bad_verification_code` for a deliberately invalid code in both JSON and form requests. Both also returned the expected 404 for a nonexistent token on GitHub’s separate credential check. The configured callback origins matched. The local API restarted with fresh dev settings and the isolated QA database. Production services were unchanged. These checks granted no access. The callback now reports a temporary outage for rejected app credentials or a mismatched redirect. It logs only the configuration error code.

The development smoke test used the actual app and disposable local storage. Expired setup failed. A different session could not consume either state. A failed exchange added no repositories and a replay failed. The database test reconciled 501 repository selections, including a rename, a repeated ID and removal from another installation. The stored grant kept its ID. Signed removal, suspension and uninstall events revoked access. An unsuspend event alone did not restore it. Replaying an old removal after reconnect preserved the new selection. The successful browser exchange and private repository test remain open.

Signed local deliveries verified a default branch named `trunk`, rejected a changed body and ignored a deleted branch, a push to `main` and a duplicate. A late event for an older commit advanced the delivery time without changing the beginning of the burst. The worker test simulated a push-enabled kind, checked the current head and kept the pending update through cooldown, a manual inspection and a race at startup. Security remains unavailable to customers.

The full check passed 7,128 tests with 42 skips and all 137 MCP browser tests. The expanded GitHub smoke and TypeScript checks also passed. The local Topics page returned 200 and signed-out repository requests returned 401 both through Vite and directly through the API. The development webhook hostname still did not resolve.

## Instrumented baseline

The December 7 run finished in 4,195.198 seconds on public commit `08dcada027d66c23d52582a043cf6b07f9d92494`. It read the entire selection of 3,843 files and 14,941,148 bytes. Across 311 settled requests the finder and architecture pass cost $82.3281344. The provider rates in dollars per million tokens were $8 ordinary input, $0.20 cache reads, $10 cache writes and $40 output. There were no unresolved charges.

| Step | Effort | Ordinary | Read | Write | Output | Cost |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| health-inspection-performance-full, 310 turns, 9 compactions | high | 1,675 | 47,539,422 | 5,625,889 | 355,499 | $80.0001344 |
| health-inspection-performance, architecture | xhigh | 181,330 | 0 | 0 | 21,934 | $2.328 |

The 80 reported issues are observations on unlabelled code. The starting labelled evaluation found 10/10. The baseline excludes script, media, external context and human feedback. The old $180.98 run used different calls. Its difference from this baseline does not count as savings.

## Measuring calls

The instrumented baseline reads all 3,843 files on the same public commit from encrypted development storage, using an empty external context and no Binder notes. It uses the platform proxy and no user reservation, publication or email. The first receipt measured 4 ordinary inputs, 3,270 five-minute writes and 47 outputs, $0.034612. The first tool result took 1,431 serialized bytes. The isolated PostgreSQL migration and receipt replay smoke test passed, including a concurrent duplicate and a separately billed retry.

Record a pending row before dispatch. Sum the final version of each attempt once. Count a repeated provider receipt once. Missing usage stays unresolved. Count cache reads and writes separately from ordinary input at the rates captured before dispatch. Do not add these measurements to the operational spend a second time. Compare the aggregate against the inspection charge excluding external context, speech and film charges. To roll back the instrumentation, restore the prior worker and leave its additive table in place. The findings evaluation makes real paid development calls. Use the same locked inputs and revert a reader cut if the labelled detection bar fails.

## Cache measurement and checkout

The paired fixture run used 18 provider receipts and matched all three charges to within $0.000001. It found 10/10 with zero flags and zero unlabelled issues, and matched fix size 9/10. The longest start gap was 33.453 seconds. The existing five-minute policy already fits. Cost was $1.2361638, up $0.0575352 between runs with unchanged settings. Attribute $0 savings to policy. See cache-findings.json.

All 12 configured dev prices round-tripped by tier, payer and interval with no metadata. The first prd check found two mapped prices. The restricted test key returned more_permissions_required on price lookups. No subscription changed.

## Subject session trial

The first split found 10/10 and matched 10/10 fix sizes but flagged one clean job. Its 74 receipts included 71 finder turns and zero compactions. The fixtures cost $3.373526, an increase of $2.1373622. Disabled that version and restored the prior prompt and default reader for a control run. The failed report stays in subjects-findings.json.

The restored control found 10/10 with no flags or unlabelled findings and matched all fix sizes. It cost $1.1847866. The clean job held a semaphore around its expensive operation. The next subject trial asks the reader to trace those bounds before reporting concurrency problems.

Guidance currently adds $5 to the default estimate and shared accuracy allowance. The full finder ceiling remains $500. Total maximum reservation is $530 including $15 for recording. These are working allowances pending the full and incremental measurements.

## Retested subjects and configuration

The revised subject trial found 10/10 defects, zero flags or unlabelled issues, and matched 10/10 fix sizes with zero compactions. The fixtures cost $2.7536892, up $1.5689026 from the restored control. Separate subject sessions add overhead on tiny inputs. They still need a large-repository comparison.

All 12 price IDs round-tripped separately in dev and prd. Both GitHub Apps authenticated with GET /app. Their IDs, slugs, Contents and Metadata reads, Push subscriptions, PKCE and callback origins matched. No installation, subscription, or production data changed. Cloudflare validated the tunnel ingress. The development DNS and signed delivery remain for Evan.

## Map trial

The first map run found 10/10 but flagged the same clean job. It matched 9/10 fix sizes. Disabled the map in the finder and removed the associated prompt change while retaining the deterministic index for tree comparison. The next control repeats the prior passing subject policy. The labelled set and detection threshold remain unchanged.

The restored subject control met the bar at 9/10, zero flags, zero unlabelled findings and 8/9 matching fix sizes. It missed the stock report. The next trial requires checking the implementation and caller for a counterexample before turning an index lead into a report.

## Repository map and Journal

The revised map trial found 10/10 with no flags or unlabelled issues and 9/10 matching fix sizes. The cost fell from $2.6324084 for the subject control to $2.2811786, a difference of $0.3512298 or 13.3%. This measures the three fixtures only. The first map trial failed and remains in map-findings.json.

On an isolated PostgreSQL database the migrations and receipt replay passed. The Journal test proved signed-out denial on a private Topic, owner access to that Topic on a public repository, rejection across a concurrent vote and later commit, and owner denial on a private repository without a grant. The test made no GitHub or Stripe calls. The Binder's data remains separate.

## Narrow tool trial

The first narrow-tool run found 10/10 at $2.5616386, up $0.28046 from the map trial. It flagged a clean job and matched 7/10 fix sizes. Restored the prior finder and prompt. The restored map control met the bar at $2.2808942. The 200-line revision cost $2.605158 and found 10/10 with one clean flag and 8/10 fix sizes. Reverted it. The model correctly recognized a concurrency limit but inferred memory pressure from collecting results in an offline job. That did not meet the labelled standard. The next trial asks the reader to separate necessary batch work from a demonstrated scaling defect. The labels stay fixed.

## Bounded reads and static checks

The bounded-read trial used 200 lines per page. It found 10/10 issues with no clean or unlabelled flags, 9/10 matching fix sizes and zero compactions. It cost $2.6800028, $0.3991086 above the restored map control. The static checks then found 9/10, missing the inventory stock report, with no false positives or unlabelled issues and 7/9 matching fix sizes. The 43 receipts cost $2.5027926, $0.1772102 less. Neither result establishes savings at repository scale. See tools-bounds-findings.json and leads-findings.json.

The baseline receipt and token tests check unknown counters, a separate cache hit, short and mixed lifetimes, billed failures and missing receipts. Reconciliation keeps unresolved costs distinct from zero. The admin drill-down lists attempts, duration, cost, role, effort, payer and tool sizes. The first full gate passed 7,069 tests plus 137 browser tests before provider work.

At the start of the trial the development proxy listed the full and architecture aliases and lacked the incremental alias. The December 7 reload added it. A separate loopback proxy using the same pinned LiteLLM 1.106.4 image and actual development inspection key lists all three aliases with no shared database. The live proxy lists file-based OpenAI batch routes. The reader requires an Anthropic Messages route with matching credentials, retention, receipt lookup and cancellation. No batch discount is assumed.

The isolated migration through 0213 passed the receipt and Journal smoke tests. Rejected claims disappear from scripts and the correction is available only on the next permitted read. Changed file digests and a different owner exclude the evidence. Provider credentials, selection and model history use the encryption registry. No live customer keys or private repositories have been used.

## Module index and incremental trial

A large-repository trial stopped after 11 restarts of the first subject. It kept requesting the first map pages. Of 129 attempts, 128 settled at $19.7785182 and one remained unresolved. The receipts counted 278 ordinary input tokens, 12,442,521 cache reads, 1,518,143 cache writes and 52,659 output tokens. This interrupted run is separate from the successful baseline.

The revised reader lists modules and remembers file and index lookups across restarts. The module-index evaluation met the bar with 9/10 issues, no clean or unlabelled flags and 8/9 matching fix sizes. It missed the inventory stock report. The three fixtures cost $2.40702, down $0.0957726 from the static-lead run. See module-index-findings.json.

The first paired run stopped on an incomplete guidance response. It did not retain all receipts. The next trial wrote each receipt immediately and capped the requested length of the guidance. The paired snapshot changed 764 of 21,256 bytes. The incremental read followed the pricing ledger, pricing implementation, routes and database helper. It found both planted issues, kept earlier issues, confirmed the sales export fix and used no compactions. It failed the cost target at 60.46% of a matched full read. The maximum is 50%.

| Fixture read | Seconds | Attempts | Ordinary | Cache read | Cache write | Output | Dollars |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original tree | 411.807 | 29 | 17,622 | 216,761 | 83,573 | 43,142 | 2.7457382 |
| Full read of changed tree | 287.765 | 20 | 8,078 | 185,166 | 80,723 | 32,775 | 2.2198872 |
| Incremental read of changed tree | 237.570 | 27 | 20,374 | 69,244 | 26,553 | 22,495 | 1.3421708 |

The incremental run spent $0.7189628 on finding work, $0.226032 on architecture, $0.24724 on rechecks and $0.149936 on guidance. The next test combines the five subjects in one session for incremental selections up to 32 KiB. The model, xhigh effort and required rechecks stay the same. Full reads still use five separate sessions.

## Payer isolation

The isolated migration through 0214 passed. The test submitted two concurrent holds against a $10 model limit. Only one $8 hold succeeded. A second $5 dispatch under that hold was refused while the first was pending. Replaying the receipt kept the platform charge at zero and recorded the provider cost once. Changing the credential version prevented further use of the original grant. These are isolated database tests. No customer provider was called.

## Historical media costs and launch risk

The development record for the published episode at 08dcada shows $3.388647 for the episode and $0.131689 for the film. That is $3.520336 combined. The episode includes its script, so treating it all as platform media overstates the own-key media cost. The historical inspection itself cost $180.983195. The instrumented $82.3281344 control above excludes media, script, new guidance and rechecks.

The following sensitivity assumes each scheduled start needs a full read at the instrumented control cost. It tests exposure to full-read fallbacks before the optimized run finishes. It cannot establish final pricing. Assume $35 per account for inherited use, a 3% processing allowance and $0.30 per invoice. These are planning assumptions. Variable storage, sandbox, support and key handling still need separate inputs. The margins below are optimistic for those expenses. Dollar costs exclude processing, which is included in the margins.

Use December 2026 with four Mondays in UTC for weekly schedules. Launch adds one first read per repository. Stress adds a manual read and a billed retry. An unchanged skip costs no model or media work. The three values in each of the last two columns use 60%, **70%** and 80% targets, respectively. The prices are the minimum monthly amounts under annual billing at ten months per year.

| Plan | Monthly / yearly | Repos | Launch | Steady | Stress | Steady margin monthly / yearly | Affordable repos | Monthly floor |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| Enterprise standard | $299 / $2990 | 1 | 206.70 | 120.85 | 292.55 | 56% / 48% | 0/0/0 | 393/538/854 |
| Enterprise own key | $149 / $1490 | 1 | 42.04 | 38.52 | 45.56 | 71% / 66% | 3/0/0 | 126/172/273 |
| Growth standard | $799 / $7990 | 3 | 1322.73 | 1065.18 | 1580.27 | -36% / -63% | 0/0/0 | 3455/4735/7520 |
| Growth own key | $399 / $3990 | 3 | 87.81 | 77.24 | 98.37 | 78% / 74% | 6/3/1 | 251/344/546 |
| Scale standard | $1999 / $19990 | 10 | 4327.42 | 3468.94 | 5185.91 | -77% / -111% | 1/1/0 | 11251/15418/24487 |
| Scale own key | $999 / $9990 | 10 | 211.02 | 175.81 | 246.22 | 79% / 76% | 19/13/7 | 571/782/1242 |

Keep the approved launch prices while measuring. The annual standard tiers cannot fund frequent full reads at 70% margin under these assumptions. An hourly push ceiling allows 744 starts per repository in a 31-day month. At the historical media rate alone that would cost $2,619.13 per repository before model spend. Push applies to a future inspection kind. Performance stays on the monthly or weekly schedule. No Stripe prices changed.

## Checkpoint and recovery verification

The second paired test combined the five subjects for a small incremental selection. The original tree cost $2.907022 over 30 calls. The control on the changed tree cost $2.239004 over 23 calls. The incremental pass cost $1.2842452 over 17 calls, or 57.36% of its matched control. It found both new issues, kept each unaffected issue, confirmed the repair to salesExport and recorded no compactions. It missed the 50% cost target. Of that incremental bill, $0.2866132 went to the finder, $0.269504 to architecture, $0.324896 to rechecks and $0.403232 to guidance.

The next revision verifies an existing issue locally only if its module and dependency graph are unchanged, its saved guidance exists and its evidence digest still matches. A reported fix, missing digest or changed dependency gets a fresh judgment. The tests cover removed callers, a changed root manifest, changed evidence, a reported fix and an unchanged open issue.

Two key rotations on an isolated database recovered six encrypted values, including a map, private repository path, credential and model selection. Repeating the rotation left the data unchanged. The test read the final records without the old keys. The 0215 smoke suite passed duplicate receipts, competing customer holds, payer changes, provider pauses, private Journal isolation and public listing checks.

A local container on the pinned LiteLLM image refused expired, tampered and replayed grants without printing the test credentials. The signed worker path preserves ambiguous charges, blocks platform fallback and requires verification on the same provider and model before restarting. The owner email uses predefined reasons. The first email test caught a repository name in the footer. The repaired subject, message and footer passed the redaction checks. No customer provider call or email was sent by these tests.

## Configuration and release checks

Admin inventory discovery found 14 Anthropic and 100 OpenAI entries with the development credentials. Listing a model does not attest to its accuracy. Neither a display recommendation nor an untested customer route enables an inspection. The production deployment needs a private inspection-adapter service on port 4010 reachable from the API and worker. Keep the adapter off the public network and use the same LiteLLM master secret as the caller. The development proxy must reload the incremental alias before local end-to-end work.

The first two full checks passed, most recently 7,082 unit tests, 42 skips and 137 MCP browser tests. After adding the comparison commit and owner cadence, eight tests failed against older database projections and preview expectations. The revised fixtures include separate payer fields, a Growth account, a previous commit and a failed incremental read. All 16 affected page and creation tests passed on rerun.

## Paired read result

The third trial passed. The incremental pass cost 33.58% of a matched full read, saving 66.42%. Both found the new ledgerHistory and priceList defects, including the unchanged caller. Both confirmed the salesExport fix and retained every unaffected issue. All three runs finished with zero compactions. The unchanged recheck shortcut needs matching evidence and dependencies outside the affected modules. A manually reported fix still needs verification. See paired-findings.json for the fixture results.

| Tree and mode | Seconds | Requests | Input | Cache reads | Cache writes | Output | Cost |
|---|---:|---:|---:|---:|---:|---:|---:|
| Original full | 404.375 | 28 | 17,688 | 185,233 | 79,759 | 43,950 | $2.7341406 |
| Changed full | 300.291 | 22 | 8,091 | 219,823 | 88,115 | 33,759 | $2.3402026 |
| Changed incremental | 145.757 | 11 | 10,965 | 20,212 | 11,208 | 14,552 | $0.7859224 |

## Seven-day coverage

The week from a98c10bb on November 30 to a020edc3 on December 7 changed 6,271,673 of 16,581,299 selected bytes (37.82%) even before adding neighbors. The 30% rule calls for a full read. The December 3 control to December 7 spans only four days and five hours and changes 4,847,591 bytes (29.24%) before neighbors. December 10 is the earliest end of a full week from that control. Neither range establishes a live weekly incremental price. Keep the fixture result out of customer forecasts.

## Device and database checks

The Plans page fit 320, 390 and 1280 CSS pixels in Chrome. At 320 the table scrolled internally and kept its first column pinned. Space changed billing intervals. The iPhone 17 simulator and Pixel 10a emulator displayed the shared pricing and own-key amounts. A failed account lookup now leaves the mobile catalog readable with Retry. Local captures use the hc- prefix in the test directory (plans-320, plans-390, plans-1280, table-320, iphone-cards and pixel-cards).

The shared development database lacks the new billing, inspection and private metadata columns. Both devices showed a feed error. Leave that database untouched until its migration history is reconciled. Private connection, Journal voting and recovery still need signed-in device checks. A fresh isolated database migrated through 0217 and passed the receipt, Journal and inspection visibility smoke tests.

## What the local checks covered

A fresh PostgreSQL database migrated through 0217. The tests used disposable storage. The GitHub test authenticated the real development app with GET /app. It signed local deliveries with the configured development secret. It did not install the app or send a webhook to the public internet.

- **Starts and reads.** Stale price and commit confirmations fail before the hold. The tests cover the exact 30% cutoff, renames, cycles, two dependency edges, the 90-day cutoff and a forced full read. Successful publication alone advances a baseline. An interrupted or partial read and the replay of an older success left it intact. Deleted paths disappeared on the next success.
- **Guidance and Journal.** The paired run exercised xhigh confirmation and repair guidance. Stored evidence lets an unchanged issue keep its guidance. Opening and exporting prompts use the stored fields. The isolated Journal test exercised feedback races, rejection, changed citations, different owners, hidden private evidence and interrupted publication. Binder input stayed Topic-specific.
- **Privacy.** Sixteen encrypted read checks passed. Two consecutive key rotations retained 20 values without the old keys, including guidance, Journal evidence and feedback, module paths, GitHub metadata, credentials and episode text. Repeating rotation made no changes. The deletion check passed. The initial denial test found leaks in page metadata and an image redirect. After the fix, nine authorized reads were private. All 13 paths, including media and preview requests, returned 404 to a visitor, a nonmember and the former reader after revocation, including after warming the cache.
- **Discovery.** A private inspection with a matching title stayed out of search for owners, visitors and admins. The episode search control matched the title and the protected query excluded it. Neither owner dashboard selected the private Topic. The Specials fixture now exercises private and revoked grants even on a Topic marked public.
- **Web checkout and GitHub.** The signed intent survived signup, rejected a forged return or a different account, and waited for entitlement before opening the picker. The setup route consumed its state once, generated a different OAuth state and refused callback replay. The webhook rejected tampering, ignored deleted and non-default branches and deduplicated signed pushes. Performance continues to use the plan calendar.
- **Recovery.** An isolated active customer subscription could not switch a running inspection to a different payer. After a provider pause, an unresolved dispatch blocked competing spend and its eventual receipt settled only once. To roll back, use the existing Admin recording or film pause to stop new inspection starts. It also affects other recordings or films. Drain or pause active work. Keep the private read guards, encryption registry, billing projection, receipt ledger and checkpoints deployed. Do not revert to a public-only reader for private records.

## Remaining verification

The live development proxy has no compatible Messages batch route. The current reader uses synchronous calls under the same payer and effort. No batch was submitted, no batch discount was counted, and durable partial-batch settlement and rollback have not been implemented. The OpenAI file batch route cannot substitute for that Messages request. The recovery test exercised an outstanding synchronous request only.

The shared dev database still needs its migration history reconciled. The isolated branch allowed a complete worker, podcast and film smoke run without modifying the parent. In addition to the owner inputs above, the Stripe sandbox key could not read Prices. The price mapping and signed return tests do not certify a real checkout, a portal change or webhook replay. Existing customer subscriptions and Stripe products are unchanged.

No customer execution identity is approved without a successful provider evaluation. Keep customer checkout out of the release until that evidence exists. Test all four providers including failure, recovery and data handling. The private GitHub installation, removal during active work, reconnect, actual signed delivery, full media playback and in-flight workflow replay need a staging run. Do not treat the isolated tests as production authorization.

## Final matched full read

On the same 3,843 files at 08dcada, the reader plus architecture cost $70.85, down $11.48 (13.94%) from $82.33. The new xhigh accuracy and fix guidance added $6.85. Including it, the model work cost **$77.70**, saving **$4.63 (5.62%)**. It took 4996.700 seconds versus 4195.198 seconds, 13.36 minutes longer. The measured change reduced cost and eliminated all nine compactions. The guidance step added time.

| Role | Effort | Calls | Ordinary | Cache read | Cache write | Output | Dollars |
|---|---|---:|---:|---:|---:|---:|---:|
| finder | high | 766 | 1,588 | 62,555,711 | 4,217,964 | 354,940 | 68.9010862 |
| architecture | xhigh | 1 | 179,810 | 0 | 0 | 12,763 | 1.9490000 |
| guidance | xhigh | 48 | 293,725 | 0 | 0 | 112,451 | 6.8478400 |
| Total | | 815 | 475,123 | 62,555,711 | 4,217,964 | 480,154 | 77.6979262 |

The run finished with all 815 requests settled. Both runs used the same rates, high finder effort and xhigh architecture effort. The five subjects proposed 48 issues and accuracy review retained 47. The original reader reported 80 candidates. There are no labels on the live repository, so the drop needs review. On the separately labelled fixtures the final reader met the 9/10 threshold, down from 10/10, with zero clean or unlabelled flags. The matched run omitted external context, Binder feedback, prior-issue rechecks, episode writing, speech and film. It made no customer charge. Cost estimates come from metered tokens and captured rates, before invoice reconciliation.

## Launch economics using the new measurement

Keep the approved Stripe prices for now. A week over the cutoff forces a full read. The following stress case uses the measured $77.70 model bill and the prior $3.52 episode and film cost each time. It uses the same four-Monday calendar and fee assumptions as above. Launch adds one read and stress adds two per repo to the steady monthly schedule. These are costs if every start is funded. Actual available funds can prevent starts. The last two columns list 60%, 70% and 80% targets in order, using annual billing. The monthly floor times ten is the corresponding yearly price.

| Plan | Monthly / yearly | Repos | Launch | Steady | Stress | Steady margin monthly / yearly | Affordable repos | Monthly floor |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| Enterprise standard | $299 / $2990 | 1 | 197.44 | 116.22 | 278.65 | 58% / 50% | 0/0/0 | 378/517/821 |
| Enterprise own key | $149 / $1490 | 1 | 42.04 | 38.52 | 45.56 | 71% / 66% | 3/0/0 | 126/172/273 |
| Growth standard | $799 / $7990 | 3 | 1253.27 | 1009.62 | 1496.93 | -29% / -55% | 0/0/0 | 3275/4488/7127 |
| Growth own key | $399 / $3990 | 3 | 87.81 | 77.24 | 98.37 | 78% / 74% | 6/3/1 | 251/344/546 |
| Scale standard | $1999 / $19990 | 10 | 4095.91 | 3283.73 | 4908.10 | -67% / -100% | 1/1/0 | 10651/14595/23180 |
| Scale own key | $999 / $9990 | 10 | 211.02 | 175.81 | 246.22 | 79% / 76% | 19/13/7 | 571/782/1242 |

At 70%, annual billing leaves the amounts below each month after processing and $35 of inherited usage. The current $250 platform limit is an operational cutoff. A negative budget remainder means the scheduled work will not all fit. The own-key column estimates the customer's additional model bill at the matched rates. Actual customer rates and integration overhead are unknown.

| Plan | Room for inspections | Platform inspections | Margin headroom | Budget left | Customer model bill |
| --- | ---: | ---: | ---: | ---: | ---: |
| Enterprise standard | $32.25 | $81.22 | -$48.97 | $133.78 | $0.00 |
| Enterprise own key | -$1.50 | $3.52 | -$5.02 | $211.48 | $77.70 |
| Growth standard | $144.75 | $974.62 | -$829.87 | -$759.62 | $0.00 |
| Growth own key | $54.75 | $42.24 | $12.51 | $172.76 | $932.38 |
| Scale standard | $414.75 | $3248.73 | -$2833.98 | -$3033.73 | $0.00 |
| Scale own key | $189.75 | $140.81 | $48.94 | $74.19 | $3107.92 |

Enterprise standard stays at $299. Before offering the full schedule at these prices, measure several qualifying incremental weeks and actual media, support, storage and sandbox overhead. The full-read scenario misses the 70% target on all three standard plans. If it proves typical, use the middle floor above for Growth and Scale or revisit included capacity. The base own-key annual plan also falls short under the assumed inherited spend. Preserve the $500 full-pass ceiling. Treat the sample incremental discount as a fixture result. No Stripe prices were replaced or archived.

## Final local preflight

`bun run check` passed on the uncommitted worktree based on a020edc3. The unit suite passed 7,090 tests with 42 skips. All 137 MCP browser tests passed. The public discovery guard initially broke the SQLite dashboard fixtures because they lacked the repository and grant tables. The revised fixture includes private and revoked data, and all nine dashboard tests pass. The episode overlay test now supplies the page's visibility and inspection kind. The docs build passed for 29 pages. Strict validation of this change and `git diff --check` passed.

The inventory fixture found the per-item query in `build_stock_report` and missed the separate unbounded query in that function. The bar passed with 9/10, and all 41 evaluation receipts matched. Review that miss alongside the change from 80 raw reports to 48 before judging coverage on the live repository.

The local web server on port 5173 and API on port 3000 responded after QA. The temporary loopback proxy and read-only Android emulator were stopped. No production code, subscription, Stripe price or database was changed by this verification. Evan runs ship.

## Local QA after syncing main

Fast-forwarded to 033ba0ae, including the additional Topics spacing change. All 295 pre-merge edit paths remain present. The frozen install passed. The dev process had been running with only two base Enterprise price options. Reinjecting Doppler dev restored all 12 Enterprise options. Rendering the free-account cards with those live offers showed Upgrade and Use my own model key on each tier at both intervals. No checkout session was created.

The existing dev database has all 1,152 baseline columns and all 195 baseline enum entries, plus older development-only objects. Its last recorded migration predates four already represented in the schema. Do not run the whole pending set against it without reconciling that history. A fresh isolated database accepted the 14 new migrations over a clean a020edc3 baseline. A separate temporary Neon branch of dev, `hc-shamir-57929b-dec07`, accepted just those 14 through the Drizzle migrator. The branch contains 104 Topics including 26 public ones. The parent dev database and production were untouched.

Port 5173 serves that copy with the API on port 3000. The branch expires December 10 at 6:43 p.m. Pacific. Restarting the usual dev command uses the shared parent again. Keep QA changes on the temporary branch disposable. The homepage returned 12 Topics, 12 films, 12 podcast episodes and three posts. Chrome loaded 36 images. The Plans check passed at 320, 390 and 1280 pixels for both intervals, including the new taglines, first checked item, frequency labels and support link. On Chatwar Performance, Journal, Binder and Report opened at 390 and 1280 pixels. The old inspection had 12 Binder notes and zero repository Takeaways. Signed-in owner controls and private installation still need review.

The merged preflight at 033ba0ae passed 7,115 unit tests and 137 MCP browser tests, with 42 skips. Main advanced during verification. The additional c5d46195 Topics heading-count commit fast-forwarded without overlaps and all 17 focused Topics route and skeleton tests passed. No changes were staged, committed or pushed.

For manual review, open [Plans](http://localhost:5173/plans#enterprise) and switch the billing interval. A free web account sees Upgrade. Open [Chatwar Performance](http://localhost:5173/topics/21f3c564-487c-4748-bd7c-53a7f73e58c4/chatwar-performance) to check Report, the Inspect action and the Binder beside Audit log. On an inspection you own, choose **Inspect** to compare **Incremental inspection** and **Full inspection**. Both estimates use the same commit. Cancel to leave without starting an inspection. If the commit hasn’t changed, the owner can still confirm a full inspection. [Account](http://localhost:5173/account) shows Active repositories for multiple repos and model settings for own-key subscriptions. [Admin](http://localhost:5173/admin) has the inspection cost details and provider inventory. Avoid using live provider credentials until their separate tests are arranged.

## Local verification on c5d46195

The full check passed 7,118 unit tests with 42 skips and all 137 MCP browser tests. The final plan placement and expandable Admin tables also passed focused browser and TypeScript checks. The frozen client contracts passed.

The development worker inspected the public Orders fixture with the platform key. The full read found all three planted issues in 24 tracked requests. It saved the baseline, evidence digests and fix guidance. The published MP3 and MP4 both had chapter markers. The individual fix prompt returned both formats without adding a request. The smoke test removed its temporary user. Some new development prompts were missing in Langfuse, so the worker used the bundled templates. This run does not verify live prompt labels.

Replaying the full 157-event history and a 106-event in-progress prefix passed without dispatching another activity. The local Temporal server had no earlier inspection histories to replay. The workflow file itself is unchanged from main. Keep replay of a pre-upgrade inspection history on the staging checklist. The public listing test and all 16 encryption checks passed on freshly migrated disposable databases.

A regression test reproduced the spending-limit error on unchanged issues. The reader now checks the evidence digest before it checks the remaining allowance. It reuses approved guidance for free. Changed code still needs room for the new call.

On [Plans](http://localhost:5173/plans#enterprise), a free account sees the own-key price 8 pixels below its button. Without that action the alternate price stays near the standard one. The web check used the real development offers and rendered all six prices at widths from 320 to 1280 pixels in both themes. It did not open checkout. The final native text color still needs a device check. TypeScript, component conventions and 21 focused tests passed after the price moved.

On [Admin](http://localhost:5173/admin), Inspection Models opens independently of Inspection Recommendations. A weekly count expands into a sortable subtable of individual inspections, including failed and stopped starts. Hover over an inspection or expand its row to open the GitHub repository, workspaces at the inspected commit and the commit itself. The popup shows the saved first line of the commit message. GitHub checks access when you follow a link. Expanding the row also loads that inspection’s model calls. The API includes a Topic name only when the Topic is publicly listed and the repository passes the discovery checks. Other rows use short inspection IDs.

On December 7, a private inspection with zero findings published the architecture episode and finished its film. The first audio attempt timed out. The retry took 40 seconds. All 31 development receipts matched the proxy by request ID hash and alias. Each saved its historical model ID alongside the unchanged alias and cost. No other inspection or production record changed. A browser check at 320, 390 and 1280 pixels covered historical IDs, configured fallbacks and unknown models.

The November 30 development query returned seven distinct inspections. The individual costs were $10.99, $6.43, $0.00, $2.79, $180.98, $1.24 and $104.12. They total $306.55. Those inspections predate the call ledger. The browser check used isolated responses to test empty history, switching inspections and paging model calls at 320, 390 and 1280 pixels.

## Binder and inspection review

Chrome at 320, 390 and 1280 pixels showed one Binder, the inspection note count, the repository launch icon and both checklists. The Codebase checklist showed “Nothing yet.” to the right of Filter on the same row. With an empty response and the running status, the Inspection checklist showed “Still inspecting...” with the shimmer animation. The Audit log separated that status from the read mode with a dot. Filter opened with all four subjects checked. Unchecking Product and Security sent only Performance and Tech Stack. Keyboard navigation and focus return passed. The isolated database test covered single and multiple subjects, private access and competing votes. Signed-in native verification remains open.

The owner tested a private repository locally. The QA branch returned its repository-based title and locked private visibility. The private repository names used in generated titles come from encrypted metadata for an active grant. A user can still enter a custom title. This check did not remove access or reconnect GitHub.

The inspection at 0cdff57 saved 12 inspection notes. None of its 54 mapped files had a recognized query or route. The Codebase checklist currently derives Performance facts from queries inside exported symbols and Product facts from routes. It misses frontend state and layout patterns. Never copy inspection feedback into the repository pool to fill this gap.

The Inspect dialog shows one estimate for each available option. The server still checks the reservation when an inspection starts. The development check used a controlled $5 quote and started no paid work.

## Ship review follow-up

The API, web and prelaunch mobile contract now use `inspectionRepository`. Web billing names stay independent of the provider except at integration boundaries, including configured price names, persisted values and the SDK.

Private inspection media checks access for each seek. The tests exercise a request after revocation. The webhook records revocations immediately and a bounded worker checks the grant generation before cleanup. The provider ledger counts reservations across the owner’s inspections. The isolated migration and receipt smoke test passed, including duplicate delivery and a late timeout after settlement.

The inspection records unfinished subjects when a budget ends between passes. If a missing symbol appears elsewhere, its issue stays unresolved until the evidence supports a decision. The service shares simultaneous estimates only for the same caller, topic and read options.

The final local preflight passed 7,139 tests with 42 skipped and all 137 MCP browser tests. Fresh disposable databases passed migrations, model receipt settlement, concurrent Binder feedback, private claim isolation, public discovery and locally signed GitHub setup and webhook delivery. The public listing wrapper loaded a different database configuration and failed. Running its entry point directly with isolated settings passed. The local webhook test used the development GitHub App configuration. It did not exercise the public tunnel.
