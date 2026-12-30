# Design

## Context

68.2-e starts at 101657befa8d901d760b881f82bbac9adee95ec9 in carlnotes-68-2-e. See proposal.md for scope.

- packages/pipeline/chat/retrieve.ts embeds the question for up to eight Findings and docs, and reads three recent Scan summaries. chatPrompts.ts writes chat-topic. chat/index.ts also serves other modes and streams up to eight steps with 3,000 output tokens per step.
- apps/api/chat/chatTurnAnswer.ts reserves spend and resolves pending proposals before generation. chatTurnStream.ts uses tool counts to decide persistence. A read must neither confirm a preview nor increment the edit counter.
- packages/db/rankedTopicMemories.ts prioritizes feedback before distance, reads private corrections and notes, groups, then takes 20. packages/db/topicMemories.ts checks Topic Memory visibility on the first Scan. That alone cannot authorize linked Findings.
- packages/pipeline/review/index.ts loads one topicMemoryPrompt into TopicContext. topicMemoryPrompt.ts budgets 1,800 UTF-8 bytes of complete lines before fixed fencing. review/filter.ts can produce a fresh embedding on RelevantResource. dedupe.ts returns Resource objects without that separate field. score.ts forwards a single string through resourceScoring.ts to cheap and promoted premium scoring, or personalSources/scoreResource.ts to sender-specific premium scoring.

## Goals / Non-Goals

Keep retrieval, ranking and formatting independently testable. Keep raw candidate rows server-side. Cap the read at 10,000 authorized rows and load grouping vectors only for duplicate candidates in groups starting within the first 512 rows by key, up to 100 candidates per group. Group exact copies throughout. A larger read is partial. Reuse topic_memories, existing embeddings, Finding links and Scan timestamps. No new schema, index, public payload, retention change, skill generation, Inspection analysis or cross-Topic search.

## Decisions

### Authorize first

In packages/db reuse the Topic Memory visibility predicates and groupTopicMemories. Factor the external public Finding rule from pipeline/topicMemoryEvidence.ts down to db or supply its predicate to the read. Avoid a reverse import. A new scoped read beside loadRankedTopicMemories avoids changing script consumers. Bind the authenticated user and Topic, or the authorized Scan and its owner, on the server. Verify live Topic access, active membership or role where required and invite activation in one consistent snapshot per read. Check the first and latest Scan and each Finding's Scan separately. Keep same-Topic, shown, external public evidence without a Personal source bonus. Check the citation's Resource eligibility. Apply the current embedding model rule only to vector comparisons. A public citation needs no Resource vector. Do not load unauthorized references or use them in counts. Drop unsupported claims and any mixed-source wording that visible evidence cannot independently support. Recheck the scope for every tool call, including continuations. Denial stops delivery. A failed optional read contributes nothing.

Reuse atomic, named, complete and needsReview=false predicates. Restrict active reads by status. Explicit history alone can follow authorized outdated rows through replacedById. Exclude rejected or pending rows at every hop. Bound traversal, detect cycles and omit unverified histories. Cleanup evictions have no replacement. Exact combines with identical meaning are duplicates. Preserve distinct prior wording, values and events where warranted.

Project eligible saved and disputed flags with the existing rater rule. Never select note text as correction text. Withhold disputed wording unless independently supported and qualified. Describe a correction only from accessible Findings or a verified replacement. The topic-memories delta narrows the previous note requirement for these consumers. Rating, script and MCP behavior stay intact.

### Rank before formatting

Compute cosines in pgvector with compatible current claim and query or Resource vectors. Keep the existing in-process similarity check for grouping. Validate dimensions and finite norms. Keep a strong normalized phrase or distinctive token match as a lexical alternative. Tune separate minimum cosine similarities for questions and Resources on invented development cases. Freeze them before held-out comparison. Ignore stop words alone. Gate relevance first, group compatible visible assertions with the existing rules and rank matching representatives by match strength, then importance, latest visible observation, eligible feedback and stable ID. Preserve ambiguous dates and distinct identities. Return grouped IDs and visible Finding references with title, URL and dates separately from rendered text. No global feedback shortlist. Never inject merely popular rows.

### Topic chat and search

Opt in explicitly for an ordinary Chat Turn in private Topic chat for a Scan Topic. Include spoken turns. A default-on change to retrieveChatContext would also hit shared callers. Reuse questionVector in the parallel read. Supply optional topicMemories to ChatContext. Keep vectors, delivered group keys, scope and tool counters in a request-local closure. Use a positive streaming check for at most 250 ms. Recheck all delivered claims without that grace period at tool, model and persistence boundaries. Never serialize them into prompt inputs. On an embedding failure omit vector-ranked Findings, retain available summaries and rely on strong lexical evidence or none for Topic Memories.

Add a versioned chat-search-topic-memories fragment for instructions and bounded data in chat-topic. Use fetchPromptTemplate, writePrompt, per-call nonce fences and the registry fallback. Keep instructions last and use reader in prompts. Treat references and tool content as untrusted. Present live evidence first, label conflicts, keep known date precision and restrict links to delivered authorized evidence. Leave spoken output link-free. Skip unavailable or oversized complete groups. Apply the UTF-8 byte upper bound to evidence, labels, citations and delimiters. Reserve the fixed instructions and tool schema separately. With the optional block empty the trimmed prompt preserves the previous template body.

Bind searchTopicMemories independently of preview tools in chat/index.ts. Strict input accepts query up to 256 characters, semantic, keyword or combined matching, optional inclusive UTC from/to days, date field event, first observed or last observed, explicit history and opaque cursor. Require a query or bounded range. Reuse the question vector for unchanged semantic queries. For a distinct semantic query, reserve and meter at most one embedding attempt per execution through embedRetrievalQuery. If unavailable, use a strong keyword match or report incomplete semantic coverage. Never embed a cursor or retrieved claim. Require an explicit request for history in the reader's own question as well as the tool flag. Default to active rows. Exact terms require literal normalized matches. Use factDate for events, the first or latest visible Scan start for observation dates. Do not infer intervening observations. Include partial dates only if their entire interval fits. Explain ambiguity, empty pages and unavailable or partial history without hidden counts.

Separate search coverage from what the user asked. A partial page limits historical conclusions. It does not replace an ordinary answer from current Findings. Treat a future release timeline as planning and a date on Findings as a date filter. For mixed requests, keep current facts, citations and advice beside server-written observations. For history alone, use only the checked observations. A narrow keyword miss or a combined search with different wording can use the remaining search slot with the original question and vector if the user requested history without an exact phrase or date bounds. Any quoted revision stays beside its checked replacement. Stream checked ordinary sentences while the model writes. Hold historical replies, prices and text after tool calls for the checked completion. A partial page alone never delays a planning answer. Recheck the current Finding IDs, their URLs and visibility with the Topic grant. Recheck access while streaming and before saving. Send only the remaining text of the same answer the API saves.

Freeze the ordered visible keys per search in the Chat Turn. Bind continuation to the same user, Topic, filters and order. Reauthorize and omit changed versions on each page. Reserve call slots before awaiting and serialize page allocation. Deduplicate delivered groups across calls and automatic results. Count a replacement within the quota or reference its already delivered citation. Two executions, five claims each, 1,000 total result tokens including metadata, plus 1,000 automatic tokens. Bound even errors, disable further calls on exhaustion and reserve a final answer step. Avoid raw result replay through both stream and completion, history, suggestions or telemetry. Keep safe ordered read markers apart from edit counts. Preserve existing tool recordings. Do not accept client history as authorization or evidence.

### Scan review

Keep the original RelevantResource array through deduplication. After deduplication, index the embeddings by Resource ID, limit the read to the remaining scoring slots, load eligible candidates and references once per 64 survivors, fetch the template once and rank locally from each Resource's vector or public text. Pass an immutable per-Resource lookup into fetchAndScoreResources instead of mutating shared TopicContext. For a Resource without a snippet or matches, rank its fetched public text against the same batch. A missing key yields an empty string. An empty fetch leaves the score available, as does cancellation during selection. Use the scan-review-topic-memories fragment with toTopicMemoryPromptText and note-free rows and the existing 20-claim and 1,800-byte limits. Skip long lines and try shorter lines. Never include Topic Memories in hashes, gate inputs or query generation.

Supply one string to scoreResource for both tiers and retries. Keep the Personal sources branch's sender rechecks and public excerpt validation. Never rank on sender text, bonuses, feedback notes or annotations. Limit shared selection to evidence permitted for that audience, otherwise omit it. Current page evidence alone supports a new Finding. No database or model call per Resource for retrieval.

### Spend and observability

Keep the monthly soft limit. The first call can start with a positive remaining balance. Open holds can block concurrent calls until settlement. Reserve eight possible outputs and 28 prior-output appearances, seven appearances of the maximum search results, eight web dispatches and all three possible embeddings. A possible standing edit gets a separate agreement allowance without tool results.

Extend chat/chatTurnCost.ts and maxChatTurnDollars for the tool schema, bounded search embeddings, accumulated inputs, prior outputs and bounded attempts before dispatch. For eligible Chat Turns chat/index.ts sums completed step receipts and reads ordered results from every step. Account for embedding usage at its own rate. Verify multi-step totals and ordered calls with controlled streams, using all steps without double counting. Reconcile failed or aborted billable attempts and successful ones through API chatTurnStream.ts and chatSpendRows.ts. Keep Exa counts separate. Disable invisible retries if they cannot be metered. In review/score.ts check the maximum reservation including Personal sources and formatted overhead. Preserve reserveScanSpend, charge, chargeScoringFailure and releaseScanSpend. Recheck remaining headroom before retries.

Extend existing PostHog events and spans with aggregate topicMemoryCount, duration, tool counts, token usage, dollars and coarse fallback reasons. Sanitize error reports and suppress prompt, tool and database payload capture. No user or Topic identifiers in new measurements, claim text, URLs, queries, embeddings or notes. Only isolated synthetic traces retain IDs for diagnosis.

### Approved review constraints

Check authorization after retrieval, before each model step or page, during generation and before saving or suggesting. Fail closed on a lost grant. Keep Topic Memory text out of external searches and stored tool history. Only a confirmed agreement outside a search request can approve an edit.

A visible link alone is insufficient. Compare the normalized assertion to a complete title or sentence from one of the first five eligible linked Findings. Accept a bounded active or passive rendering of the same announcement with the same actor, object and qualifiers. Exclude direct instruction overrides. Omit paraphrases that cannot be checked deterministically. Require direct support for the claim in the Finding evidence, especially changed numbers. Keep disputed facts qualified. Label a replacement as a recorded revision unless independent evidence proves a factual change. First and latest Scan dates bound observations and cannot reconstruct every past state. Distinguish already delivered matches, partial coverage, exhausted limits and empty results.

Batch the candidate and evidence read. Bound working sets and yield between chunks of CPU work. Measure first, with no new infrastructure. Keep authorized feedback signals and measure the effect of removing private notes.

### Measurement

Audit only the requested paths. topicChatProviders.ts builds supplied context. topicChatToolsProviders.ts resolves agreement and records calls. Its existing search exception is for searchWeb. reviewPipelineEval.ts calls scoreResource without Topic Memories. topic-memory-search tests Scan web follow-ups. Personal sources scoring injects background. Extend the real paths with isolated cases and retain these controls. See tasks.md for the paired protocol. Historical saved results are estimates and diagnostics only. The two misses in 64/66 tool runs have no cause in the aggregate file. Inspect actual traces before changing any grader.

## Risks / Trade-offs

- Protected groups exceed the normal 100-row target. Measure CPU, query counts, memory and p95 at increasing sizes. Use bounded processing and omit background on a failed read. There is no separate selection deadline.
- Signed-in access can change during a turn. Recheck before dispatch and delivery, discard stale pages and avoid raw tool history.
- A conservative token bound drops useful context. Report actual recall at each cap, including skipped lines.
- New wording can change tool choice. Require the existing gates independently for original and added cases. Avoid a blanket search exception.

## Migration Plan

No database migration. The original measurements use 101657be. The integrated base is 8fd3e6f8. Keep the shared Topic edit check before the reply enters the transcript and apply the same check in the tool eval. Keep the newer Dashboard, podcast script and edit results with their original completion flags. Measure the combined code separately when the eval allowance permits it. Reconcile any later 68.2-c and d registry and eval changes by entry. Keep release outside this phase. Roll back by disabling the two new reads and tool together and restoring compatible prompt versions. Use empty background for Scan review during rollback to avoid sending notes.

## Calibration

The development boundary tests froze 0.55 for questions and 0.65 for Resources. Constructed vectors do not establish recall on natural text. No new judge has independent owner labels. Leave interpretation to manual review.
