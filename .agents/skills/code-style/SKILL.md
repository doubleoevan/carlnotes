---
name: code-style
description: >
  TypeScript, JavaScript and Rust readability rules. Use when writing,
  editing, reviewing, or refactoring ANY TypeScript, JavaScript, JSX, or Rust
  code: every new function, every fix, every generated file, even one-line
  changes.
  Covers mandatory comment groups, comment voice, top-down file order,
  when to split long files and functions, names that make sense when read
  alone, canonical file and folder names, import paths, early returns,
  object parameters, and type modeling. If code is being produced or changed,
  this skill applies.
---

# Code Style

This codebase is read by one human. Optimize every line for the reader.

Mechanical rules (curly braces, formatting, import order, complexity limits) live
in `biome.json` and CI, not here. For Rust they live in `rustfmt.toml`, the
crate's lints and CI. This file holds only the judgment rules a linter cannot
check. Every rule applies to Rust too, and rule 20 maps the ones whose form
differs.

### 1. Comment every logical group — the prime rule

Put a single lowercase, imperative `//` line above each logical group of two or more statements.
Skim the comments in order and check that each one describes what the next group does.

Edit hooks run `bash scripts/check-edits.sh` on changed files. Preflight and CI check every `.ts` file.
Run `bash scripts/check-comment-groups.sh --all` to check the repository locally. The counter rejects more
than eight consecutive uncommented statement lines and exempts `.tsx` files. Two distinct actions still need
separate comments even when they fit in eight lines.

- Use one line per group. Never put a group comment at the end of a statement.
- No blank line between the comment and its group; one blank line before the next group starts.
- Write short plain sentences, lowercase, for a reader who did not write the code. Two short sentences separated by a period beat one clause-chained line.
- Never use a semicolon in a comment. Use a colon only right before a short list of literal values ("the source kind: rss, reddit, youtube").
- No dense parentheticals and no unexplained shorthand. Spell it out: "without time zone", never "(no tz)".
- Keep the why when it is not obvious from the code. Describe the action in one line.
- A comment must be true. Verify it against the code it describes before writing it, and fix it when the code changes.
- Name what the group does, not how.
- A reader must be able to skim only the comments and understand the full flow of the file.
- Never record how the code got here. No "every caller", no "this used to", no note on what was tried or ruled out. A comment describes the code as it is now.
- JSX section comments use `{/* section name */}`.

Self-check before finishing any edit: scan the diff. Any group of two or more
statements without a comment above it fails this rule.

    // parse the request body
    const topicRequestBody: unknown = await request.json()
    const parseTopicResult = topicSchema.safeParse(topicRequestBody)

    // reject invalid input
    if (!parseTopicResult.success) {
      return Response.json({ error: 'Invalid input' }, { status: 400 })
    }

    // write the record to the database
    const { error: insertTopicError } = await database
      .from('topics')
      .insert(parseTopicResult.data)
    if (insertTopicError) {
      return Response.json({ error: 'Database error' }, { status: 500 })
    }

    return Response.json({ success: true })

**Imperative voice.** A `//` comment names the action the group performs. Lead
with a bare verb: no `-s` ending, no `-ing` ending, no subject, no "this".

    // wrong — narrates the code instead of naming the action
    // parses the request body
    // parsing of the request body
    // this parses the request body

    // right
    // parse the request body

A group that declares instead of acting — a type, a schema field, a constant, a
config object — has no action to name. State the fact instead.

    // right — a constant declaration, so a plain statement
    // the source kinds carl can scan
    export const sourceKinds = ['web', 'rss', 'youtube'] as const

JSDoc runs the other way: third person, never imperative. See rule 11.

**Wording.** Two short sentences beat one clause-chained line.

    // wrong — clause-chained, the reader has to decode it
    // lifecycle status; running until it succeeds or fails, with the failure reason if it fails

    // right — two plain sentences
    // the scan status. running until it succeeds or fails, and error holds the failure reason

### 2. A comment earns its place

A comment says what the code is. Anything that argues for it, describes what it
is not, or narrates what happens elsewhere is cut. All three read as filler, and
all three drift as soon as the code around them moves.

**The trailing justification.** An action followed by "since" or "because" is a
fact plus an argument for the fact. Keep the fact.

    // wrong — the clause defends the line above it
    // reject deletes from anyone but the topic owner, since the team never owned the topic

    // right
    // reject deletes from anyone but the topic owner

**Defining by what it is not.** Say what the code does.

    // wrong
    // use the tooltip as the button's accessible name, since the icon has no text of its own

    // right
    // use the tooltip as the button's accessible name

**Downstream narrative.** A comment stops at the file it lives in. What some
other module does with the value belongs to that module, which is free to change
without anyone thinking to come back here.

    // wrong — an api file describing the ui
    // include role and plan in the session so the ui can render the admin link

    // right
    // include role and plan in the session

Keep a constraint the code cannot show: an external system's behavior, an
ordering the compiler will not enforce, an api that destroys its input. State it
as a plain sentence beside the action, never as a defense of it.

    // wrong — the constraint arrives as an argument
    // open LISTEN on the direct connection string, since neon's connection
    // pooler does not deliver notifications to a listener

    // right — the action, then the constraint that makes it the only option
    // open LISTEN on the direct connection string. neon's connection pooler
    // drops notifications to a listener

### 3. Top-down file order

The file reads like a newspaper: headline first, details after. The exported
or public function comes first; helpers follow below it in call order.

    // wrong — reader scrolls past plumbing to find the point of the file
    function normalizeTitle(raw: string) { ... }
    function scoreArticle(article: Article) { ... }
    export function rankArticles(articles: Article[]): Article[] { ... }

    // right — the point of the file first, helpers in the order they are called
    export function rankArticles(articles: Article[]): Article[] { ... }
    function normalizeTitle(raw: string) { ... }
    function scoreArticle(article: Article) { ... }

### 4. Split a file logically when it gets too long

When a file grows too long to follow in one read, split it along its logical
lines. Readability decides, not how many callers the moved code has: a piece
with one caller moves just as readily as a piece with three.

- **Too long** is roughly 400 lines, or sooner when the file holds a second
  concern. A file that is one list by design, such as a schema, a contract file,
  or a route table, stays whole.
- **Split by concern.** A second topic living inside a file moves into a module
  named for that topic, next to the rest of its domain: podcast code inside the
  scorer moves to the podcast folder, and podcast search data inside the site's
  search file moves beside the other podcast code.
- **A new module holds a whole concern.** No one-function-per-file, and no
  barrel files (`index.ts` re-exports).
- **Watch the import graph.** Never move code into a module that would drag a
  heavy dependency into a light file's imports. Leave that piece where its
  dependencies already are.
- State why each new file exists in the change description, and update the docs
  that list the module's files in the same change.

### 5. Screen-sized functions

A function should fit on one screen, roughly 40 lines. When it grows past
that, split it at its comment groups into named helpers, each one step of the
flow, so the function reads as the list of its steps. A helper stays in the
same file unless it belongs to another concern, and then it moves with that
concern under rule 4.

### 6. Early returns, nesting limit of 2

Handle failure and edge cases first with guard clauses, then write the happy
path flat. More than two levels of nesting means restructure.

    // wrong — the happy path is buried three levels deep
    if (user) {
      if (user.isActive) {
        if (subscription) {
          return renderFeed(subscription)
        }
      }
    }

    // right — guards first, happy path flat
    if (!user) {
      return null
    }
    if (!user.isActive) {
      return null
    }
    if (!subscription) {
      return null
    }
    return renderFeed(subscription)

### 7. Named intermediates over clever chains

No chained pipeline past two steps, no nested ternaries, no dense
destructuring tricks. Each meaningful step gets a named variable, and the
names document the transformation. Boring over clever: clever is what someone
decodes at 3am.

    // wrong — one unreadable expression
    const top = articles.filter((a) => a.score > cutoff).sort((a, b) => b.score - a.score).slice(0, limit).map(toFeedItem)

    // right — each step named, the flow reads top to bottom
    // keep only articles above the relevance cutoff
    const relevantArticles = articles.filter((article) => article.score > relevanceCutoff)

    // rank best-first and limit to the feed size
    const rankedArticles = relevantArticles.sort(
      (firstArticle, secondArticle) => secondArticle.score - firstArticle.score,
    )
    const topArticles = rankedArticles.slice(0, feedItemLimit)

    // shape the items for the feed
    const feedItems = topArticles.map(toFeedItem)

### 8. No abbreviations in variable names

Write the full word, always.

    // wrong
    const res = await fetch(...)
    const err = error

    // right
    const topicResponse = await fetch(...)
    const fetchTopicError = ...

Exceptions that are clearer than the spelled-out version: `url`, `id`, `api`,
`html`, `css`, `sdk`, `ai`. Common substitutions: `btn` → `button`, `val` → `value`,
`cb` → `callback`, `tmp` → a descriptive name for what it actually holds.

### 9. Boolean prefix

Boolean variables and props are prefixed with `is`, `has`, `can`, `should`,
or `will`. Examples: `isActive`, `isLoading`, `hasError`, `canSubmit`,
`shouldRetry`, `willExpire`.

### 10. Name the noun, in full

A name says what the value is, with the domain noun spelled out. Nothing is
inferred from the surrounding code, the file name, or the function it sits in.

**The test: read the name alone.** Look at the name with the rest of the file
covered. If it does not say what the value represents, add the missing noun.
Stop adding words once it does. This holds for every name: variables,
parameters, callback arguments, destructured fields, props, and state.

- **Never an adjective or a participle alone.** `existing`, `removed`, `added`,
  `bound`, `written`, `isPassing` name a state without the thing in that state.
  Name the thing: `existingUser`, `removeTopicSourceResult`, `writtenChunks`,
  `isTestPassing`.
- **Never a generic noun.** `result`, `data`, `value`, `item`, `calls`, `binding`
  say nothing the type did not. Name what it holds: `toolCalls`,
  `newTopicToolBinding`, `reportPayload`.
- **A call's result is named after the call.** `const addTopicSourceResult =
  await addTopicSource(...)`, never `const added` or `const result`.
- **A count says count.** `failureCount`, `readyTopicSourceCount`, never
  `failures` or `ready`.
- **A role word names its subject.** `report`, `summary`, `latest`, `first`,
  `current` say what part a value plays, but not what it belongs to. Add the
  subject: a role noun comes after it, as in `scanReport` and `topicSummary`,
  and a position word comes before it, as in `latestScan` and `firstFinding`.
- **A compound keeps the whole domain noun.** `topicSource` never `source`,
  `topicDraft` never `draft`, and every compound follows: `xTopicSourceId` never
  `xSourceId`, `toTopicSourceLabel` never `toSourceLabel`. The one exception is a
  key the codebase already ships in a contract or a table.
- **Qualify AI models, payers and findings.** Use `aiModel` and `AiModel` for
  a general AI model. Keep the domain noun in `inspectionModel`,
  `inspectionPayer` and `inspectionFinding`, including in callback arguments
  and compound names such as `expectedInspectionPayer`. Follow domain-model
  for the distinction between a Topic's Finding and an Inspection Finding.
  Keep SDK and published keys at the boundary, as in `{ model: aiModel }`.
- **The loop index `i` is canonical.** It is the one short name that stays.

  // wrong
  const removed = await removeSource({ userId, topicId, sourceId })
  let failures = 0
  const report = scan.report
  const latest = scans.at(-1)
  for (const source of draft.sources) { ... }

  // right
  const removeTopicSourceResult = await removeTopicSource({ userId, topicId, sourceId })
  let failureCount = 0
  const scanReport = scan.report
  const latestScan = scans.at(-1)
  for (const topicSource of topicDraft.sources) { ... }

Self-check before finishing any edit: scan the diff and read each new name
alone. Rename every one that fails the test before showing the change.

### 11. JSDoc for exported functions

Double-star `/** */` block above every exported function, always in the
three-line form: `/**` on its own line, one description line, `*/` on its own
line. Never collapse it onto one line. Describe what it does, not how.

**Third person, not imperative** — the inverse of rule 1. A `//` comment names
an action the reader follows down the file. A JSDoc block describes a function
that already exists. Start with a capitalized verb that takes the `-s`, and end
with a period.

    // wrong — imperative, reads like a step in a procedure
    /**
     * Score an article against the reader profile.
     */

    // wrong — no verb, so the reader learns nothing the name did not say
    /**
     * Article scoring.
     */

    // wrong — collapsed onto one line
    /** Scores an article against the reader profile. */

    // right
    /**
     * Scores an article against the reader profile.
     */
    export function scoreArticle(article: Article, profile: ReaderProfile): number { ... }

The two voices side by side:

| Comment | Voice | Example |
| --- | --- | --- |
| `//` | imperative, lowercase, no period | `// parse the request body` |
| `/** */` | third person, capitalized, period | `* Parses the request body.` |

### 12. Discriminated unions

When a type has a status or kind field and other fields that only apply to
certain variants, model each variant as its own union member. Never use
optional fields to paper over structural differences.

    // never — error is optional but only meaningful on failure
    interface FetchResult {
      status: 'success' | 'failed'
      articles?: Article[]
      error?: unknown
    }

    // always — each variant has only what it owns
    type FetchResult =
      | { status: 'success'; articles: Article[] }
      | { status: 'failed'; error: unknown }

### 13. Branded types

Use branded types for semantically distinct strings that TypeScript would
otherwise treat as interchangeable. Apply the brand at the validation
boundary (a Zod transform is the cleanest place) so it flows through
naturally.

    type UserId = string & { readonly _brand: 'UserId' }
    const userIdSchema = z.string().uuid().transform((userId) => userId as UserId)

Good candidates: entity IDs, validated emails, tokens. Poor candidates:
strings used immediately in one place and never mixed with other string
types.

### 14. Alias imports over deep relatives

Use the project's path alias (`@/` unless the project defines otherwise) for
any import that climbs two or more parent directories. Same-folder `./` and a
single `../` are fine. Never include `.ts`/`.tsx` extensions in import
specifiers.

    // wrong — the reader counts dots to locate the file
    import { cn } from "../../lib/utils.ts"

    // right — the alias reads as an absolute address
    import { cn } from "@/lib/utils"

### 15. Explicit return types

Every named function declares its return type. The annotation is the
contract: a body edit can't silently change what callers receive, and the
reader never has to infer. Inline callbacks (event handlers, `.map`
lambdas) may stay inferred.

Relaxed in `.tsx` and `.jsx` files: components leave the return inferred,
since an annotation only restates that the thing renders. Hooks and plain
helpers in those files still declare a return type, because their return
value is not visible from the signature.

    // wrong — the contract lives in the body
    export async function runScan(scan: Scan) { ... }

    // right — the contract lives in the signature
    export async function runScan(scan: Scan): Promise<ScanResult> { ... }

    // fine in a .tsx file — the component renders, nothing to restate
    export function FeedItem({ finding }: FeedItemProps) { ... }

    // still typed in a .tsx file — the hook returns a value the reader can't see
    function useTopicFeed(topicId: TopicId): TopicFeedState { ... }

### 16. Object parameters over long signatures

Three or more parameters take a single options object. A positional call site is
a row of unlabeled values the reader has to match against the signature, and
every added parameter is a chance to break argument order.

Two parameters also take an object when they share a type or when either one is
a boolean. `store(userId, topicId)` is two strings a caller can swap with nothing
to catch it, and a bare `true` at a call site says nothing about what it turns on.

- Name the type after the function with an `Options` suffix.
- Destructure in the signature so the body reads the same as before.
- Required fields first, optional fields last.

Leave one or two parameters of distinct types positional, and leave inline
callbacks alone.

    // wrong — the call site is six values in a fixed order
    async function storeTopicChatAttachment(
      userId: string,
      topicId: string,
      chatTurnId: string | null,
      attachment: ChatAttachment,
      isAttachmentKept: boolean,
      litellmApiKey?: string,
    ): Promise<boolean> { ... }

    await storeTopicChatAttachment(userId, topicId, null, attachment, true, litellmApiKey)

    // right — every value arrives labeled
    interface StoreTopicChatAttachmentOptions {
      userId: UserId
      topicId: TopicId
      chatTurnId: ChatTurnId | null
      attachment: ChatAttachment
      isAttachmentKept: boolean
      litellmApiKey?: string
    }

    // store one attachment, and summarize it only when it is kept
    async function storeTopicChatAttachment({
      userId,
      topicId,
      chatTurnId,
      attachment,
      isAttachmentKept,
      litellmApiKey,
    }: StoreTopicChatAttachmentOptions): Promise<boolean> { ... }

    await storeTopicChatAttachment({
      userId,
      topicId,
      chatTurnId: null,
      attachment,
      isAttachmentKept: true,
      litellmApiKey,
    })

### 17. Ordinary words, and words already here

Two checks before naming anything or writing any comment.

**Prefer a word the codebase already uses.** Before introducing a term, search
for the concept. A second name for an existing thing costs every future reader a
translation step and splits every search.

    // wrong — the column, the enum, and the UI label all say frequency
    export const dailyCadences = ["daily", "weekdays"] as const

    // right — the word already in the codebase
    export const dailyFrequencies = ["daily", "weekdays"] as const

- `cadence` → **frequency**
- `curate` → **review**, the stage's own name
- `prune` → **filter**
- `harvest` → **find**, or **return** for a function's result
- `seam` → **boundary**, or just name the thing

**Among equally accurate options, use the common word.** A rare word makes the
reader parse vocabulary instead of reading the sentence.

- `carries` / `carrying` → **includes**, when one thing holds another
- `rather than` → **instead of**, for a choice between two
- `rides with` / `travels with` → **goes with**
- `disown` → **deny**

**Prefer platform wording when native is generic.** Use `platform` in identifiers,
comments, and docs. Name the target (`web`, `mobile`, `iOS`, or `Android`) when
that is clearer, and omit redundant qualifiers. Keep `native` when the technical
distinction matters: native modules, compiled builds, OS controls, or React
Native's animation driver. Preserve library and API names such as `React Native`,
`react-native`, `useNativeDriver`, and `nativeEvent`. Apply the preference by
meaning, without blanket replacement.

Accuracy beats both rules. When the swap changes the meaning, rewrite instead of
substituting.

    // wrong — "includes" says the limits are contents, not an attribute
    // the yearly interval includes the higher limits

    // right
    // the yearly interval has the higher limits
### 18. Keep it DRY

One piece of logic lives in one place. Anything duplicated is a candidate for
drying up, from the second copy on: extract it into a shared function and call
it from every place, in the same change. Two copies drift: a fix goes into one
and the other stays broken.

- Search before writing. A helper, a type, or a check a few files over is the
  one to reuse, never retyped.
- Put the shared function in the module that owns the concept, and export it
  from there.
- A type is shared the same way: a second hand-written copy of a type is a
  duplicate too.
- Code that only looks alike but means different things stays separate.

  // wrong — the same gate parsing in the topic client and the episode client
  const body = (await response.json().catch(() => null)) as GateBody | null
  if (body?.gatedVisibility !== "invite" && body?.gatedVisibility !== "private") { ... }

  // right — one reader in the topic client, called from both
  const topicGate = await readTopicGate(topicResponse)

### 19. Canonical file and folder names

File and folder names follow the idiomatic, canonical convention of the stack
before anything else. A reader who knows the framework should find every file
where they expect it, named the way they expect.

Priority, highest first:

1. **Names the tooling requires.** Framework-reserved files and folders are
   fixed: `app/`, `page.tsx`, `layout.tsx`, `route.ts`, `middleware.ts`,
   `package.json`, `tsconfig.json`. Never rename or wrap them.
2. **The ecosystem's canonical layout.** Use the structure and casing the
   framework's own docs and generators use: `src/`, `lib/`, `components/`,
   `hooks/`, `use-` prefixed hook files, `.test.ts` beside the file it tests.
3. **The codebase's existing convention**, for anything the first two leave open.
4. **Never invent a scheme.** No novel folder names, no private suffixes, no
   mixed casing in one folder.

- Name a file after the concern it holds, with the domain noun in full, the same
  as rule 10: `topic-source.ts`, never `ts.ts` or `helpers2.ts`.
- No grab-bag files or folders: `misc/`, `stuff.ts`, `common2/`.
- Plural folder for a collection (`components/`, `hooks/`), singular file for one
  concern (`podcast-search.ts`).

    // wrong — invented folder names and mixed casing
    src/Helpers/topicSourceUtils.ts
    src/misc/PodcastSearch.ts

    // right — the canonical layout, one casing
    src/lib/topic-source.ts
    src/podcast/podcast-search.ts

### 20. Rust

Rules 1 through 19 hold for Rust. Comment groups, comment voice, top-down
order, file and function size, early returns, named intermediates, full words,
whole domain nouns, plain words and DRY read exactly the same in a `.rs` file.
This rule maps the ones whose form changes.

**Comments.** `//` names the action of a group, imperative and lowercase, as in
rule 1. `///` documents every item, public or private: one line, third person,
capitalized, with a period, as in rule 11. `//!` at the top of a file says what
the module holds, in the same voice.

    //! Resolves Go module imports for the source reader.

    /// Resolves one import path to the file that declares it.
    fn resolve_go_import(import_path: &str, go_module: &GoModule) -> Option<PathBuf> {
        // look the path up under the module's own prefix first
        let local_path = go_module.to_local_path(import_path)?;
        ...
    }

**Names.** snake_case for values, functions and files, UpperCamelCase for types,
SCREAMING_SNAKE_CASE for constants, all with full words. Booleans keep the
prefix from rule 9: `is_active`, `has_error`. Closure parameters get names
too: `|topic_source|`, never `|x|`. The loop index `i` stays canonical.

**Types instead of unions and brands.** A rule 12 discriminated union is an
enum whose variants hold their own data, never a struct of `Option` fields. A
rule 13 branded type is a newtype, built at the validation boundary.

    // wrong — each field only means something for one kind of source
    struct TopicSource { kind: SourceKind, feed_url: Option<Url>, channel_id: Option<ChannelId> }

    // right — each variant holds what it owns
    enum TopicSource { Rss { feed_url: Url }, Youtube { channel_id: ChannelId } }

    /// Identifies one topic, kept apart from every other string.
    struct TopicId(String);

**Options structs.** Rule 16 holds: three or more parameters, two of one type,
or any boolean become one struct named after the function with an `Options`
suffix, destructured in the signature.

**Errors.** Return `Result` and pass failures up with `?`. A library module
defines its own error enum with `thiserror`. `anyhow` is only for the binary's
`main`. No `unwrap` or `expect` outside tests: say what failed instead.

**Explicit branches.** Rule 6 holds, and an `if` never shares a line with its
body. Write `let ... else` for an early return when a pattern must match.

    // reject a request with no paths
    let Some(first_path) = read_request.paths.first() else {
        return Err(ReadError::EmptyRequest);
    };

**Files and modules.** Rule 19 holds with Cargo's layout: `src/main.rs` or
`src/lib.rs`, one snake_case file per concern, `topic_source.rs` beside a
`topic_source/` folder instead of `mod.rs`, unit tests in a `#[cfg(test)] mod
tests` block at the bottom of the file, and integration tests in `tests/`.
Imports start from `crate::`, never a chain of `super::super::`.
