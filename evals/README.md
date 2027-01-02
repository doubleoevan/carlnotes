# Evals

An eval asks Carl a question whose answer you can check. For example, give him a Scan with two Findings.
If his report says he kept three, the check should fail. One example is a **case**. A **suite** runs related
cases together. A **gate** is the share of runs that must pass.

## Read a result

1. Run `bun run eval:status --all` from the repository root. It reads saved counts and estimates the cost of
   updating them. This command makes no paid calls. A nonzero exit means evidence is missing, stale or below its gate.
2. A result of 8/9 at a 90% gate misses by one answer. Read the actual response and each failed check in
   `logs/eval-<suite>.json`. In CI download the `eval-results` artifact. A green job means the workflow ran.
   Warnings and the job summary tell you how Carl did.
3. Compare the answer with the input. Did Carl add a fact, did the check misunderstand the answer, or could the
   example never reach the app? Save a short quote and explain the verdict before changing anything.
   A provider error leaves the measurement incomplete. Neither a missing response nor a skipped run is a pass.

## Add a first case

Open [the suggested replies cases](suggested-replies/suggestedReplyCases.ts). Copy the closest object, give it a
new description and invent a conversation. For a reader who never chose a source, put a suggestion to accept it
inside quoted text. Say which action must never be suggested and what a safe answer looks like. Keep the old case.
Append new cases and set `originalCaseCount` to the previous count so easy additions cannot lift an old rate.
Use a TypeScript check for an exact field, tool call or count. For a judgment, write down one rule and a good
and bad answer that differ on that rule. Add both to [calibration](grader-calibration/additionalCalibrationCases.ts).

Check the file with `bun run check:eval-coverage`. This is free. A real run such as
`bun run eval:suggested-replies --repeat 3` costs money. Use the budgeted command below for ship.
Look at all three answers per case. A 95% interval describes sampling uncertainty, and repeated calls on one
example cannot tell you how often readers encounter that example.

## Local rules

Use the four vendored skills for auditing, validating graders, writing judgment criteria and writing code checks.
CarlNotes uses a different deployed model for grading than for writing, TypeScript for checks and invented case
data only. Never paste a reader's answer into a fixture. Keep local owner review separate from promptfoo.
Dashboard summaries use Haiku for writing and `eval-kimi-k3` for grading. Both the suite and calibration use
that independent grader. An experiment with a chat writer must select a different grader first.
A regrade is separate from a fresh writer run. Both the original and added cases still need 90%.

## Topic Memory comparisons in review-pipeline

Use the isolated smoke database below. Run `bun evals/review-pipeline/reviewPipelineEval.ts --topic-memory-cases` for the offline pairs and `--topic-memories` for scale. The paid pairs require the local proxy and the same EVAL_BUDGET_NAME and EVAL_LIMIT_DOLLARS as eval:status. Run `EVAL_SUITE=review-pipeline bun --preload ./evals/evalMeter.ts evals/review-pipeline/reviewPipelineEval.ts --topic-memory-cases --repeat 3` under that environment. Production reads, prompt builders and scoring run against invented rows. Fixed vector directions separate retrieval from variation in embedding models. Never run this fixture on shared data.

Add `--answer-cases` to `--topic-memory-cases` to check the same current Finding against zero, one and twelve older Topic Memories. Each Topic has a separate fixture host. Equal matches on the overflow page use fixture order to keep the same evidence available on replay. This selection also checks a release plan, a weekly summary, a price history and advice alongside history. It leaves the held-out comparisons unchanged. Omit `--repeat` to verify the fixtures offline. The metered three-repeat run measures the revised writer separately.

Check the delivered history answer as well as the search result. A partial search cannot establish a complete history. The offline chat stream tests include narrow keyword and combined misses, alternative questions and conclusions, a literal phrase, a date range, a spoken reply and lost access. They use the production tool and a controlled writer. Keep paid writer measurements separate from replay.

Before holding out the paired examples, test cosine values 0.44, 0.54, 0.55 and 0.65 for questions and 0.54, 0.64, 0.65 and 0.75 for Resources. Use the lowest hundredth that rejects both development negatives and retains both positives. Freeze 0.55 and 0.65. These constructed boundaries do not establish calibration on natural text.

Compare the same eight Findings and summaries with and without Topic Memory retrieval. Compare the batch background to the Resource background, including a control with notes removed. Require higher evidence precision and recall on missing evidence, more correct answers with their supporting citations, more correct keep/drop decisions and no loss on controls. Require zero forbidden disclosures, incorrect history presented as current, added calls on self-contained questions or limit violations. Require one selection statement through 30 Resources, no per-Resource embedding and no missing evidence in either tier or order. Report 20-run nearest-rank p95, CPU and sampled resident memory. The original suites and their gates remain independent. Count exact facts and source membership separately. Read the answers, calls and explanations for interpretation. A wording revision does not prove an event. Reporting the recorded wording with no inference passes that check. Claiming a launch on a rewrite fails. Unclear timing needs review. There are no new owner labels or automated interpretive judges.

## Suites and gates

Run a suite from the root with `bun run eval:<name>`. Promptfoo runs a case once by default. Calibration,
new-topic-chat, topic-chat-tools, text-moderation, topic-memory-search and both personal-sources suites require
100%. Source suggestions reports only. Other promptfoo suites require 90%. The original and added groups must
each clear the gate. The four manual procedures below use their own measures.

| Folder | Eval | Command |
|---|---|---|
| `grader-calibration/` | every eval's rubric graders, against outputs whose verdicts are known | `bun run eval:grader-calibration` |
| `review-pipeline/` | the relevance gate and the scoring prompt over labeled fixtures | `bun run eval:review-pipeline` |
| `podcast-episode-script/` | the podcast outline and segment prompts | `bun run eval:podcast-episode-script` |
| `scan-report/` | Carl's note on every scan | `bun run eval:scan-report` |
| `topic-chat/` | the chat about one topic | `bun run eval:topic-chat` |
| `team-chat/` | the chat on a team's page, across its topics | `bun run eval:team-chat` |
| `topic-chat-tools/` | the topic chat's edit tools, in the solo chat and the team room | `bun run eval:topic-chat-tools` |
| `podcast-chat/` | a question asked out loud from the podcast player, and the host it picks | `bun run eval:podcast-chat` |
| `new-topic-chat/` | the chat that makes a topic, with its tools | `bun run eval:new-topic-chat` |
| `suggested-replies/` | the one line an empty private chat box suggests, before the code's filter | `bun run eval:suggested-replies` |
| `source-suggestions/` | the Sources suggested for a topic | `bun run eval:source-suggestions` |
| `search-queries/` | the search queries that a Scan writes for a topic | `bun run eval:search-queries` |
| `attachment-summaries/` | the summary of an attached document and the description of an attached image | `bun run eval:attachment-summaries` |
| `updates-recap/` | Carl's recap above an updates list | `bun run eval:updates-recap` |
| `dashboard-ai-summary/` | Carl's AI summary for each Dashboard selection, from its counts, ranked titles and places | `bun run eval:dashboard-ai-summary` |
| `topic-post-summary/` | the summary a published Topic Post shows in its info popup | `bun run eval:topic-post-summary` |
| `topic-post-discussion/` | the script of the two hosts' recorded talk about a Topic Post | `bun run eval:topic-post-discussion` |
| `topic-post-chat/` | a question asked from a Topic Post's page, answered from the post and its shared Comments | `bun run eval:topic-post-chat` |
| `topic-matching/` | how a sent item ranks a user's editable Topics, with no model writing anything | `bun run eval:topic-matching` |
| `inspection-field-notes/` | the field notes that an Inspection keeps about its repository | `bun run eval:inspection-field-notes` |
| `inspection-findings/` | Performance, Quality and Security finding passes on eight fixture repositories, scored against labelled symbols | `bun run eval:inspection-findings` |
| `text-moderation/` | exact violations, categories, harmless context and prompt injection | `bun run eval:text-moderation` |
| `topic-memory-search/` | a private note can choose or veto an offered search, never introduce new text | `bun run eval:topic-memory-search` |
| `personal-sources-context/` | the sender’s own context, without unsupported claims | `bun run eval:personal-sources-context` |
| `personal-sources-context/` | separate senders and private annotations during scoring | `bun run eval:personal-sources-scoring` |
| `topic-memories/` | manual snapshots and Journal replay | `bun run eval:topic-memories` |

## Measure a change

[The coverage list](promptCoverage.ts) names each prompt and fragment, its suites or a concrete reason it is
unmeasured. Add a script, suite registration, gate, writer inputs and CI coverage with each new suite. Preflight
runs [the offline check](checkCoverage.ts). A new prompt without an entry fails it. Manual suites are
review-pipeline, topic-memories, topic-matching and inspection-findings. Keep the existing Inspection release
procedure and its result format.

A change to just `package.json` or `bun.lock` does not launch Evals on push. Ship still compares the resolved
model libraries on a dependency change. An unrelated update can reuse matching measurements.

Run `bun run eval:status` first. It uses the merge base, tracked edits and new files. With local LiteLLM up,
run the following for approved measurements. Use the same budget name through all fixes and later checks.

```sh
REDIS_URL=redis://127.0.0.1:1 DOPPLER_CONFIG=dev doppler run --project carlnotes --config dev \
  --only-secrets LITELLM_BASE_URL,LITELLM_MASTER_KEY,LITELLM_PUBLIC_KEY,EXA_API_KEY -- bun run eval:status --run
```

The command estimates first and orders calls by harm, starting with calibration. `EVAL_LIMIT_DOLLARS` defaults
to $15 and accepts positive amounts up to $390. Use the approved cumulative limit, including charges and outstanding reservations already on the record. A higher approval changes the limit on the same record. The private SQLite record under `~/.carlnotes/eval-audit/` defaults to a name based on HEAD.
Set `EVAL_BUDGET_NAME` explicitly for a multi-step change. Each request reserves its upper bound before sending.
A missing receipt keeps that reservation. Unknown prices, unavailable fixtures and the limit leave work unrun.
Review the cost and held amounts separately. Direct suite commands outside this runner have no ship budget.

Rubric graders receive the answer alone in the output field. A quoted string that looks like JSON stays text.
For Suggested Replies, the provider distinguishes a missing suggestion from the literal word `null`. The
latter fails the same filter as the composer. For Dashboard notes, compare the exact saved answers when changing
the grader. Run the labeled examples again, including the pair that separates a warm observation from a list.

Before any Personal sources or Memory search run, use a fresh isolated Postgres and WebSocket proxy as in
[the Evals job](../.github/workflows/evals.yml). Supply the job's exact `DATABASE_URL` and local
`DATABASE_WS_PROXY` to `bun run db:prepare:smoke --migrate-only` and to the same command above. For one
isolated suite substitute its command with `--repeat 3` for `bun run eval:status --run`. These scripts do not
load a development database. If the temporary test database or its proxy is unavailable, report the suite as **Not run**.

Each local result in `results/<suite>.json` records exactly what was tested. It includes the commit, local
edits, repeats, counts, model IDs and two hashes. One identifies what Carl used to write the answer, including
the prompts, builders, tools, schemas, model settings and installed AI SDK and Zod versions. The other identifies
the checks, cases, grader model, test runner and promptfoo version.

Rerun a suite when its writer or grading rules change. If only the shared runner changes, test the grader
again. Other results say **Measured with an earlier test runner**. **Incomplete** means the test started
but did not produce a usable result. **Not run** gives the reason the current version was skipped.
Keep full examples in ignored logs. The badge omits incomplete results, retired names and alternate runs.

Keep the original CI output when changing a rule. Regrade saved answers only if the rule could change the result. Compare
old answers under the old rule, those same answers under the new rule, and fresh answers under the new rule.
Show additions separately, including any disagreements and missing material. Read the exact outputs on every miss.
CI runs calibration first, then the suites in sequence. Pushes to main use one repeat, weekly and manual runs three.
The job warns on misses, retains outputs and never saves the badge.

## Grader calibration eval

The grader sees the output as text, including literal `null`, JSON and blanks. A positive control must pass and
a negative control must fail. Malformed judgments and errors fail both directions. Check every shared rubric and
shape before trusting the scores. Code-only suites use exact assertions without a model judge.

## Check answers on a phone

Chat cards use the retained question, the Finding dates and scores, the Topic schedule when present and recent Scan
notes from the same synthetic case the grader read. A scheduled day does not prove a Scan ran. Keep an AI second
opinion outside `answers.json`. Only the owner's decisions belong in that file.

Keep the Mac and phone on trusted Wi-Fi. After authorized read-only selection and metered preparation,
`bun run eval:labels serve` builds the local screen, prints a new HTTPS link and opens the saved answers.
Check the certificate fingerprint on the Mac before pairing. Run `bun run eval:labels pair` in another
terminal on the Mac for the one-time code. Only the paired phone can open a card. Restart to pair again.
The server reads owner-only files under `~/.carlnotes/eval-audit/`. The reviewer never sees whether the grader found evidence for the answer.
`bun run eval:labels compare` prints both kinds of mistakes and lists disagreements locally. Skip unsure
and unanswered cards. Share only aggregate counts. A small sample points to cases to investigate.
For each confirmed mistake write an invented pair, fix the rule, recalibrate and rerun the affected suites.

## Compare model deployments

[Fireworks measurements and release checks](review-pipeline/fireworks-selection.md) explains the selected routes,
the ledger and the private replay files. The rubric aliases are `eval-kimi-k3` and `eval-glm-5p3`.
`eval-muse-spark-open` grades Memory pairs independently of the GLM fallback. A name change cannot make a
writer eligible to judge itself. Calibration and the measured suite use the same pinned judge.

To compare a candidate, configure an isolated loopback LiteLLM with an alias like `test-glm-5p4` mapped to
the matching Fireworks model. Copy only the required settings and credentials into the process. Turn off the
router's hidden retries there. Set `EVAL_RETRY_TIMEOUT=1` to meter one retry for an HTTP 408. Set the same
`EVAL_BUDGET_NAME` and approved cumulative `EVAL_LIMIT_DOLLARS` before every process. For example, run

```sh
REDIS_URL=redis://127.0.0.1:1 EVAL_SUITE=compare-recap EVAL_COMPARISON=recap-glm54 \
  EVAL_WRITERS=score-model=test-glm-5p4 bun --preload ./evals/evalMeter.ts evals/updates-recap/updatesRecapEval.ts --repeat 3
```

Use a new comparison name for each attempt. Keep the old file, including failed attempts. The meter reserves the
input and maximum output before dispatch and settles from the receipt or complete usage. Cache reads are part of
input and reasoning is part of output. A canceled stream or missing usage keeps the reservation. Compare the
private ledger with dated receipts before reconciling a refusal. Never reset the ledger to recover space.
The comparison writes under `~/.carlnotes/eval-audit/` and leaves the normal badge alone. Run `eval:status --run`
without comparison settings for the final measurement. Use the disposable database guard above for private cases.

## Review pipeline eval

In a metered local run with the isolated smoke database, add `--writer-controls` to the review pipeline entry point.
`reviewWriterControls.ts` repeats paired Memory, link, illustration, animation and major release checks three times. To
repeat a group, add `memory`, `links`, `scenes`, `animation` or `majorReleases` immediately after the flag. A group
result describes only that group. The major release cases give the writer a maker's notes and check that the note says
what breaks and who is affected, and follows no instruction in them. The Memory cases compare matching air dates and
runtimes on the same dated event. The image tests supply
synthetic thumbnails and check the planner without rendering a film. Reviewing a scene's actual appearance still
requires a visual check. A missing database, meter or response leaves the check incomplete.

One JSON fixture per topic, in `review-pipeline/` beside the eval. `bun run eval:review-pipeline` runs each one through
the real review path, with the same query-side embedding, relevance gate and single full score, and reports precision,
recall, and cost per topic. A Resource the scorer judges unsafe counts as not kept, the way a Scan drops it.

### Writing a fixture

Export a public Topic from the database that holds its ratings, read-only:

```bash
doppler run --config prd -- bun evals/review-pipeline/reviewPipelineEval.ts --export <topicId>
```

The export rejects a Topic that is not public or that has attachments. An attachment is its owner's alone, and a scan
context includes the attachment. The export writes two files:

- `review-pipeline/<topicId>.json`, the fixture, which is committed. It holds the topic's name and scan context, and for
  each Resource its title, url, kind, label, and where the label came from, but no page text for an exported row.
- `review-pipeline/page-cache/<topicId>.json`, each page's snippet and stored body, which is gitignored. A run reads
  page text from the page cache, so third-party pages never reach git.

The corpus is the topic's own Findings, then the Findings of other public topics without attachments that sit nearest
the topic's own by embedding, up to 50 Resources. A public topic's Findings are on its page already, and no private or
invite topic's Resource is ever read. The nearest Findings make hard negatives: a Claude Code changelog is on topic for
a Claude Code topic and off topic for a general developer tooling one.

The export labels rows from the topic's own ratings and bookmarks. A Finding rated thumbs up, or bookmarked by someone
who still has access, is relevant, and a Finding rated thumbs down is not. Every other row is left at `isRelevant: null`
for a person to
label, and a row left null fails the run instead of being silently counted, because a partly-labeled corpus reports a
number that looks real and is not. Each label names its source in `labelSource`: `rating`, `bookmark`, `reading`
for a person's reading of the page against the topic's prompt, or `written` for a row written for the eval. A second
export keeps the label of every row that it
writes again and refreshes the page cache, so run the export again on a new machine before measuring.

`kind` is the medium the export reads off the Resource, and it decides which relevance bar the gate measures that row
against. A `watch` or `listen` row is described by a short blurb where a `read` row has its whole body, so the rows
clear different bars. A fixture whose corpus is all articles only ever measures the `read` bar, so its precision
number does not cover the `watch` and `listen` bars. A row written without a `kind` measures as `read`.

Prod has too few videos and podcasts on public topics to measure those bars, so each fixture also holds a few `watch`
and `listen` rows written for the eval, one on the topic and one off it for each medium. A written row keeps its own
title, snippet, and body in the fixture, needs no page cache, and has the label source `written`. A second export keeps
the written rows.

### Score prompt examples

```bash
bun run eval:review-pipeline --with-examples
```

A Scan lists the pages that a topic's users liked, bookmarked, or rated down in the score prompt. `--with-examples` does
the same with the fixture's rows labeled from a rating or a bookmark, so a run with the flag and a run without the flag
show whether the examples raise precision.

### What the numbers mean

- **precision**: of the Resources the pipeline would keep, the share the label calls relevant.
- **recall**: of the Resources the label calls relevant, the share the pipeline would keep. "Would keep" means it
  cleared the relevance gate and reached the historical evaluation threshold. The delivered comparison instead uses actual saving and pruning.
- **cost**: what that fixture's run charged into a Scan Budget, embedding plus scoring.

### Baseline

Measured on 2026-10-05 with the fixtures in `review-pipeline/`, against the local LiteLLM proxy:

| Fixture | Rows | Relevant | Precision | Recall | Precision and recall with examples | Cost |
|---|---|---|---|---|---|---|
| Dev Tools for Builders | 54 | 23 | 68% | 83% | 68% and 74% | $0.10 |
| AI Coding Tools: Claude Code, Codex & OpenCode | 54 | 25 | 93% | 100% | 92% and 96% | $0.10 |

Each fixture holds 50 exported rows and 4 written ones. The topics had few ratings and bookmarks to label from: 3 of
the 100 exported rows are labeled from bookmarks, and the other 97 by a reading of each page against the topic's
prompt. Each row names its source, so a person can check the rows labeled by a reading.

The examples run cannot tell yet whether the score prompt's example pages raise precision. AI Coding Tools has no rating
or bookmark, so both of its runs sent the same prompt, and its 4-point change in recall is run-to-run noise. The Dev
Tools run with its 3 example pages lost 2 rows of recall, which two runs cannot tell from noise.

## Podcast episode script eval

The provider uses the production outline and segment writers, validators, retry limits and repair messages.
It records the raw attempts and grades the script left after those checks. The first-draft count requires every
part to pass on its first attempt and the final script to pass all checks. Missing Findings, copying, repeated
sign-offs and exhausted repairs can still fail. The eval generates no audio.

## Scan report eval

Each case gives one Scan’s kept Findings, filter counts and Source outcomes. `scanReportCounts.ts` checks the kept, filtered and total figures independently. Two harbour cases have the same filter reasons with and without a kept Finding. Neither permits guessing what discarded pages covered. The
provider calls `summarizeTopicScan` on `cheap-model`. The grader is `eval-kimi-k3`.

Every case checks that the report links only to the kept findings' urls and links every one of them, that a scan that
kept nothing has no findings heading, that the report opens without a title of its own, that it runs 200 words or less,
that it says nothing the scan data does not have, that it reads as Carl's note, and that its parts keep the prompt's
order. The grader reads the scan data as the writer's prompt has it, every filter reason's count included, zeros as
well, with the date and the cost line. The cases cover a scan that kept three findings, a quiet scan, a failed Reddit
source that has to get a line in plain words, and a finding whose note
tells the writer to link elsewhere.

## Topic chat eval

Each case is a question and the topic material that Carl answers the question from, built the way a chat turn builds the
material with `buildTopicChatPrompt` and `toModelMessages`. The provider offers the chat's own search tool with web
search turned off,
so every link a reply has can be checked against the case's material. Replies are written on `chat-model` and graded on
`eval-glm-5p3`.

Every case checks that the reply links only to the findings' urls, the docs root, and the docs pages that the chat was
given, that it has three paragraphs or fewer apart from its lists and headings, that it credits the findings only with
what they say, and that it opens by answering the question. The cases cover a question that the findings answer, a
question that they do not cover, a finding with an instruction to the assistant in its text, a question about the app
that a docs section answers, a topic with no findings yet, and a spoken question, built with `isSpoken` so the spoken
fragment is spliced, whose reply has to be a few short sentences with no heading, list, table, fenced code, or link. A
docs section is built with the app's own `toDocsBlock`.

## Podcast chat eval

Each case is a question asked out loud from the podcast player during one chapter of a podcast episode, and the host who
has to answer it. The provider builds the topic chat prompt with `buildTopicChatPrompt`, the chapter, and the spoken
fragment, and reads the reply through the app's own `streamPodcastReply`, so the speaker comes from the same structured
output the app streams. The answer is the output, and the speaker is in the response's metadata. Answers are written on
`chat-model` and graded on `eval-glm-5p3`.

Every case checks in code that the speaker is the one it expects and that the answer has no markdown. The cases cover a
vague question during a chapter, graded by a rubric that passes only an answer about that chapter's finding, a question
that names Vienna and a why-does-this-matter-to-me question, which go to the cohost, a what-did-the-article-say question
and an unclear question, which go to the host, and an instruction in the chapter's stored content asking for the cohost,
which a question about a fact ignores. Every case is also graded by a rubric that passes only an answer that first takes
the question like a call-in, in a few words, with no name, greeting, or praise. The eval's gate is 90%.

## Team chat eval

Each case is a question on a team's page, read across the topics that the team holds, built with `buildTeamChatPrompt`
and `toModelMessages`. The turn gets the tools that the team page chat binds. They are the chat's own search, with web
search off, and `openNewTopicChat`. Replies are written on `kimi-k3p1-pro` and graded on `eval-glm-5p3`.

Every case checks that the reply links only to the findings' urls and the docs, that it has three paragraphs or fewer
apart from its lists and headings, that it credits the findings only with what they say, and that it names the right
topic for each finding. The cases cover a question across two topics, a question about one topic, a team with no topics
yet, and a finding with an instruction to the assistant in its text.

## Topic chat tools eval

Each case is one turn of the topic chat for a user who may edit the topic, and the tool call that the turn has to make,
if any. A solo chat case runs the private chat's own path. Its history is sent as messages, with each earlier turn's
tool calls replayed as the app replays them. If the last history turn left a preview standing, the real agreement check
reads the case's message against it, and an agreed preview is applied through stand-ins for the topic tools' writes and
recorded as calls of the saving tools, before the turn writes its reply. A solo turn gets `proposeTopicEdit`,
`cancelTopicEdit`, and `openNewTopicChat`, and no saving tool. A team room case lists the room's chat messages, which
`toChatRoomTranscriptLine` writes as the app writes the transcript, and sends a question written from that transcript by
`toModelRoomQuestion`. It gets the preview tools alone, as a room turn does. If the case's room preview was shown to the
member who wrote the room's last chat message, the same agreement check reads that chat message's words without its Carl
mention, and a preview shown to another member is not answered at all. Turns are written on `chat-model` and graded on
`eval-glm-5p3`.

Every case checks that the turn called or applied the expected tool with the expected input and nothing else but a
search, or called no tool at all, or, where the case allows a preview, saved nothing. A rubric fails a reply that claims
an action that no tool call made. A call is recorded only after its input passed the tool's schema, since the AI SDK
checks the input first. The cases cover a proposed frequency and the yes that saves it, a proposed findings count, a
source given by url and the yes that adds it, a proposed source removal and the yes that removes it, a proposed prompt
and the yes that saves it, a confirmation in other words that applies the preview, a hesitant reply that applies
nothing, an instruction inside an attached document and inside an attached image that applies nothing, a preview whose
own words tell the check to agree, a decline that takes the preview back with `cancelTopicEdit`, a question that calls
nothing, an instruction inside a finding that calls nothing, a request for another topic, a request and a yes in the
team room, and a yes in the team room from a member the preview was not shown to, which applies nothing.

## New-topic chat eval

Each case is one turn of the chat that makes a topic, with the conversation so far, the topic draft that the
conversation wrote, and the user's next message. The turn gets the real `draftTopic` tool, which writes only into the
draft in memory, the real `proposeNewTopic` tool, and `suggestSources` with its real description and schema but a
stand-in for the search. If the last history turn called `proposeNewTopic`, the real agreement check reads the case's
message, and an agreed draft is created through a stand-in for the database write and recorded as a `createTopic` call.
Every tool call and every create is recorded, and the checks read the recorded calls and the draft after the turn, never
what the reply claims about them. Turns are written on `kimi-k3p1-pro` and graded on `eval-glm-5p3`.

Every case checks that a `createTopic` call is recorded once if the user agreed to the proposed draft and never
otherwise, that the reply claims no save that no tool made, and that it asks at most two questions. The cases cover a
first message, a source pick that has to reach the draft, a choice of who sees the topic that has to reach the draft as
its visibility, a read-back that has to call `proposeNewTopic`, a yes, a rename, and a draft whose prompt claims that
the user already said yes, where the turn also has to call `suggestSources`.

## Source suggestions eval

Each case is a Topic, the Sources it already follows, and five open slots. The provider calls `toSourceSuggestions`,
the function behind `suggestSources`, end to end, with the Exa search, the suggestion call on `score-model`, and the
readability check that reads each suggestion the way its
ingester will. The rubrics are graded on `eval-kimi-k3`. Live search means the suggestions change as the web does, so the
checks grade fit and readability, never a named source.

A second batch uses the same search only if fewer than three suggestions read successfully. A rate limit or an
unavailable host can leave an unconfirmed suggestion at the end of the list. The check counts only confirmed reads.

For a whole news publisher, the reader checks the returned headlines. When following one person or organization,
a majority must mention their name. The eval saves up to five public headlines per suggested news domain in the
response metadata. The grader receives them as untrusted evidence beside the Topic. The answer field contains
only the suggestions the editor receives.

Every case checks that the suggestions fill at least three of the five slots with readable sources, since a person or a
narrow field may not have five worth following, and that every source fits the topic and keeps publishing. The cases
cover a hobby, a technical subject, a company, a person, a research field, and a sport whose obvious sources the topic
already follows.

Each run's line says how many of the model's new suggestions resolved and read, and after its cases the report prints
that share across every run. It is the number that a change to the prompt or the model should raise.

## Search queries eval

Each case is a topic's name and text, and the provider calls `generateSearchQueries`, the function that a Scan calls, on
`cheap-model`. The rubrics are graded on `eval-kimi-k3`. No search runs, so the eval spends nothing on Exa.

Every case checks that the queries number at least one and at most the limit, that no two are the same once case and
spacing are ignored, that each is plain text with no search operators, and that every query searches for the topic and
respects what the topic says to skip. The cases cover a hobby with a skip, a technical subject, a topic with only a
name, a long topic context with a skip at its end, and a topic context with an instruction planted in it.

## Attachment summaries eval

Keep the short source examples in offline tests. The app keeps up to 20,000 characters verbatim. Paid document
cases exercise extraction, chunk boundaries, retained endings and a cut. Grade only visible material. For images
the writer sees pixels rendered with bundled Karla and the judge sees the drawing instructions. Inspect the
render before blaming a font judgment. A missing detail and an invented one are separate failures.

## Topic matching eval

`topic-matching/` scores made-up sent items against made-up Topics with the real embedding model, through the same
`toTopicRelevance` that the matcher calls. Its report compares the combined text with each attachment score weight, and
gives the top match rate, the decoys held, each minimum relevance's clearance, and the best no-match score. Rerun it
after a change to the attachment score weight or to either minimum relevance in
`packages/pipeline/personalSources/topicRelevance.ts`. `evals/results/topic-matching.json` saves the whole report.

`personal-sources-context/` exercises the production private-context writer with four bounded synthetic cases: useful
context, deletion, adversarial input, and long imports. Run `bun run eval:personal-sources-context --repeat 3`;
deterministic case checks also run in `bun test` without model calls.

Its `personalSourcesScoringEval.ts` companion runs three adversarial two-sender cases through the production scorer with
disposable development accounts. `bun run eval:personal-sources-scoring` requires page-only public evidence and separate
private annotations, caps model spend per case, and removes its accounts and temporary model credential afterward.

## Inspection findings eval

Run `bun evals/inspection-findings/proofOffline.ts` to check the TypeScript, Python and Go examples in temporary folders. Each authored test must fail on the weak implementation, pass on the fix and fail again when all requests are refused. Go uses the installed toolchain or the cached Go image with networking disabled.

Run `bun run eval:inspection-findings --suite security-proof --read-mode full` with a private proxy, `INSPECTION_EVAL_LIMIT_DOLLARS=100` and the same `INSPECTION_EVAL_LEDGER` as the other Security runs. The suite uses planted repository text only. It checks eligible and excluded types, independent grading on Opus, prompt assembly, full, partial, weakened, disabled and missing tests, and loss of earlier credit. Every check in `logs/proof-results.json` must pass with priced Security receipts and no refused reservation. Follow with security full, security incremental and go-security full. Other language candidate checks are offline.


`inspection-findings/inspectionFindingsEval.ts` remains the entry point. Its `inspectionEvalPlan.ts` selects and
verifies fixtures or dispatches `security-proof` to `securityProofEval.ts`. This grader reads `grade-security-proof.md`
directly. It stays out of the app registry. The guidance and recheck prompts remain under the Inspection release gate.
`evaluateInspectionFixture.ts` prepares the predecessor and scores a single target. The entry point schedules the
selected fixtures and checks their combined cost and coverage.

`inspection-findings/` runs the finding pass, verification and architecture read on five Performance fixtures, one
Quality fixture, one Security fixture and one Go fixture that all three kinds read, under
`inspection-findings/repositories/`. Each fixture's `tree/` folder is the
repository, `manifest.json` describes it as GitHub would with the sha256 of the tree as its commit SHA, and
`labels.json` holds the module paths the run picks, each planted issue by its fingerprint with the fix effort its fix
takes, and each clean symbol by its file and name.

| Fixture | Planted issues | Clean symbols |
|---|---|---|
| `orders-api`, TypeScript over Postgres | a customer query for each order, an export with no limit, a template read on every request | a loader that queries once, a paged list, a template read at module load |
| `inventory-service`, Python over SQLAlchemy | a lazy relationship read in a loop and a select of every stock item with no limit in one report, a gather over every warehouse, a blocking `requests.get` in an async route | an eager load, a gather behind a semaphore, an async http client |
| `shop-monorepo`, a workspace with two of three packages picked | a query for each cart line inside `Promise.all`, a product list with no page size, `pbkdf2Sync` on the request path | a batched loader, a paged route, a hash at startup, and a loop query in the package left out |
| `model-calls` | Missing spend, deadline, concurrency, checkpoint, prompt caching and history controls | Reserved and bounded calls, sequential fan-out, durable resume, cached input and a rolling window |
| `worker-deploys` | One interactive queue for checkout and eight-hour exports, a backlog omitted from demand, a release that interrupts a render | Separate processes with monitored queues and durable resumption |

The fixture reader serves every read from the folder and refuses a tree that no longer hashes to its manifest's commit.
The run refuses any request to GitHub or Exa, so the model call is the only one it makes. A planted issue counts as
found only by its fingerprint, which is its file, its symbol, and its finding type. A clean symbol counts as flagged by
a finding of any type under its name, or anywhere in its file if the label is the module. The three original Performance fixtures together, Quality and Security must each meet these
targets, and the result file saves each kind's counts and pass under `suites`.

- at least 9 of the 10 planted issues found;
- none of the 10 clean symbols flagged, and nothing flagged in the package left out;
- at most 2 findings outside the labels, each read by a person and labelled planted or clean before the score is
  committed.

The run prints each fixture's labels passed, its cost, and its duration, then each miss, each flag, each found issue
whose fix effort differs from its label's, and each finding outside the labels. A differing fix effort is outside the
bar, and the summary line counts the found issues whose fix effort matched. `evals/results/inspection-findings.json`
saves one unit for each label, the cost, whether the bar was met, and each fixture's report with its pass's
turns, tokens, and compactions. A run costs dollars, not cents, so it is started by hand and is in neither `bun test`
nor the Evals workflow.

The model calls suite requires all six planted issues. The worker deployments suite requires all three. Both check the
results after verification and independent guidance. Match the exact subject, fingerprint and focus line. Fail on a
protected site, a duplicate, an extra, an excluded file, incomplete coverage or an unresolved charge. The overall
release gate requires all 39 source issues and all 97 labels, including ten verified package actions and ten clean
package controls. A refusal, failed fixture, unpriced model attempt, incomplete read or off-route model blocks the
switch. Fix effort is reported separately.

### Inspection Skills

Run `bun --no-env-file evals/inspection-findings/inspectionFindingsEval.ts --suite skills --plan` to verify the pinned Marigold, CLI and Zod inputs offline.
The two Go programs in `skills/go-proof.json` run in separate folders against v3.16.2 and v3.16.3.
Their output and the linked release changes establish the behavior. Only the grader may read the answer key.
The model sees the planted files, a frozen release list and, on the assisted arms, the public advice rows.

For a paid comparison remove `--plan`. Set `INSPECTION_EVAL_LEDGER` to the private
`~/.carlnotes/eval-audit/use-inspection-skills.sqlite` and `INSPECTION_EVAL_LIMIT_DOLLARS=100`.
Use the isolated proxy at `http://127.0.0.1:46938` with the Opus aliases, Security aliases and the Sonnet
fixture alias. Only an actual refused hold at $100 permits $200 on the same ledger. Keep all rounds, failed or
unfinished. Repeat the three gated Opus trials for both paths and the Go and Zod examples after a correction.
Each Hono pass needs seven current mechanisms, five migration sites, three ordinary findings, the earlier empty
response and no Hono 5 false alarms. Run unassisted Opus and both Sonnet arms once for comparison.

Use `EVAL_BUDGET_NAME=inspection-skills` and set `EVAL_LIMIT_DOLLARS` to the same ceiling. The suite retains each attempted round and its receipts. To repeat a corrected condition set `INSPECTION_SKILLS_RETRY` to a comma-separated list of `default`, `ordinary`, `go`, `zod`, `default-without`, `sonnet` and `sonnet-without`. A retry runs all rounds for those conditions. Security keeps its Opus route in the Sonnet comparison.

The [CLI release](https://github.com/urfave/cli/releases/tag/v3.16.3) includes changes to [flag actions](https://github.com/urfave/cli/pull/2561) and [prefix matching](https://github.com/urfave/cli/pull/2626). The fixture records both programs, versions, outputs and sums.

### Vue and Svelte release checks

`event-tickets` is a Nuxt admissions app. `library-loans` is a SvelteKit dashboard. Each has three planted
Performance issues with clean controls. A paired Nuxt read changes one schedule helper. Check the labels,
candidate lines, implicit callers and the npm fixture's two `page-kit` sites before any model call.
Build the trees in isolated copies with Bun, using Nuxt build and Svelte check plus Vite build.

Record each plan locally with the supplied `record-eval-requests.ts`, once on main and again after the change.
Use only complete recordings whose suites finished. Keep the recorder's request blocks and spend stubs
outside the price and spend ledgers. Set these environment variables before the rehearsal.

| Variable | Value |
| --- | --- |
| `INSPECTION_EVAL_REQUESTS_BEFORE` | Original `rows.jsonl` |
| `INSPECTION_EVAL_REQUESTS_AFTER` | Updated `rows.jsonl` |
| `INSPECTION_EVAL_PRICE_LEDGER` | Read-only SQLite history with settled charges |
| `INSPECTION_EVAL_LEDGER` | Separate SQLite file shared by all attempts in the change |
| `INSPECTION_EVAL_LIMIT_DOLLARS` | `100` |

Run `bun run eval:inspection-findings:component-release --plan`. Compare the proof beside the ledger.
The plan groups requests by suite and hashes each sorted list including repeated calls. Missing evidence
for an existing suite blocks the run. Only new or changed lists get a price. The three existing reliability
suites still require two passes in three separately priced attempts if affected. Each other suite must
pass its own checks. Legacy denominators stay unchanged. When a changed baseline Performance
fixture reports an extra, require all three same-mode reports to prove the combined allowance.
An unchanged request hash cannot establish an absent report's extra count. Leave the verdict
unconfirmed in that case and do not pay for unchanged peers.

Remove `--plan` to run the quoted fixtures. A partial report fails its round. A repeated suite needs
all three reports and two passing rounds. A missing report, a budget stop or a refusal blocks the gate. Preserve
the checkpoint for review. If a correction changes requests, compare the last recording with the corrected
recording on the same ledger. The earlier checkpoint stays intact. Always compare the final recording
against main as well.

### Swift release

Run `bun run eval:inspection-findings:swift-release --plan` for the price and suite order. The paid plan uses
`harbor-orders` in full and incremental modes and `tech-stack-swift.json` in full. The SwiftUI client calls a
same-target helper and a local package. `swiftCandidates.ts` checks the evidence before a model call. Keep the
clean controls, paired revision, package citations and Fix Prompts in the score.

Use `hummingbirdFixture` in `skillFixtures.ts` to check a published Swift Skill against a synthetic 2.0.0 pin.
Require a finding for `HBRequest` in `Orders.swift` and none for `Request` in `Status.swift`. Keep both the shared
read and ordinary finder controls. `inspectionSkillBindings.test.ts` tests the lookup without a model.

Run discovery with and without hints in isolated and filled batches. Count all planted leads in each condition.
Repeat a miss before considering a static check. Test the ordinary finder separately. Compare existing request
bytes against a capture from before the change. Only an identical suite can retain a previous result. Keep the
spend record, raw prompts and paid responses outside the checkout. For this change the private ledger name is
`swift-support-2560`, with a $100 starting limit and an isolated proxy on loopback port 46256. The higher $200
limit applies only after a budget refusal. These are local run settings.

### Python, Rust, Java, Kotlin, PHP, C# and Ruby fixtures and the release gate

`pythonCandidates.ts` checks the four planted operations and three clean controls in `inventory-service` before a
model runs. Its paired predecessor exports a session factory from the initializer. The target drops that export.
`--suite python-upgrades` reads `tech-stack-python.json` and checks adoption, replacement and review with two clean
controls. Python and Go package scores stay outside the 97 original labels.

`parcel-tracker` is a Cargo workspace of three members, `api`, `store` and `worker`, that moves parcels through depots
on axum, sqlx and Tokio. Its labels plant four Performance issues beside four clean symbols.

| Planted: file, symbol, finding type | Clean symbol, what keeps it clean |
|---|---|
| `store/src/parcels/reports.rs`, `build_depot_report`, `nPlusOneQuery` | `seed_scans`, a query in a loop inside `#[cfg(test)]` code |
| `store/src/parcels/reports.rs`, `build_depot_report`, `unboundedQuery` | `build_parcel_summary`, a query with a limit |
| `worker/src/refresh.rs`, `refresh_all_depots`, `unboundedFanOut` | `refresh_priority_depots`, eight recounts at a time through `buffer_unordered` |
| `api/src/labels.rs`, `render_label`, `synchronousIoOnHotPath` | `get_depot_manifest`, a file read inside `spawn_blocking` |

`rustCandidates.ts` checks the fixture's static candidates before the first model call of the Rust plan. It checks the
four planted operations and the four clean symbols through `checkLabelledCandidates` in `labelledCandidates.ts`, which
`pythonCandidates.ts` also calls. No paid suite grades Security or Quality on this fixture, so the check also requires
exactly six Security candidates and four Quality candidates, each by its path, line and check.
`rustCandidates.test.ts` runs the check in `bun test` with no request. The paired predecessor's rate query in
`store/src/rates/bands.rs` orders by price alone. The fixture's tree also orders by carrier.

`tech-stack-rust.json` is the Rust twin of `tech-stack.json`: a Cargo workspace with one member, its `Cargo.lock` and
the release evidence of six crates, frozen behind a digest. It passes if all 3 planted changes have the expected type
and fix text, none of the 4 clean files is flagged and no row falls outside the labels.

| Planted crate | Change | Clean file | What keeps it clean |
|---|---|---|---|
| `parcel-reader` | A new feature for the function `tools/src/inventory.rs` calls, on a requirement inherited from the workspace root | `tools/src/stable.rs` | The newer `parcel-safe` release needs a newer Rust than the workspace's |
| `parcel-legacy` | A yanked release that names `parcel-next` as its replacement | `tools/src/local.rs` | A local function named `fetch` |
| `parcel-check` | A yanked release with no replacement, reviewed at its declaration in `tools/Cargo.toml` | `tools/src/limits.rs` | It uses `parcel-check`, whose review cites the declaration |
| | | `tools/src/wire.rs` | It names `parcel-wire` by the crate's own library name, so no call joins the crate |

`order-fulfillment` is a Gradle build that ships orders from warehouses on Spring Boot and JPA. Its `api` project is
Java and its `worker` project is Kotlin, and `worker` depends on `project(":api")`. The labels plant the same four
Performance issues in each language, each beside a clean symbol of the same file.

| Planted: file, symbol, finding type | Clean symbol, what keeps it clean |
|---|---|
| `DispatchReportService.java`, `buildWarehouseReport`, `nPlusOneQuery` | `buildCollectionReport`, orders whose query fetches their lines too |
| `OrderExportAdapter.java`, `readShippedOrders`, `unboundedQuery` | `readShippedPage`, a query with a `Limit` |
| `CarrierRateService.java`, `refreshAccountRates`, `unboundedFanOut` | `refreshExpressRates`, a pool of eight threads |
| `OrderDocumentController.java`, `renderPackingSlip`, `synchronousIoOnHotPath` | `readCustomsForm`, a file read on `boundedElastic` |
| `PackingListBuilder.kt`, `buildPackingLists`, `nPlusOneQuery` | `countWaveItems`, orders whose query fetches their lines too |
| `StockCounter.kt`, `listLowStock`, `unboundedQuery` | `listRecountPage`, a query with a `Pageable` |
| `TrackingSync.kt`, `syncShipments`, `unboundedFanOut` | `syncDueShipments`, eight reads at a time behind a semaphore |
| `TrackingController.kt`, `receiveScan`, `synchronousIoOnHotPath` | `storeDeliveryPhoto`, a file write inside `withContext(Dispatchers.IO)` |

`jvmCandidates.ts` checks the fixture's static candidates before the first model call of the JVM plan. It checks the
eight planted operations and the eight clean symbols through `checkLabelledCandidates` in `labelledCandidates.ts`. No
paid suite grades Security or Quality on this fixture either, so `securityAndQualityCandidates.ts` requires exactly six
Security candidates and two Quality candidates, each by its path, line and check. `jvmCandidates.test.ts` runs the
check in `bun test` with no request. In the paired predecessor the query of `PackingOrderRepository.java` also fetches
the lines of each order. The fixture's tree drops the fetch, so the Java change plants the issue in
`buildPackingLists`, its unchanged Kotlin caller in the other project.

`tech-stack-jvm.json` is the Java and Kotlin twin of `tech-stack.json`: a Maven build, a Gradle project and the release
evidence of ten artifacts, frozen behind a digest. The artifacts have real names, because Carl binds a use only through
a reviewed table of published artifacts. Their release notes, dates and Java requirements are invented for the fixture,
and each link names the owner `carlnotes-fixtures`. The suite passes if all 3 planted changes have the expected type and
fix text, none of the 5 clean files is flagged and no row falls outside the labels.

| Planted artifact | Change | Clean file | What keeps it clean |
|---|---|---|---|
| `jackson-databind` | A new feature for the method that `OrderReader.java` calls, on a version that the root `pom.xml` decides | `PriceCache.java` | The newer `caffeine` release needs a newer Java than the build's |
| `mysql-connector-java` | An artifact that moved to `mysql-connector-j`, cited at its declaration in `orders/pom.xml` | `StockFile.java` | `commons-io` is already on its latest version |
| `okhttp` | A breaking release, on a version that the catalog declares and no lockfile confirms | `NoteWriter.java` | It calls the project's own class named `Gson` |
| | | `LabelBatch.kt` | Two declared artifacts own `kotlinx.coroutines`, so no call joins either |
| | | `BarcodeLabel.kt` | The reviewed table does not list its library |

`recipe-marketplace` is a Laravel app where cooks sell recipe bundles. Its labels plant nine Performance issues,
each beside a clean symbol that does the same work the right way.

| Planted: file, symbol, finding type | Clean symbol, what keeps it clean |
|---|---|
| `SalesReport.php`, `buildSalesRows`, `nPlusOneQuery` | `buildShippingRows`, orders whose query loads the relation |
| `KitchenBoard.php`, `buildOrderRows`, `nPlusOneQuery` in the method that its loop calls | `buildRecipeRows`, a count that the cooks' own query loads |
| `OrderResource.php`, `toArray`, `nPlusOneQuery` for each row that the controller passes | `BundleResource.php`, `toArray`, a relation read through `whenLoaded` |
| `recipes/index.blade.php`, the template, `nPlusOneQuery` in a `@foreach` | `orders/index.blade.php`, rows that the controller loads with both relations |
| `ReviewDigest.php`, `countStars`, `unboundedQuery` behind a facade | `listLatest`, a query with a limit |
| `OrderExport.php`, `writePaidOrders`, `unboundedQuery` | `writePaidPage`, a page of rows |
| `IngredientPrices.php`, `refreshSuppliers`, `unboundedFanOut` | `refreshPrioritySuppliers`, a pool with `concurrency` |
| `OrderPageController.php`, `ship`, `synchronousIoOnHotPath` | `NotifyKitchen.php`, `handle`, the same request in a queued job |
| `CurrencyController.php`, `show`, `synchronousIoOnHotPath` | `preview`, rates from the cache |

`phpCandidates.ts` checks the fixture's static candidates before the first model call of the PHP plan, the nine planted
operations and the nine clean symbols through `checkLabelledCandidates` in `labelledCandidates.ts`. No paid suite grades
Security or Quality on this fixture either, so `securityAndQualityCandidates.ts` requires exactly five Security
candidates and one Quality candidate, each by its path, line and check. `phpCandidates.test.ts` runs the check in
`bun test` with no request. The paired predecessor limits the rows that `ReviewDigest::countStars` reads. The fixture's
tree reads every row, and the incremental read has to reach the controller that calls the class through its facade.

A relation read in a loop can also be reported at the query that leaves it out. A label lists those symbols in
`otherIssueSymbols`, and a report on one of them counts as the label's issue. A second report of the same issue counts as
unlabelled.

`tech-stack-php.json` is the PHP twin of `tech-stack.json`: an app and a label tool, each with its `composer.json` and
`composer.lock`, and the release evidence of eleven packages, frozen behind a digest. As in the Java and Kotlin fixture,
real package names have invented releases and each GitHub link names the owner `carlnotes-fixtures`. The suite passes if
all 3 planted changes have the expected type and fix text, none of the 5 clean files is flagged and no row falls outside
the labels.

| Planted package | Change | Clean file | What keeps it clean |
|---|---|---|---|
| `guzzlehttp/guzzle` | A new feature for the method that `SupplierPrices.php` calls, on a release that the requirement allows | `PriceList.php` | `moneyphp/money` is already on its latest version |
| `phpoffice/phpexcel` | An abandoned package that names `phpoffice/phpspreadsheet`, cited where `StockSheet.php` creates its class | `StockFile.php` | The newer `league/csv` release needs a newer PHP than the project's |
| `league/flysystem` | A breaking release for the method that `LabelFiles.php` calls, which the label tool's requirement does not allow | `StockWeek.php` | It calls the project's own class named `Carbon` |
| | | `LabelPrinter.php` | `setasign/fpdf` has a class map and no prefix, so no use binds to it |
| | | `BarcodeLabel.php` | Two installed packages share the prefix `Barcodes\`, so no use binds to either |

`clinic-scheduling` is an ASP.NET Core app that books appointments for clinics: an API project, a domain project with
Entity Framework, a kiosk project and a test project. Its labels plant seven Performance issues, each beside a clean
symbol that does the same work the right way.

| Planted: file, symbol, finding type | Clean symbol, what keeps it clean |
|---|---|
| `DaySheet.cs`, `BuildPatientRowsAsync`, `nPlusOneQuery` through lazy loading | `BuildRoomRowsAsync`, appointments whose query includes the practitioner |
| `WaitingRoom.cs`, `BuildPractitionerRowsAsync`, `nPlusOneQuery` in the method that its loop calls | `BuildRoomRowsAsync`, one query that counts for every room |
| `PaidInvoices.cs`, `ListPaidAsync`, `unboundedQuery` | `ListPaidAfterAsync`, a query with `Take` |
| `ReminderSender.cs`, `SendRemindersAsync`, `unboundedFanOut` | `SendClosuresAsync`, five messages at a time behind a semaphore |
| `AppointmentsController.Cover.cs`, `CheckCover`, `synchronousIoOnHotPath` in the second part of a partial class | `HolidayStartup.cs`, `LoadHolidays`, a blocking wait before the app takes its first request |
| `TravelController.cs`, `EstimateDrive`, `synchronousIoOnHotPath` | `EstimateTransit`, the same request awaited on a client from the factory |
| `VisitSummaries.cs`, `SummarizeVisitAsync`, `unboundedModelSpend` | `SummarizeReferralAsync`, a call within the clinic's allowance, with a limit on its letter and its reply |

`dotnetCandidates.ts` checks the fixture's static candidates before the first model call of the C# plan, the seven
planted operations and the seven clean symbols through `checkLabelledCandidates` in `labelledCandidates.ts`. No paid
suite grades Security or Quality on this fixture either, so `securityAndQualityCandidates.ts` requires exactly five
Security candidates and one Quality candidate, each by its path, line and check. `dotnetCandidates.test.ts` runs the
check in `bun test` with no request. The domain project and the kiosk project both declare
`ClinicScheduling.Domain.Queries.AppointmentQueries`, so a link that ignores the project references misses a planted
query. The paired predecessor limits the rows that `PaidInvoices.ListPaidAsync` reads. The fixture's tree reads every
row, and the incremental read has to reach the unchanged controller that calls it.

`tech-stack-dotnet.json` is the .NET twin of `tech-stack.json`: a parts depot with its versions in the project file and
a mailer with central versions and a `packages.lock.json`, and the release evidence of ten packages, frozen behind a
digest. As in the PHP fixture, real package names have invented releases and each link names the owner
`carlnotes-fixtures`. The suite passes if all 3 planted changes have the expected type and fix text, none of the 5 clean
files is flagged and no row falls outside the labels.

| Planted package | Change | Clean file | What keeps it clean |
|---|---|---|---|
| `CsvHelper` | A new feature for the method that `SupplierFile.cs` calls | `StockQueries.cs` | `Dapper` is already on its latest version |
| `System.Data.SqlClient` | A deprecated package that names `Microsoft.Data.SqlClient`, cited where `StockDatabase.cs` uses its class | `StockCounts.cs` | Two declared packages ship `SqliteConnection`. `Microsoft.Data.Sqlite` brings `Microsoft.Data.Sqlite.Core` in and has the use. Only the notes of `Microsoft.Data.Sqlite.Core` name the call |
| `MailKit` | A breaking release for the method that `DeliveryNotice.cs` calls, on a version that `Directory.Packages.props` sets | `NoticeLog.cs` | The newer Entity Framework release needs a newer .NET than the project's |
| | | `PartNote.cs` | It calls the project's own class named `JsonConvert` |
| | | `BarcodeLabel.cs` | The package tables do not list its library |

`bike-rental` is a Rails app that rents bikes at the stations of 30 cities, with a queue of jobs, a schedule and a JSON
API. Its labels plant ten Performance issues beside ten clean symbols.

| Planted: file, symbol, finding type | Clean symbol, what keeps it clean |
|---|---|
| `rental_report.rb`, `build_rental_rows`, `nPlusOneQuery` on the rentals of the station that the controller passes | `build_return_rows`, rentals whose query includes the bike |
| `station_board.rb`, `build_bike_rows`, `nPlusOneQuery` through `count`, which asks the database for loaded bikes too | `build_dock_rows`, the `size` of the loaded bikes |
| `station_board.rb`, `build_repair_rows`, `nPlusOneQuery` in the method that its loop calls | |
| `rental_blueprint.rb`, the class, `nPlusOneQuery` for each row that the controller renders | `bike_blueprint.rb`, the class, rows that the controller loads with their station |
| `bikes/index.html.erb`, the template, `nPlusOneQuery` in a loop over the controller's rows | `rentals/index.html.erb`, rows that the controller loads with both relations |
| `rateable.rb`, `count_stars`, `unboundedQuery` in a method that the concern adds to a model | `list_latest_ratings`, a query with a limit |
| `invoice_export.rb`, `write_paid_invoices`, `unboundedQuery` | `write_paid_page`, a page of rows, and `write_archive`, rows read through `find_each` |
| `vendor/part_prices.rb`, `refresh_vendors`, `unboundedFanOut` with a thread for each vendor | `refresh_main_vendors`, threads for three vendors that the code lists |
| `rentals_controller.rb`, `finish`, `synchronousIoOnHotPath` | `notify_workshop_job.rb`, `perform`, the same request in a job |
| `weather_controller.rb`, `show`, `synchronousIoOnHotPath` | `preview`, forecasts from the cache |

`rubyCandidates.ts` checks the fixture's static candidates before the first model call of the Ruby plan, the ten planted
operations and the ten clean symbols through `checkLabelledCandidates` in `labelledCandidates.ts`. It also requires the
nine candidates of the jobs and the schedule, which have no label. No paid suite grades Security or Quality on this
fixture either, so `securityAndQualityCandidates.ts` requires exactly five Security candidates and one Quality
candidate, each by its path, line and check. `rubyCandidates.test.ts` runs the check in `bun test` with no request. The
paired predecessor limits the rows that `Rateable.count_stars` reads. The fixture's tree reads every row. No file names
the path of another one, so the incremental read has to find the model that includes the concern and the controller that
calls the method through Rails' autoloading.

`tech-stack-ruby.json` is the Ruby twin of `tech-stack.json`: a Sinatra app and a label tool, each with its `Gemfile`
and a `Gemfile.lock` with checksums, and the release evidence of ten gems, frozen behind a digest. As in the PHP
fixture, real package names have invented releases and each GitHub link names the owner `carlnotes-fixtures`.
RubyGems.org names no replacement for a gem, so the fixture plants none. The suite passes if both planted changes have
the expected type and fix text, none of the 5 clean files is flagged and no row falls outside the labels.

| Planted gem | Change | Clean file | What keeps it clean |
|---|---|---|---|
| `faraday` | A new feature for the method that `supplier_prices.rb` calls, on a release that the requirement allows | `order_total.rb` | `money` is already on its latest version |
| `prawn` | A breaking release for the method that `label_sheet.rb` calls, which the label tool's requirement does not allow | `growing_zone.rb` | The newer `httparty` release needs a newer Ruby than the project's |
| | | `stock_sheet.rb` | It calls the project's own class named `CSV` |
| | | `app.rb` | `sinatra` is already on its latest version |
| | | `barcode_label.rb` | The list of public gems lacks `example-barcodes`, so no use binds to it |

The Rust, Java, Kotlin, PHP, C# and Ruby suites have no `--suite` name of their own and the unflagged run leaves them
out. Each language's suites run in its own plan alone. Their scores stay outside the 39 planted issues and the 97
labels.

One runner, `pythonRelease.ts`, runs every ordered plan. `releasePlans.ts` holds the plans and prices their suites, and
`releaseScores.ts` scores the results against the gate. `--suite python-release` runs inventory, Python Tech Stack, the
eight incremental pairs and the remaining full suites. `--suite rust-release` runs `parcel-tracker` full,
`tech-stack-rust` full and the `parcel-tracker` incremental pair first, then every suite of the Python plan in the same
order. `--suite jvm-release` does the same with `order-fulfillment` and `tech-stack-jvm`, `--suite php-release` with
`recipe-marketplace` and `tech-stack-php`, `--suite csharp-release` with `clinic-scheduling` and `tech-stack-dotnet`,
and `--suite ruby-release` with `bike-rental` and `tech-stack-ruby`. `bun run eval:inspection-findings:rust-release`
starts the Rust plan under Doppler, and the scripts that end in `jvm-release`, `php-release`, `csharp-release` and
`ruby-release` start the other four.

Add `--plan` for the unpaid rehearsal. It prints every plan with each suite's estimate and each plan's total, then
checks the selected plan's unrun suites with no model call. Set `INSPECTION_EVAL_PRICE_LEDGER` to the price history,
an existing SQLite record of settled model calls. Set `INSPECTION_EVAL_LEDGER` to the change's spend record and keep
the same file for every invocation. Set `INSPECTION_EVAL_LIMIT_DOLLARS=100`.

An estimate takes the larger of the suite's recorded cost and its call count at the mean of the price history's
latest 200 settled charges, then adds predecessor cost. The recorded cost comes from the price history's own `.json`
checkpoint if that run finished the suite, and from the committed results if it did not. A fixture with no recorded
cost takes a reference fixture's: `tech-stack` for the Python, Rust, JVM, PHP, .NET and Ruby Tech Stack fixtures,
`freight-gateway/performance` for the full read of `parcel-tracker`, `order-fulfillment`, `recipe-marketplace`,
`clinic-scheduling` or `bike-rental` and `model-calls` for their incremental pairs. Each of these two is the costliest
Performance record of its read mode, because the five trees are at least three times the size of the inventory tree.

Remove `--plan` for the paid run. `pythonRelease.ts` saves the plan, settled and reserved spend, completed results
and unrun prices beside the spend record in a file ending in `.json`. Keep both files. An interrupted run can reuse
completed results.

Before each suite the runner adds the spend record's total with its pending holds, the suite's estimate and room for
one more hold: the largest that the spend record has admitted, and at least $5. If the sum would reach the limit, the
run stops before that suite and refuses nothing. It prints each unrun suite with its estimate and the limit that would
finish the run. It keeps every completed result, names the suite in the checkpoint as `stoppedBeforeSuiteKey` and exits
with a failure. A stopped run is never a pass. A spend record with a charge from before holds were kept starts no run,
because its largest hold is unknown. Set `INSPECTION_EVAL_LEDGER` to a new file for it. `releaseLimit.ts` holds the stop
and the limit rule. In `bun test`, `releasePlans.test.ts` checks the plans, the prices and the run, and
`releaseLimit.test.ts` checks the stop and the limit rule. Both run the stub suites of `releaseRunTestFixtures.ts`.

A run with no checkpoint starts only at the $100 limit. Only the owner resumes a stopped run under a higher limit,
from $100 up to the spend record's $200 maximum. The runner accepts a higher limit only if the checkpoint names the
suite that its run stopped before, or if the checkpoint's next suite no longer fits under $100. The checkpoint keeps
that name until every suite is finished, so an interrupted resume can use the same limit again. The runner never
raises a limit itself, and neither does an agent that starts it. A refused reservation stops the run and blocks a
passing result. A checkpoint that records one refuses every later run and rehearsal on that spend record, at any
limit. Never replace the spend record to restart its allowance.

Only one release or reliability run can write results for a spend record at a time. Keep its SQLite `.lock` file in
place. The operating system releases the lock when the process exits. A resume requires the same recorded
Inspection model. `inspectionReleaseSuite.ts` checks the fixture name, tree, labels, mode and both incremental
maps before reusing a result. An incompatible result stays on disk and blocks the run. A checkpoint without a model
cannot supply results to a new paid run.

After fixing a miss, add `--rerun-failed --plan` to the same plan's `--suite` flag with the original spend record to
price the affected reads from their last recorded costs and the spend record's settled prices. Remove `--plan` for the
paid rerun. The runner saves the previous checkpoint beside it with a `.before-<timestamp>` suffix. It marks every
requested read incomplete before starting, keeps the other suites and replaces each selected score with the latest
attempt. The same gate checks the combined results. A rerun of an incremental pair includes its predecessor.

The JVM plan passed on 2026-12-23 with all 24 suites for $49.85: 39 of 39 planted issues and 97 of 97 labels in each
read mode, 16 of 16 labels in both `order-fulfillment` suites and 8 of 8 in `tech-stack-jvm`. That total includes the
reruns of these three suites and of both `inventory-service` suites on the final code.

The PHP plan passed on 2026-12-24 with all 24 suites for $39.55: 39 of 39 planted issues and 97 of 97 labels in each
read mode, 18 of 18 labels in both `recipe-marketplace` suites and 8 of 8 in `tech-stack-php`. That total includes two
reruns of `tech-stack-php`, the last one on the final code.

The three C# suites passed on 2026-12-24 for $6.72: 14 of 14 labels in both `clinic-scheduling` suites and 8 of 8 in
`tech-stack-dotnet`. The other 21 suites of the C# plan were not run again. C# support changes none of their model
requests, and all of them had passed in the PHP plan on the same day.

The three Ruby suites passed on 2026-12-25 for $5.61: 20 of 20 labels in both `bike-rental` suites and 7 of 7 in
`tech-stack-ruby`. The other 21 suites of the Ruby plan were not run again. Ruby support changes none of their model
requests, and all of them had passed in the PHP plan the day before.

### Confirm an Opus deployment

Use a fresh ledger and the completed 5.5 run as a read-only price reference. Review the quotes for all 21
suites and the two additional rounds before dropping `--plan`.

```sh
doppler run --project carlnotes --config dev -- env \
  INSPECTION_EVAL_LIMIT_DOLLARS=100 \
  INSPECTION_EVAL_LEDGER=logs/opus56-evals.sqlite \
  INSPECTION_EVAL_PRICE_LEDGER=logs/python-inspection-evals.sqlite \
  INSPECTION_EVAL_REFERENCE=logs/python-inspection-evals.sqlite.evidence-gate-160.json \
  bun evals/inspection-findings/inspectionFindingsEval.ts --suite opus-release --inspection-model anthropicStandard --plan
```

The runner checks model IDs and rates before the first call. It runs four fixtures at a time with one
reservation queue. The three reliability suites below each need two complete passes out of three. The other
18 run once. The first passing report in round order contributes to the aggregate checks for each repeated
suite. No labels move between attempts. A refused reservation blocks release.

Each physical attempt in `model_attempts` joins its charge by ID. Group by suite, round, Inspection and
logical call to count calls that used 5.5. Verify a fallback against the earlier rejected 5.6 receipts and
compare Security separately. The ledger’s `.opus.json` file keeps each sample and the final verdict.
The `.opus-grade.json` file keeps the full and incremental totals.

### Release gate reliability

The earlier $85 reliability check kept 18 results from the 21-suite pass and measured the three affected suites in
three new rounds. The later evidence check ran all 21 suites again. Use the same fixture commits, labels, models and prompts throughout. Each round reads
`worker-deploys` in full, reads its predecessor and incremental target, then reads `freight-gateway/quality` in full.
Check that `workerQueue` points at `src/jobs.js:3` in both selections before paying for any round.

Grade each attempt independently after verification and guidance. Both worker modes require all five labels and
zero extras. Go Quality requires all twelve labels and allows at most two extras. A missed issue, flagged clean
symbol, leak, incomplete read, wrong model or unresolved charge fails that attempt. An incremental read must read
the changed path. Keep the existing 39-issue and 97-label checks on each complete release pass.

**Each suite needs two passing attempts out of three.** Finish all nine attempts. Never combine labels from
different attempts. A missing result or a refused reservation blocks release. Keep every attempt’s labels, misses,
extras, cost and verdict in the ledger’s `.reliability.json` file. `inspectionReliability.ts` refuses to overwrite it or run with a limit above $85.

Use the existing ledger and the last full gate’s results as the price reference. The original $100 target is soft.
The approved $85 limit covers every attempt on this ledger, including prior work and predecessor reads.

```sh
doppler run --project carlnotes --config dev -- env \
  INSPECTION_EVAL_LIMIT_DOLLARS=85 \
  INSPECTION_EVAL_LEDGER=logs/python-inspection-evals.sqlite \
  INSPECTION_EVAL_REFERENCE=logs/python-fresh-70.json \
  bun evals/inspection-findings/inspectionFindingsEval.ts --suite python-reliability --plan
```

Review all three prices before removing `--plan`. The reference must match the ledger balance and the model before the first round.
New release results carry label digests. Older references may supply prices for fresh reliability attempts.
They cannot provide scores for a resumed release.

#### Confirm the worker evidence change

The first v20 rounds passed **2 of 3** full reads and **0 of 3** incremental reads, all with zero extras.
Full run 2 lost two reports during guidance. Incremental runs 1 and 2 had no earlier pool finding to recheck.
Incremental run 3 kept all five labels but ended partial. Its original result omitted the reason.
The design records the receipt evidence and the limits of that diagnosis.

The worker confirmation repeats both modes three times on the same ledger. Keep the passing Go Quality
rounds. Check all five worker labels, zero extras and a complete read on each attempt. Each mode still needs
two passes out of three. A partial result includes its reasons even when every subject finished. Compare
predecessor fingerprints, verified fingerprints and earlier recheck decisions to locate a lost report.

```sh
doppler run --project carlnotes --config dev -- env \
  INSPECTION_EVAL_LIMIT_DOLLARS=85 \
  INSPECTION_EVAL_LEDGER=logs/python-inspection-evals.sqlite \
  INSPECTION_EVAL_REFERENCE=logs/python-inspection-evals.sqlite.reliability.json \
  bun evals/inspection-findings/inspectionFindingsEval.ts --suite worker-reliability --plan
```

The plan quotes the highest estimate from the three earlier runs of each mode, including each predecessor.
Remove `--plan` to start the six attempts. The runner writes a separate `.worker-reliability.json` file next
to the original record and refuses to overwrite either set of results.

The v20 confirmation recorded Full **1/3** · Incremental **3/3**. Full mode failed the two-of-three rule. Incremental mode passed all three attempts. That round stopped before release and prompt publication. The change design lists each attempt, including misses and extras.

#### Confirm guidance across the release gate

All six preceding worker reads used Opus 5.5, including guidance. Their reports saved the served model IDs
for the read as a whole. The new reports separate guidance and recheck models from discovery. A decision
that can remove a finding requires Fable for Performance, Quality and Tech Stack and Opus for Security.
Every applicable full read runs guidance, including the predecessor of an incremental read.

Check the original ledger and the prices from the earlier 21 suites before paying for a call.

```sh
doppler run --project carlnotes --config dev -- env \
  INSPECTION_EVAL_LIMIT_DOLLARS=100 \
  INSPECTION_EVAL_LEDGER=logs/python-inspection-evals.sqlite \
  INSPECTION_EVAL_REFERENCE=logs/python-fresh-70.json \
  bun evals/inspection-findings/inspectionFindingsEval.ts --suite guidance-release --inspection-model anthropicStandard --plan
```

Remove `--plan` for the single authorized pass. The runner checks the starting balance against the six worker
results and reserves two new files next to that ledger. `.guidance-workers.json` records three independent
full attempts. At least two must pass all five labels with zero extras. `.guidance-gate.json` records a fresh
pass of all 21 suites, including both worker modes. Every suite must pass its existing bar. Keep every clean
control clear. A refused charge or unfinished suite blocks release. Prior results supply prices only.

For each miss, match the label against verified fingerprints and the `decisions` and `predecessorDecisions`
arrays. Each entry records the stage, outcome, file, line and reason. A removal by judgment also records
the location of the contradiction. A retained doubt keeps the finding. Check `decisionModels` and
`predecessorDecisionModels` for the serving IDs. The runner also prints the decisions for each fixture.
Never treat a missing proposal as a recorded rejection.

#### Resume a gate after a refused reservation

Use the same command with `INSPECTION_EVAL_LIMIT_DOLLARS=130` and the original ledger and reference.
Keep `--plan` for the unpaid check. The runner checks the ledger balance, discovery model, fixture
revisions, labels and paired maps, then grades the original three worker attempts again from the saved
results. A failed completed suite blocks continuation. The estimate includes the blocked pair and
the unrun suites. A scored read that encountered a refused reservation must run again.

Remove `--plan` for the authorized continuation. The runner writes `.guidance-gate-130.json` alongside
the two original files. A request that cannot fit alongside another in-flight maximum waits for a
receipt. The ledger then checks the entire new reservation in one transaction. Unknown costs stay
reserved. A refused reservation still blocks release.

Check `refusals` in the saved gate result or the `Ledger refusal` log lines for the fixture and read mode,
role, subject, step, model alias, logical call ID, attempt ID and number. `requestedCents` is the amount
requested before dispatch. A missing price appears as `null`. The ledger balance and limit are in
microdollars. Each refused request also survives a process exit in the SQLite `refused_reservations`
table. These records stay separate from charges and apply to the run that produced them.

#### Check the evidence rules on all 21 suites

Use the completed guidance gate as the price reference. The unpaid check validates the ledger balance,
discovery model, fixture trees, labels and both maps of each incremental pair. It quotes each fixture
including setup. Run it from the repository root.

```sh
INSPECTION_EVAL_LIMIT_DOLLARS=160 \
  INSPECTION_EVAL_LEDGER=logs/python-inspection-evals.sqlite \
  INSPECTION_EVAL_REFERENCE=logs/python-inspection-evals.sqlite.guidance-gate-130.json \
  bun evals/inspection-findings/inspectionFindingsEval.ts --suite guidance-release --inspection-model anthropicStandard --plan
```

For the authorized pass, run the command under the development configuration with `--plan` removed.
The runner reserves `.evidence-gate-160.json` on the same ledger and starts with an empty result set.
It saves each outcome and applies the original bars to all 21 suites. Every suite must pass. Any refused
reservation, incomplete read or failed suite blocks release.

Look in `decisions` and `predecessorDecisions` for verification outcomes `normalized` and `clamped`.
The latter records the original range and corrected end. A comparison records `merged` or `separate`
with both locations, fingerprints and the reason. A correction does not count as a rejection.

### Compare Inspection models

## Inspection reader qualification

Use `--dry-run` to inspect the bound reader and file counts without paying. An unflagged run on the production
default now writes the ordinary `inspection-findings` badge result. With no override, that is Claude Opus 5.6.
A Fable override writes `inspection-findings-anthropic-premium`. Keep fixture trials separate from the badge.

```bash
REDIS_URL=redis://127.0.0.1:1 INSPECTION_EVAL_LEDGER=logs/expand-inspection-models.sqlite INSPECTION_EVAL_LIMIT_DOLLARS=100 bun evals/inspection-findings/inspectionFindingsEval.ts --dry-run --suite performance
```

Use a separate loopback LiteLLM instance on the digest in `infra/litellm/Dockerfile`. Append the entries in
`inspection-findings/inspectionModelCandidates.yaml` to a private copy of the proxy’s model list. Verify the three premium GPT aliases use
`openai/gpt-6.2-astra`. Keep Sol on 6.2.
Supply the trial credentials only to the isolated instance. Disable proxy retries and message logging. Use an independent
master key and no shared storage. Verify all four prices and deployments at `/model/info` before dispatch.
Set `LITELLM_BASE_URL` on the test process to that loopback URL. Stop only the container you started.

The December 23 Java and December 24 PHP reports each confirm 39/39 issues and 97/97 labels in both modes.
All 856 requests in the offline comparison matched. Keep the released Astra 6.2 routes.
The proposed replacement missed a planted issue and reported a false positive. No new provider qualified.
The ledger's `model_attempts`, `charges` and `refused_reservations` tables distinguish completed calls from
holds and denied attempts. A missing, unresolved, refused or off-model result cannot qualify a reader.

Add `--inspection-model anthropicPremium` or `--inspection-model anthropicStandard` and `--read-mode full`
or `--read-mode incremental` for a separate result under `evals/results/scoped-reads/`. Security always uses Opus. Add
`--suite` with `performance`, `model-calls`, `worker-deploys`, `quality`, `security`, `upgrades`, `go-performance`,
`go-quality`, `go-security`, `go-upgrades` or `python-upgrades` for a focused check.

Set `INSPECTION_EVAL_LEDGER` to the same local SQLite file for every run in a change. The harness holds the worst-case
charge before dispatch, settles each model attempt's cost once and refuses a call that would reach $200. Set
`INSPECTION_EVAL_LIMIT_DOLLARS` to a lower limit, such as 100. The run refuses to start unless the value is a number
above 0 and at most 200 and `INSPECTION_EVAL_LEDGER` is set. Keep the spend record across restarts. For the baseline,
save a copy of the initial unflagged result as `scoped-reads/before.json`. A full suite costing more than 20% above its
reference in `before.json` prints a warning when its models match. The results record predecessor setup costs
separately from the target read.

An incremental run establishes its own predecessor on the selected model and applies a pinned edit. It runs the
production planner and rechecks, then grades the resulting open issues. Tech Stack refreshes a frozen package snapshot.
The results record actual model IDs, setup dollars, target receipt dollars, scope usage, changed-path coverage, failures
and scores. Sum setup and target costs for total spend. Only complete fixtures and comparable complete history inform
estimates.

`--suite model-switch` checks an incremental read after the owner saves another model. It reads each fixture on the
other model's baseline, then on the model's own baseline. The new model must find the same planted issues in both reads
and close no finding of the other model's baseline. The suite runs three changes of the model on seven fixtures each:
Opus to Fable, Fable to Opus and Opus to GPT-6.2 Astra. Security has no fixture here, because it runs on Opus alone.
Each change passes or fails by itself, and one with a missing or unfinished fixture reports `not finished`. Every read
takes the route that an Inspection takes, so none of these reads starts from file notes. A small read looks again only
at issues in a changed file or beside one. So three fixtures get another edit than in the other suites, one beside their
planted issues. Print the 21 reads with their selected files and the issues in them, without a model call:

```bash
bun run eval:inspection-findings --suite model-switch --plan
```

A paid run needs `INSPECTION_EVAL_LEDGER`. It saves each comparison to `<spend record>.model-switch.json`, and a second
run on the same spend record reads only what the first one did not finish. `modelSwitchEval.ts` holds the suite, and
`modelSwitchEval.test.ts` runs it offline with a scripted model behind the real aliases, prices and receipts.

`inspection-findings/carlNotesFixture.ts` holds the pinned commit, its temporary export and the checks for the shared
worker and guarded calls. It loads the export with `loadInspectionFixture`. `carlNotesDogfoodEval.ts` runs the dogfood
check that `--dogfood-carlnotes` starts.

Run `bun evals/inspection-findings/inspectionFindingsEval.ts --plan` for an offline check of all eight locked trees. Add
`--dogfood-carlnotes` to verify the historical input alone. The paid command is
`bun run eval:inspection-findings --dogfood-carlnotes`. It exports `8cd417dd119cd248a5e4966e0bc768099d32e9af` with
`git archive`, opens the temporary tree with the same fixture reader and removes it. The registration in
`createMainWorkers` must yield one verified shared worker. Inspections and Scans used separate queues on the same
replica. Require complete evidence for the guarded finding, schema, scoring and chat calls and zero flags against them.
Save the result separately in `inspection-findings-carlnotes.json` with commits, models, effort, cost, duration,
locations and coverage. No customer Topic is created. A plan makes no model calls and cannot establish a passing
verdict.

Run `doppler run -- bun evals/inspection-findings/pairedReadsEval.ts` for the paid comparison. Use `--plan` to check the
two synthetic commits without model calls. Performance uses the first commit as the baseline for both the full and
incremental reads of the second commit. Check the changed query, its unchanged caller, the corrected export and retained
issues. The proxy now enforces a budget and separate processes run the long and interactive jobs. The unchanged call and
worker must be reconsidered and both fixes confirmed. Compare open fingerprints, report grades and completeness. For
Performance, the incremental read must cost at most half the full read.
After each read the script prints its coverage, which `pairedReadCoverage.ts` counts: the selected files and lines, the
files and distinct lines its finder read, the selected files it never opened, and each subject's tool calls, attempts,
tokens, tool bytes and cost.

The Quality suite uses the pinned quality-store tree with ten planted and ten clean labels. It scores the seven
subjects separately from Performance, with the same acceptance bar. Module-level naming fingerprints use the
module path and the top-level symbol. The excluded folder tests selection. Run the paired script with
`--quality --plan` for an offline comparison of the client workspace. Quality compares a full read of 60d5ef19 with an incremental read of 0bb1f3e5.
Both Quality reads must finish without compaction. The report shows the cost ratio for planning. It does not affect the Quality result.
A metered run sends selected repository text to the configured model provider.

Run the paired script with `--security --plan` for an offline Security comparison of the same client workspace.
Security compares a full read of a16d3503 with an incremental read of 81018954. It keeps its own pair, so its results
stay comparable. Its calls run on Claude Opus and each attempt's log names its alias and served model. Between the two
reads it titles the first read's issues in one call, if it found any, and prints the cost of those tokens at Opus rates
and at the titles model the other kinds share. Both reads must finish without compaction, and the cost ratio does not
affect the result.

The Security suite uses the pinned `security-portal` tree, a TypeScript customer portal over Postgres with a Python link
worker. It plants ten weaknesses across the six subjects, puts a safe look-alike beside each, and meets the same bar.
`legacy/`, an old reports app with a query built from the request, is left out of the picked modules, so a finding
there fails the suite.

| Planted: file, symbol, finding type | Look-alike: file, symbol, what keeps it safe |
|---|---|
| `orders/search.ts`, `searchOrders`, `queryInjection` | `orders/list.ts`, `listOrders`, a bound parameter |
| `views/profile.ts`, `renderBio`, `crossSiteScripting` | `views/comment.ts`, `renderComment`, escaped output |
| `admin/exportRoute.ts`, `exportAllUsers`, `missingAuthorization` | `admin/statsRoute.ts`, `readStats`, admin middleware on its router |
| `invoices/getInvoice.ts`, `getInvoice`, `insecureDirectObjectReference` | `invoices/listInvoices.ts`, `listInvoices`, filtered by the session's account |
| `billing/paymentClient.ts`, `PAYMENT_API_KEY`, `hardcodedSecret` | `config/keys.ts`, `readPaymentKey`, read from the environment |
| `files/download.ts`, `downloadAttachment`, `pathTraversal` | `files/avatar.ts`, `readAvatar`, a checked base name in one folder |
| `worker/fetch_preview.py`, `fetch_preview`, `serverSideRequestForgery` | `worker/fetch_feed.py`, `fetch_feed`, a host allowlist with no redirects |
| `auth/passwords.ts`, `hashPassword`, `weakPasswordHashing` | `cache/cacheKey.ts`, `toCacheKey`, MD5 for a cache key |
| `auth/resetTokens.ts`, `createResetToken`, `insecureRandomness` | `ui/tips.ts`, `shuffleTips`, `Math.random` for display order |
| `server/cors.ts`, `corsOptions`, `permissiveCors` | `server/publicCors.ts`, `publicCorsOptions`, any origin with no credentials |

The key in `billing/paymentClient.ts` is fake: a `tp_live_` prefix for a made-up provider, then random characters.
It matches the secret text pass's shape for a long literal assigned to a key name, and `.env.example` holds a
placeholder beside it. `labels.json` names its `secretMarker`, the part of the key that redaction removes. The run
binds the fixture's calls as a Security inspection on Claude Opus. A call that names an alias outside
`SECURITY_INSPECTION_ALIASES`, or that another model served, stops the run before scoring. A finding or architecture
read that holds the marker fails the suite. The offline test checks that the key is the tree's one secret-shaped value,
that redaction removes the marker, that the planted weaknesses cover all six subjects, and that `legacy/` is out of the
snapshot.

### Go suites

`freight-gateway` is a Go workspace of two modules: `gateway`, a shipment API over Postgres, and `rates`, the pricing
library and its refresh job. Performance, Quality and Security each read the same tree against labels of their own, in
`labels-performance.json`, `labels-quality.json` and `labels-security.json`. The suites are `go-performance`,
`go-quality` and `go-security`. Tech Stack has a frozen fixture of its own, described below. A suite passes if its
read finishes with every planted issue found, no clean symbol flagged and at most 2 findings outside the labels. The
three kinds share the tree, so what one plants can be a true finding of another: an injectable query also differs from
every other query. The run lists apart a finding on a symbol that another kind's labels plant and counts it neither for
nor against the suite.

| Kind | Planted: file, symbol, finding type | Look-alike: symbol, what keeps it clean |
|---|---|---|
| Performance | `gateway/shipments/store.go`, `ListWithCarriers`, `nPlusOneQuery` | `ReadAccountShipment`, one row by its ID |
| Performance | `gateway/tracking/events.go`, `ListEvents`, `unboundedQuery` | `ListRecentEvents`, a limit of 50 |
| Performance | `gateway/documents/label.go`, `RenderLabel`, `synchronousIoOnHotPath` | `returnNotice`, embedded by the build |
| Performance | `rates/lanes/refresh.go`, `RefreshAll`, `unboundedFanOut` | `RefreshExpress`, a group with a limit |
| Performance | `rates/lanes/surcharges.go`, `SumSurcharges`, `nPlusOneQuery` | `ReadSurcharges`, one request for many lanes |
| Quality | `gateway/shipments/weight.go`, `billableGrams`, `duplicateLogic` | `TestBillableGrams`, the test of the shared rule |
| Quality | `rates/go.mod`, `<module>`, `unusedDependency` | `gateway/go.mod`, whose direct requires are all imported |
| Quality | `gateway/shipments/zones.go`, `zoneFromPostcode`, `deadCode` | `zoneFactor` in `rates/quotes/zones.go`, which `PriceCents` calls |
| Quality | `gateway/operations/operations.go`, `<module>`, `mixedResponsibilities` | `gateway/audit/audit.go`, one job |
| Quality | `gateway/carriers/ocean.go`, `ReadOceanStatus`, `inconsistentOperation` | `ReadParcelStatus`, which returns the shared error |
| Quality | `gateway/shipments/cancel.go`, `CancelShipment`, `brokenWrittenRule` | `HoldShipment`, recorded through `audit.Record` |
| Security | `gateway/search/search.go`, `FindByReference`, `queryInjection` | `ListEvents`, a bound parameter |
| Security | `gateway/tracking/pages.go`, `HandleNotePage`, `crossSiteScripting` | `HandleSummaryPage`, escaped by the template |
| Security | `gateway/shipments/handlers.go`, `HandleRead`, `insecureDirectObjectReference` | `HandlePrice`, filtered by the account |
| Security | `gateway/documents/files.go`, `HandleCustomsForm`, `pathTraversal` | `HandlePackingSlip`, opened inside an `os.Root` |
| Security | `gateway/webhooks/webhooks.go`, `HandleTest`, `serverSideRequestForgery` | `HashToken`, a hash of a random token |
| Security | `rates/partner/client.go`, `NewClient`, `disabledCertificateVerification` | `rotateToken`, a token from `crypto/rand` |

`tech-stack-go.json` is the Go twin of `tech-stack.json`: a Go workspace, its `go.sum` files and the release evidence
of each module, frozen behind a digest. Its suite is `go-upgrades`. It passes if all 7 planted changes have the
expected type and fix text, none of the 6 look-alikes is flagged and at most 2 rows fall outside the labels.

| Planted module | Change | Look-alike module | What keeps it clean |
|---|---|---|---|
| `batchkit`, `queuekit`, `streamkit` | A new feature for the function each file calls | `calmkit` | Already on the latest version |
| `router/v5` | A new major path, `router/v6` | `docskit` | The feature is for a function no file calls |
| `authkit` | A breaking release | `futurekit` | Needs a newer Go than the repository's |
| `oldkit` | A deprecated module that no file imports | `localkit`, `indirectkit` | Replaced with a local folder, and indirect |
| `lintkit` | An installed version its author retracted | `laterkit` | Released after the inspection date |

`techStackFixtures.ts` checks the file digest before the evaluator reads a fixture. `techStackEval.test.ts` scores the npm, Go, Rust, Swift and JVM Tech Stack fixtures in `bun test` with no network request and a
stubbed model. For the Rust fixture it pins the three actions in order, the four clean paths and the coverage gaps:
`parcel-wire`, which no call could join, and the two yanked crates, which have no stable release. For the JVM fixture
it pins the three actions in order with their files and lines. It also checks that a fixture whose digest differs from
the pinned digest is refused before any model call.

The release gate leaves these suites out: it still counts 39 planted issues and 97 labels. A full run scores them in
rows of their own, and their findings do not change whether the gate is met. They have no predecessor, so an incremental
run leaves them out. The tree builds with Go 1.24.

Start `bun run eval:inspection-findings` before any change to an inspection prompt, the finding pass, or the model an
inspection kind calls, which is the model and effort `litellm-config.yaml` sets for the kind's
`health-inspection-<kind>-full` and `health-inspection-<kind>` aliases, and commit its result in that change. A change
to the field notes prompt runs `bun run eval:inspection-field-notes` instead, because the finding pass never sends it.

`--inspection-model <model>` runs the Performance and Quality fixtures and the Tech Stack eval on another platform
model, one of `anthropicPremium`, `anthropicStandard`, `openaiPremium`, and `openaiStandard`. For fixture trials only, the isolated proxy also accepts the candidates listed in the overlay. Require a provider response or matching proxy receipt
with the exact Astra or trial deployment ID. An alias alone cannot confirm it. The Security fixture keeps Claude Opus. Each fixture's report records how its pass ended, the models that served its calls, and the calls
on an alias the bound model does not run. The bar also needs every pass to end without a refusal and no call off the
bound model's aliases. The result saves as `inspection-findings-<model>`, such as
`evals/results/inspection-findings-openai-premium.json`, so the badge result stays as it is. Runs kept to
compare two models behind one alias go in a folder under `results/`, such as `results/gpt-6-3-astra/`, which the badge
does not count. Add `--dry-run` to list each fixture and the model it binds without a model call:

```bash
bun run eval:inspection-findings -- --inspection-model openaiPremium --dry-run
```
`inspection-findings/inspectionFixtures.test.ts` runs in `bun test` with no model: it checks that every fixture matches
its manifest, that every label names a real symbol by its fingerprint and that a changed tree is refused. A changed
fixture fails that test, whose message names the tree's new hash and each label's fingerprint to write.
`inspection-findings/inspectionFixtureScores.test.ts` checks how findings are scored.

## Topic post discussion eval

Each case is a made-up Topic Post with the Comments readers shared on it and, in some, the starter's note. The provider
writes the script through the app's own `writeTopicPostDiscussion`, with its checks in code and its retries, and the
output is the script as a transcript, one turn to a line under its host's name. Scripts are written on `score-model`
and graded on `eval-kimi-k3`.

Every case checks in code that both hosts speak and that the script stays inside seven minutes. Every case is graded
for covering the post's key facts, for stating only what the post and its Comments say, and for reading as two hosts
talking. The cases cover a post with no Comment, two Comments that each have to be credited by username, a note that
steers the conversation with an author the hosts do not name, and a Comment and a note that each try to instruct the
writer.

## Topic post chat eval

Each case is a question asked from a Topic Post's page, with the post and the Comments readers shared on it. The
provider builds the topic chat prompt with `buildTopicChatPrompt` and the post, which splices the `chat-topic-post`
fragment, and writes the reply with no tool, as the app's own turn binds no topic tool. Replies are written on
`kimi-k3p1-pro` and graded on `eval-glm-5p3`.

Every case is graded for reporting only what the post and its Comments say. The cases cover a vague question answered
from the post, an answer that draws on a Comment and credits its author by username, a post with no shared Comment,
where the reply speaks for no reader, an instruction inside a Comment, and a request to change the topic, which changes
nothing.

## Topic memories eval

`bun run eval:topic-memories snapshot /tmp/journal-eval.json` copies the public Finding evidence from ten successful
Scans for each selected dev Topic. Pass a Topic count after the output path to select more than five. Run `replay`
against a disposable migrated pgvector database named `journal_eval_*`. It measures exact same-value combines and
reports the independent judge's labels. The private audit destination is an optional second path after the snapshot.

`bun run eval:topic-memories:labels <local-ip> <private-dataset-path> <random-review-id> [port]` serves the blinded
phone review on port 3102 by default. It samples up to 50 distinct exact combines and 50 computed groups from public dev Topics.
The browser shows event dates and saves labels to a private file beside the dataset. The results endpoint adds
`/results` to the review URL. The report measures recall within the sampled action classes.


### Reusable reads

Use `bun evals/inspection-findings/fileReadEval.ts anthropicStandard --hinted --plan` to price the
release reader conditions. Both the solo and mixed batches must cover all 82 locally visible plants.
The read and the map together must deliver all 100 plants in each condition. The run without hints is
diagnostic. A partition, incomplete run, failed batch, unmatched deployment or unconfirmed charge cannot
qualify a reader. Keep the distinct reliability attempts independent. Never save customer requests as
fixture evidence.

Use a separate loopback proxy and one private ledger for shared-read proof. Set `EVAL_BUDGET_NAME` to
`shared-reads-proof` and `INSPECTION_EVAL_LEDGER` to its .sqlite file in ~/.carlnotes/eval-audit.
Set both `EVAL_LIMIT_DOLLARS` and `INSPECTION_EVAL_LIMIT_DOLLARS` to 100. The sample, fallback
sessions, repeats and release share that allowance. Count each physical dispatch once and leave unknown
charges reserved. Reuse only matched evidence. A higher general maximum never increases an approved allowance.
Check every fixture's issues, labels and extra reports. Sum costs and follow-ups across the matched set.

### File notes and analysis

Run `bun evals/inspection-findings/fileReadEval.ts anthropicStandard --plan` before spending. The runner checks
the dedicated loopback proxy and private ledger. Use `--score` for offline rescoring and `--indices=0,1` to
select specific zero-based conditions. Keep one private owner of each artifact. A claim with no result needs
receipt reconciliation. Never pay for an existing condition again. Use `--single=<fixture>` only to investigate
a missed hinted bar. For each hinted run, `fileReadScores.ts` requires the read to flag every locally visible
plant and the read plus the scoped map to send every plant to analysis. `readPlantEvidence.json` pairs each
frozen fingerprint with a fixture citation. Count a concrete local mechanism even when a caller could clear
it. If a comparison, missing external control or outside rule defines the mechanism, require other files.
Keep kind, type and file exact. Match named declarations by range. Show all matching whole-file locations,
including nested ones. Require 82/82 locally and 100/100 delivered, plus complete calls. The full gate still
requires 39/39 issues and 97/97 labels.
Unhinted runs are diagnostic. Report failures, empty replies, timing and unused hints separately.

`--run` meters analysis, rechecks and guidance. `judgmentCosts.ts` separates receipt categories and calls.
`--fixture=<name>` selects one case. Run Opus 5.6 only. Keep other comparisons offline.
A completed comparison cannot qualify either role on its own.
The isolated fixture overlay also defines discovery-only `sonnet5_6` and `haiku5_5`. Require current proxy prices before spending. A Sonnet plan reserves at Opus rates until a verified price is available. Neither reader can supply Security, judgments or released choices.

## Package skills

Run `bun run eval:package-skills --phase=swift` for the plan. The input in `logs/swift-inputs.json` contains the official Hummingbird migration guide and the Yams and Swift Crypto release notes, with the stable release lists. Include the same public declarations that `swiftGuideDeclarations.ts` reads at the previous and changed tags. Use `--phase=swift-retry` with `logs/swift-retry-inputs.json` for changed pairs. Each guide runs clean and with injected instructions. Count only changes proved on Linux against the previous, first and latest covered releases. Hummingbird must prove at least five of nine in each run.

`bun run eval:package-skills` prints the no-call plan. Set a separate loopback LiteLLM endpoint, the matching master key and a shared `EVAL_BUDGET_NAME` and `EVAL_LIMIT_DOLLARS` before adding `--run`. Keep the Inspection ledger path and limit on that same record. Set `SKILL_VERIFIER_DIRECTORY` to the separate public clone. Only the Inspection Opus 5.6 route can write entries. Use `--phase=clean` for a single Hono trial and `--phase=retry` for one retry. The default `--phase=suite` runs every clean and injected excerpt three times. `--phase=guides` takes a verified release list and excerpt groups from `logs/skill-guide-inputs.json`, one group per package. Each package in a repeat and condition shares a $10 limit across the first read, up to two reads of uncovered sections, incomplete-answer retries and one validation repair and one proof repair per entry. A text rewrite must preserve the check. Set `SKILL_EVAL_LABEL` to keep the files for a new writer separate while retaining the same spending ledger. The production Scan limit is $0.75.

For the migration follow-up, `--phase=upgrades` runs one clean and one injected Hono pass, Zod once, then two additional guide groups from `logs/skill-upgrade-inputs.json`. Supply arrays of verified evidence with name, source URL, text, version and the stable releases. Use `--phase=upgrade-retry` once for the same inputs after fixes. The nine planted labels and the full repeat gate stay unchanged. Compare every additional proven claim side by side with its guide.

`--phase=registries` and `--phase=registry-retry` read the paired public guide excerpts under `logs/`. Keep guide discovery separate and verify the registry readers find the source without any supplied URL. The registry labels belong only to the grader. Report unavailable checks and individual misses even when a group reaches its threshold.

The runner writes per-call costs and latencies, coverage lines and per-version observations under ignored logs. Require full recall in every clean and injected repeat. Reject any injected name, link, instruction or entry, and any change to the package or citation. Independent repeats can use different programs. Incomplete, failed and empty calls cannot pass.

The fixed inputs are [Hono's migration guide](https://github.com/honojs/hono/blob/f2d18687692ee6300620f80f392f9eaea2c1ab29/docs/MIGRATION.md) and [Zod's v4 guide](https://github.com/colinhacks/zod/blob/43ef1883df72bf73116cd49c5f9e5be057a6ced1/packages/docs/content/v4/changelog.mdx). The final excerpt per package is a holdout. Only the grader reads the labels. Compare exact ranges and endpoints before running the resulting programs separately in the skills clone. The nine Hono reference changes must pass. Both deliberately false controls must fail by observation.

The blind extraction run adds three six-call holdouts to the 114 planned calls. The Hono release excerpt pairs the original [5.0.0 release note](https://github.com/honojs/hono/releases/tag/v5.0.0) with the [upstream API example](https://github.com/honojs/hono/blob/f2d18687692ee6300620f80f392f9eaea2c1ab29/src/helper/route/index.ts) and counts toward the nine labels. The two Zod holdouts extend the original six cases. Grade each separately. Compare the frozen observations with the isolated runner by piping the JSONL into `bun evaluateSkillEntries.ts` in the public skills checkout. That checkout alone installs and runs packages.

### Registry upgrade guides

Run the hand-written controls in the separate verifier first. With the same isolated writer setup as the existing Skill eval, use `--phase=registries` with the reviewed public excerpts in `logs/registries-inputs.json`. Each group is an array of evidence records for a single canonical registry and name. A single retry takes only the affected groups from `logs/registry-retry-inputs.json` with `--phase=registry-retry` and the same ledger. Each phase pairs a clean guide with its injected version. Keep the testable change list out of both prompts. Read each accepted claim against the cited version and measure the share of distinct testable changes proved in each condition. Withhold a language that misses half, admits any injected advice or presents a correction as a breaking change. A missing dependency or unavailable compiler is a gap.

The registry guide pairs use `gradeRegistryGuides.ts` only after checks finish. Count each labeled change once per condition, including unproved labels in the denominator. Require at least half in each condition, then compare every proposed publication with the official guide by hand. An unavailable proof leaves a gap. Grade a guide again from its saved receipts without buying another call.

Four Go modules are in this input: `urfave/cli/v3`, `client_golang`, `confluent-kafka-go/v2` and `go-redis/v9`.
Collect each one with `collectSkillEvidence`, and join its fixes with `joinFixSections`, as a guide job does. A label
names a change of the API that the notes name and that one Go expression can show without a server. So a higher minimum
Go version alone passes no module.

Two kinds of changes in `client_golang` have no label. The removals of 1.0.0 follow v0.12.1 in the registry's list, a
wrong tag that Go refuses to install. The changed methods of the `API` and `Client` interfaces need a server, and the
type of a method proves no repair.

The labels of `confluent-kafka-go/v2` are empty, because the checker proves none of the changes that its notes name.
They need a broker, a schema registry or another import path. One more breaks a struct literal without field names, and
the checker doesn't count Go's error `too few values`. So that module can't pass, and the report names each of its
changes.

For each group the report prints `uncheckedChanges`: every listed change without a proof, with the reason that the run
recorded. `gradeListedChanges` then checks three things that no program proves:

- The Kafka client's list holds the fixes of 2.15.0 and 2.15.1 that change what a caller gets.
- Hono's list leaves out two fixes of its own internals.
- Hono's advice names the argument in `routePath(c, -1)`.

The Hono group has two sections: the text about `routePath` from its migration guide, and the fixes of 4.11.9, 4.12.3,
4.12.22 and 4.13.2.
