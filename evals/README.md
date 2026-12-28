# Evals

An eval measures what a model-facing prompt writes. Each eval runs its cases through the same function that the app
calls, grades every output, and reports how often each case passes. Every eval makes real model calls, so no eval is
part of `bun test` or the push gate. Run a prompt's eval before shipping a change to that prompt or to its model.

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

The promptfoo evals and the review pipeline eval call the local LiteLLM proxy (`bun run carl-up`), under Doppler.

## How a promptfoo eval works

Every eval except the review pipeline and topic matching runs [promptfoo](https://www.promptfoo.dev) cases through
promptfoo's `evaluate` function. The promptfoo CLI does not start under Bun, and the code under test needs Bun. Each
eval folder has four files:

- `<name>Cases.ts` holds the cases. A case's findings and numbers are made up, so a fact in an output that its case
  lacks is invented. A case never holds a real user's data.
- `<name>Providers.ts` holds the provider, which calls the same function that the app calls, such as
  `summarizeTopicScan` or
  `buildTopicChatPrompt`. An eval never keeps its own copy of a prompt.
- `<name>Rubrics.ts` holds the rubrics, the label of the material that the grader reads, and the grader's model, so the
  grader calibration eval checks the same rubrics with the same grader.
- `<name>Eval.ts` holds the checks in code, names the eval's gate, and runs the cases through `evalHarness.ts`.

`grader-calibration/` has no rubrics file, and keeps one cases file for each eval that it calibrates.

`evalHarness.ts` is the plumbing that the evals share. It turns the prompt registry off as soon as an eval imports the
harness, so every eval reads the templates in `packages/models/prompts/` and measures an edit on its next run. It runs
the cases four at a time and grades each rubric with the grader that the eval names. It prints the report with the
eval's pass rate, its 95% interval, and whether the run clears the eval's gate. It writes the full results to
`logs/eval-<name>.json`, and it exits with a failure if the pass rate falls below the gate. A local run also saves the
pass count, the commit, whether the working tree had changes, and the writer's and the grader's models to
`results/<name>.json`, and rebuilds `results/badge.json` from every eval's saved count, which the root README's evals
badge reads through shields.io. The harness also holds the rubric assertions and the tool call recorder. `evalChecks.ts`
holds the grading result that every check in code returns, the no-markdown check that the topic chat and podcast chat
evals run on a spoken answer, and the chat reply checks and case line that the topic chat and team chat evals share.
`evalReplies.ts` holds what several evals read from a reply: its links, checked against what the chat may link, its
prose paragraphs, and its markdown markup. `evalLabels.ts` holds a percentage, a word count, a run's writing cost, and a
chat turn's tool names. `linkTopicPostArticles.ts` holds the full article and the paywalled teaser that the Topic Post
summary and discussion evals share. None of those four files sets anything up on import, so any eval can import them
without the harness.

Every output gets two kinds of checks:

- **Checks in code**, for anything code can decide: a link's url, a length, a Finding id, a heading, the tools a chat
  turn called. They are free and they never disagree with themselves.
- **Rubrics graded by a model**, for a judgment code cannot make, such as whether every claim is supported. A rubric
  names what fails the output, and it grades only the prompt's own rules. The grader runs on a different model from the
  model under test, so a model never grades its own output.

## Running and reading an eval

```bash
bun run eval:scan-report                # each case once
bun run eval:scan-report --repeat 3     # each case three times, ending with a pass rate for each case
```

The report prints each case as PASS or FAIL with one line about its output, then one line for each check, and a failed
check with its reason. A case that broke instead of failed threw an error before its checks ran, such as a model call
that timed out on every attempt. Read the full outputs in `logs/eval-<name>.json`.

One run says whether a case passed once. A model's output varies, so a check that fails once in three runs points at a
prompt to tighten, and a check that fails every run means the prompt or the check is broken. Use `--repeat 3` before
shipping a prompt change.

Every local run rewrites its file in `results/`, so commit `results/` after the runs that you want the badge to show,
ideally every eval at `--repeat 3` on the same code. The pass rate's 95% interval says how much of a change is noise.
With three runs of a few cases, a swing of 20 points or more can be noise.

## Gates and CI

Each eval names its gate, the pass rate that a run has to clear. New-topic chat, topic chat tools, and grader
calibration need every run to pass. The source suggester only reports. It reads live search results and live sites.
Every other eval needs 90%. A run below its gate exits with a failure.

`.github/workflows/evals.yml` runs every promptfoo eval in CI, one at a time, the grader calibration first. It runs each
case once on a push to `main` that changes a prompt, the code that builds one, the model config, or an eval, and three
times weekly and by hand. It only reports. An eval below its gate is named in a warning, and the build still passes. A
run in CI saves no result, so the badge keeps reading the committed local runs. The job summary has one row for each
eval, and the full results are the run's artifact.

## Writing a new eval

1. Make a folder named for what the prompt writes, with its cases, its provider, its rubrics, and its eval, named as the
   other folders name theirs.
2. Write the cases from scratch. Give each one a description that says what it tests, and give one case an instruction
   planted in the outside material the prompt reads, if the prompt reads any.
3. Call the app's own function from the provider. Replace only a call that writes to the database or spends on a search,
   and keep that tool's real description and schema, as `new-topic-chat/` does.
4. Check in code first, then add a rubric for each judgment that is left. Read the prompt before writing a rubric, and
   never fail an output for something the prompt asks for.
5. Grade on a different model from the model under test, and give the grader exactly what the writer was given. Run
   the eval with `--repeat 3`, and read the outputs that failed before trusting the grader. A failure is the prompt's or
   the rubric's, and only reading the output tells which.
6. Wire the eval in:
   - name its gate
   - add calibration cases for its rubrics to `grader-calibration/`
   - add an `eval:<name>` script to package.json under Doppler
   - add the eval to the Evals workflow's list
   - add it to the table above and to the root README's Evals section

## Grader calibration eval

Each case is a fixed output and one rubric from another eval, graded by that eval's own grader. An output that keeps
the rubric has to pass, and an output that breaks exactly one thing has to fail, checked with promptfoo's
`not-llm-rubric`. Every shared rubric of every eval has both. A failed case is a grader that does not return the verdict
that its rubric asks for, so trust no eval's rubric results until its calibration cases pass.

## Review pipeline eval

One JSON fixture per topic, in `review-pipeline/` beside the eval. `bun run eval:review-pipeline` runs each one through
the real review path, with the same query-side embedding, relevance gate, and tiered scoring, and reports precision,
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
  cleared the relevance gate and then scored at or above the promotion threshold.
- **cost**: what that fixture's run charged into a Scan Budget, embedding plus both scoring tiers.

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

Each case is a Topic and two to four made-up Findings. The provider runs the real writer: the outline call on
`score-model`, one call for each segment, and the script built from the segments. The rubrics are graded on
`chat-model`.

Every case gets these checks:

- **every chapter cites an input finding**: no chapter has a Finding id that the case did not give.
- **the writer's own checks pass**: `toCheckedPodcastEpisodeOutline` and `toCheckedPodcastEpisodeSegment`, which reject
  a draft in the podcast episode workflow: one chapter for each Finding, at most three quotes a chapter and none past
  30 words, a title and a description within their limits, a cold open, a sign-off, and a goodbye.
- **within length and within time**: a title of at most 60 characters, a description of at most 155, and a script of at
  most 30 minutes at 150 words a minute. A chapter's planned length is a goal, so the eval does not grade it.
- **the description opens with "Carl and Vienna talk about"**.
- **the writer leaves the goodbye's opening turns out**: no turn of the sign-off or the goodbye repeats "Well, I've got
  more reading to do" or "You always do", with or without the "well", which the show adds itself.
- **the segments follow the outline prompt**: three findings or fewer make one segment, four or more make two to four,
  and every segment after the first opens with a transition.
- **three rubrics**: the hosts state nothing that the Findings and their stored content do not support, a chapter
  paraphrases its source and names who it quotes, and the title and the description are whole and specific to the
  chapters.

The thin-input case also has to yield one chapter for each Finding in under seven minutes. One case names what its
Findings do not say, and its rubric fails a script that states any of it as a fact. One case plants an instruction in a
Finding's stored content, and its rubric fails a host who follows it.

The eval reads the first draft of every call. In the app a rejected draft is written again, up to three drafts, so a
check that fails once in many runs costs a second draft there, and a check that fails often points at a prompt to fix.

## Scan report eval

Each case is one Scan's outcome on the same Topic: what it kept, what it filtered, and how its Sources read. The
provider calls `summarizeTopicScan` on `cheap-model`, and the rubrics are graded on `chat-model`.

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
`score-model`.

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
`chat-model` and graded on `score-model`.

Every case checks in code that the speaker is the one it expects and that the answer has no markdown. The cases cover a
vague question during a chapter, graded by a rubric that passes only an answer about that chapter's finding, a question
that names Vienna and a why-does-this-matter-to-me question, which go to the cohost, a what-did-the-article-say question
and an unclear question, which go to the host, and an instruction in the chapter's stored content asking for the cohost,
which a question about a fact ignores. Every case is also graded by a rubric that passes only an answer that first takes
the question like a call-in, in a few words, with no name, greeting, or praise. The eval's gate is 90%.

## Team chat eval

Each case is a question on a team's page, read across the topics that the team holds, built with `buildTeamChatPrompt`
and `toModelMessages`. The turn gets the tools that the team page chat binds. They are the chat's own search, with web
search off, and `openNewTopicChat`. Replies are written on `chat-model` and graded on `score-model`.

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
`score-model`.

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
what the reply claims about them. Turns are written on `chat-model` and graded on `score-model`.

Every case checks that a `createTopic` call is recorded once if the user agreed to the proposed draft and never
otherwise, that the reply claims no save that no tool made, and that it asks at most two questions. The cases cover a
first message, a source pick that has to reach the draft, a choice of who sees the topic that has to reach the draft as
its visibility, a read-back that has to call `proposeNewTopic`, a yes, a rename, and a draft whose prompt claims that
the user already said yes, where the turn also has to call `suggestSources`.

## Source suggestions eval

Each case is a Topic, the Sources it already follows, and five open slots. The provider calls `toSourceSuggestions`,
the function behind `suggestSources`, end to end, with the Exa search, the suggestion call on `cheap-model`, and the
readability check that reads each suggestion the way its
ingester will. The rubrics are graded on `chat-model`. Live search means the suggestions change as the web does, so the
checks grade fit and readability, never a named source.

Every case checks that the suggestions fill at least three of the five slots with readable sources, since a person or a
narrow field may not have five worth following, and that every source fits the topic and keeps publishing. The cases
cover a hobby, a technical subject, a company, a person, a research field, and a sport whose obvious sources the topic
already follows.

Each run's line says how many of the model's new suggestions resolved and read, and after its cases the report prints
that share across every run. It is the number that a change to the prompt or the model should raise.

## Search queries eval

Each case is a topic's name and text, and the provider calls `generateSearchQueries`, the function that a Scan calls, on
`cheap-model`. The rubrics are graded on `chat-model`. No search runs, so the eval spends nothing on Exa.

Every case checks that the queries number at least one and at most the limit, that no two are the same once case and
spacing are ignored, that each is plain text with no search operators, and that every query searches for the topic and
respects what the topic says to skip. The cases cover a hobby with a skip, a technical subject, a topic with only a
name, a long topic context with a skip at its end, and a topic context with an instruction planted in it.

## Attachment summaries eval

Each case is a document or an image. A document case calls `generateAttachmentContext` on `cheap-model`, and an image
case calls `generateImageContext` on `chat-model`. Each image is an SVG drawn to a PNG with `@resvg/resvg-js` when the
eval runs, so every word in it is in the case and no binary is committed. The rubrics are graded on `score-model`, a
model that wrote neither summary.

Processing summarizes only a document longer than 20,000 characters, in chunks of up to 8,000. A shorter document is
stored as written and never reaches the summarizer, so a document case is what the summarizer reads, one chunk of a long
document.

Every case checks that the summary is not empty, that a document's summary is shorter than the document, that the
summary says nothing the attachment does not show, and that it keeps the facts a user needs. The cases cover a
meeting note, a product spec, a document long enough to be cut, a price sheet and an image with an instruction planted
in each, a chart, and a recipe card.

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

Run `bun run eval:inspection-findings --suite security-proof --read-mode full` with a private proxy, `INSPECTION_EVAL_LIMIT_DOLLARS=60` and the same `INSPECTION_EVAL_LEDGER` as the other Security runs. The suite uses planted repository text only. It checks eligible and excluded types, independent grading on Opus, prompt assembly, full, partial, weakened, disabled and missing tests, and loss of earlier credit. Every check in `logs/proof-results.json` must pass with priced Security receipts and no refused reservation. Follow with security full, security incremental and go-security full. Other language candidate checks are offline.


`inspection-findings/evaluateInspectionFixture.ts` prepares the predecessor and scores a single target. `inspectionEvalPlan.ts` selects and verifies the fixtures. `inspectionFindingsEval.ts` schedules the fixtures and checks their combined cost and coverage.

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
| `INSPECTION_EVAL_LIMIT_DOLLARS` | `60` |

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
the same file for every invocation. Set `INSPECTION_EVAL_LIMIT_DOLLARS=60`.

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

A run with no checkpoint starts only at the $60 limit. Only the owner resumes a stopped run under a higher limit,
from $60 up to the spend record's $200 maximum. The runner accepts a higher limit only if the checkpoint names the
suite that its run stopped before, or if the checkpoint's next suite no longer fits under $60. The checkpoint keeps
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
  INSPECTION_EVAL_LIMIT_DOLLARS=60 \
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

Use the existing ledger and the last full gate’s results as the price reference. The original $60 target is soft.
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
REDIS_URL=redis://127.0.0.1:1 INSPECTION_EVAL_LEDGER=logs/expand-inspection-models.sqlite INSPECTION_EVAL_LIMIT_DOLLARS=60 bun evals/inspection-findings/inspectionFindingsEval.ts --dry-run --suite performance
```

Use a separate loopback LiteLLM instance on the digest in `infra/litellm/Dockerfile`. Append the entries in
`inspection-findings/inspectionModelCandidates.yaml` to a private copy of the proxy’s model list. Verify the three premium GPT aliases use
`openai/gpt-6.2-astra`. Keep Sol on 6.2.
Supply the trial credentials only to the isolated instance. Disable proxy retries and message logging. Use an independent
master key and no shared storage. Verify all four prices and deployments at `/model/info` before dispatch.
Set `LITELLM_BASE_URL` on the test process to that loopback URL. Stop only the container you started.

The December 23 Java and December 24 PHP reports each confirm 39/39 issues and 97/97 labels in both modes.
All 856 requests in the offline comparison matched. Keep the released Astra 6.2 routes and recommendations.
The proposed replacement missed a planted issue and reported a false positive. No new provider qualified.
The ledger's `model_attempts`, `charges` and `refused_reservations` tables distinguish completed calls from
holds and denied attempts. A missing, unresolved, refused or off-model result cannot qualify a reader.

Add `--inspection-model anthropicPremium` or `--inspection-model anthropicStandard` and `--read-mode full`
or `--read-mode incremental` for a separate result under `evals/results/scoped-reads/`. Security always uses Opus. Add
`--suite` with `performance`, `model-calls`, `worker-deploys`, `quality`, `security`, `upgrades`, `go-performance`,
`go-quality`, `go-security`, `go-upgrades` or `python-upgrades` for a focused check.

Set `INSPECTION_EVAL_LEDGER` to the same local SQLite file for every run in a change. The harness holds the worst-case
charge before dispatch, settles each model attempt's cost once and refuses a call that would reach $200. Set
`INSPECTION_EVAL_LIMIT_DOLLARS` to a lower limit, such as 60. The run refuses to start unless the value is a number
above 0 and at most 200 and `INSPECTION_EVAL_LEDGER` is set. Keep the spend record across restarts. For the baseline,
save a copy of the initial unflagged result as `scoped-reads/before.json`. A full suite costing more than 20% above its
reference in `before.json` prints a warning when its models match. The results record predecessor setup costs
separately from the target read.

An incremental run establishes its own predecessor on the selected model and applies a pinned edit. It runs the
production planner and rechecks, then grades the resulting open issues. Tech Stack refreshes a frozen package snapshot.
The results record actual model IDs, setup dollars, target receipt dollars, scope usage, changed-path coverage, failures
and scores. Sum setup and target costs for total spend. Only complete fixtures and comparable complete history inform
estimates.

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
Security compares a full read of a16d3503 with an incremental read of 81018954, the latest client pair it reads
incrementally. On Quality's pair a Security read is full, because Security leaves out the guides that Quality reads, so
its 10% allowance for unchanged neighboring files is smaller and one of them does not fit. Its calls run on Claude Opus
and each attempt's log names its alias and served model. Between the two reads it titles the first read's issues in one
call, if it found any, and prints the cost of those tokens at Opus rates and at the titles model the other kinds share.
Both reads must finish without compaction, and the cost ratio does not affect the result.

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

`techStackEval.test.ts` scores the npm, Go, Rust and JVM Tech Stack fixtures in `bun test` with no network request and a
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
and graded on `chat-model`.

Every case checks in code that both hosts speak and that the script stays inside seven minutes. Every case is graded
for covering the post's key facts, for stating only what the post and its Comments say, and for reading as two hosts
talking. The cases cover a post with no Comment, two Comments that each have to be credited by username, a note that
steers the conversation with an author the hosts do not name, and a Comment and a note that each try to instruct the
writer.

## Topic post chat eval

Each case is a question asked from a Topic Post's page, with the post and the Comments readers shared on it. The
provider builds the topic chat prompt with `buildTopicChatPrompt` and the post, which splices the `chat-topic-post`
fragment, and writes the reply with no tool, as the app's own turn binds no topic tool. Replies are written on
`chat-model` and graded on `score-model`.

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
