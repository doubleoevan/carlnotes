# Design

## Context

The story has five parts:

1. a public list of popular packages with a new major version and no CarlNotes Skill, where an admin makes a Skill from
   a Finding
2. a model switch that starts no full Inspection read
3. checks of a Go Skill that reach below a module's root
4. npm packages that a parent workspace declares
5. an Inspection that moves to another account with its report, its history and its first full read

Everything below was checked on main at `aeca30da`, and again at `527f737a` where main changed it. The lists and the 20
packages come from live sources on December 31, 2026.

### What main does today

- **Kinds are guessed.** `topics` has `inspection_kind` and `package_skill` and no column that says what a Topic is. 87
  files outside the tests read a Topic's package. A rough search finds 169 lines in 109 files that take a missing or
  present value of the two as an answer.
- **The findings limit works on scores.** `filterTopicFindings` ranks the Findings that nobody bookmarked, rated or
  commented on by `relevance_score` and removes those past the limit. A removed page leaves a row in
  `filtered_findings`.
- **The review reads every page a Topic holds again** once the Topic's Prompt, attachments or Topic Posts change.
- **Tech Stack reads all nine registries.** `skillPackageReleases.ts` has one switch from a registry to its reader. Each
  reader returns versions, dates and the flags for preview, yanked and deprecated.
- **Three Skills are published:** `hono`, `zod` and the Kafka client for Go.
- **A saved model removes the baseline** of an Inspection, so the next read is full.
- **A Go check sees only the root of a module,** and it refuses a composite literal.
- **An npm import asks the nearest `package.json` alone.** A lockfile counts only beside the workspace or in the
  repository's root.
- **Nothing changes the owner of a Topic.** An Inspection's owner is copied to four tables, and `inspections.owner_id`
  answers two questions: who paid, and whose Inspection it is.
- **An invite gives access and never ownership,** and anybody who holds its link can accept it.

## Goals / Non-Goals

**Goals:**

- The list holds 20 packages that many developers use, none with a Skill, and it is full whenever 20 qualify.
- A package that gets a Skill keeps its Finding and leaves its place to the next package.
- A Topic's kind is stored once, and what differs by kind is written down once.
- A model switch loses no finding, starts no full read and pays for no unchanged file.
- A Go Skill can prove a change in any package of its module, and its count names every listed change.
- A file of a nested workspace gets the version of the package that it really loads.
- A company takes over an Inspection with one tap and pays only for what changed since. Nobody else pays, and nobody
  else sees a protected finding.

**Non-Goals:**

- Skills that make themselves, and suggestions from customers' repositories.
- A renamed column, a change of the Inspections' schedule, and any new look beyond the menu items, the rows, the link
  and the names that the specs list.
- The endless answer loop of an Inspection's judgment, and new Skills that fill in hours. Both ship elsewhere and come
  in from main.
- A transfer of ordinary Topics, Skills and Releases. The code names a Topic, so that they can follow.

## Parts 1 and 2: Releases and the model switch

### 1. The database ties the kind to its details

Migration 0252 adds the enum `topic_kind` with `topic`, `inspection`, `skill` and `releases`, and the column
`topics.topic_kind`, not null with the default `topic`. It fills the column, then adds two checks and one index:

- `(topic_kind = 'inspection') = (inspection_kind is not null)`
- `(topic_kind = 'skill') = (package_skill is not null)`
- a unique index on `topic_kind` where it is `releases`

The release being replaced writes rows without a kind while the deploy runs. A trigger gives those rows the right one.
It acts only on an insert with the default kind and on an update that changes a detail and leaves the kind alone. A
write that names a wrong pair still fails the checks. The trigger goes away with the later drops.

*Rejected:* a generated column, because it can't express `releases`. Nullable until the next release, because the story
asks for a required column and every reader would need a fallback.

### 2. One definition per kind, and a test that finds guesses

`packages/contracts/enums.ts` lists the `topicKinds`, because the database's enums read from there.
`packages/contracts/topicKinds.ts` holds `TOPIC_KIND_DEFINITIONS` and `toTopicKind(topic)`. Contracts is the one package
that web, mobile, the API, the worker and MCP all import. A definition holds texts, an icon name that each app maps to
its Lucide icon, and what the kind can do:

| | Topic | Inspection | Skill | Releases |
|---|---|---|---|---|
| Runs | Scans | Inspections | Scans | Scans |
| Badge and icon | none | the kind's name | Skill, CpuAi | Releases, Rocket |
| Run button, while it runs | Brew | Inspect | Update, Carl is updating… | Update, Carl is updating… |
| Findings heading | Topic findings | Issues | New discoveries | New releases |
| Film on the Topic's page | Coffee Break cinema | Health Code film | Skill film | Releases film |
| Film on an episode's page | Coffee Break film | Health Code film | Skill film | Releases film |
| Podcast | Coffee Break podcast | Health Code podcast | Skill podcast | Releases podcast |
| Topic Posts heading | Open Mic 🎤 | Changelog 🚀 | Open Mic 🎤 | Changelog 🚀 |
| Notes title | Tasting notes | the kind's name and notes | Skill notes | Releases notes |
| Journal title | Topic Takeaways 🧠 | Inspection checklist | Release notes | Release notes |
| Can have a package | yes, which makes it a Skill | no | yes | no |
| Link under the name | none | How CarlNotes inspections work | the same | the same |
| Made by | anyone | anyone | admin | admin |
| Who rates a Finding | as today | as today | as today | admin |
| Fixed settings | none | as today | none | public, weekly, highest limit, one Source |
| Carries the explainer Topic Post | no | no | yes | yes |

`toTopicKind` is the only code that falls back to the two older fields, for an answer that the previous release wrote.
An unknown value reads as `topic`. The clean-up removes the helpers that this leaves unused, most of them in
`packages/core/lib/inspectionTopicPage.ts`, and keeps `inspectionKind` where code asks which Inspection a Topic runs.

A structure test beside `scripts/scheduleTerminology.test.ts` parses the TypeScript files. It fails on `inspectionKind`
or `packageSkill` in a condition, after `!`, in `Boolean()`, in a comparison with null, or in Drizzle's `isNull` and
`isNotNull`. A short list names the allowed places with a reason for each.

*Rejected:* `topicKind === "…"` in each component, because that trades one kind of scattered rule for another. The
definition in `packages/core`, because the API and the pipeline can't import it.

### 3. A Team stores the language of its Skills

`teams.skill_language` is a nullable, unique enum: typescript, vue, svelte, python, go, rust, java, kotlin, csharp, php,
ruby and swift. The migration fills it once by lower-case name. Twelve of today's thirteen Skills Teams match, "go
skills" and "c# skills" among them. "javascript skills" has no Topics and gets no language, because the story sends npm
packages to TypeScript Skills. After that no code compares a name. Whenever a Skill joins a Team, the language is stored
on that Team if no Team has it and the Team has none. That covers the form, a new Team with Topics, a Topic added to a
Team and a saved edit. The registry can't be the value, because npm serves three languages and Maven two.

*Rejected:* a table from language to Team, because one nullable column says the same.

### 4. The package is stored with the Finding

`findings.package_key` holds registry and name in the format of `skillPackageKey`, and `findings.package_version` holds
the version. `package_skills.name` has the same key and its Skill Topic's id. One function decides whether two keys name
the same package, and the choice, the findings limit and the popup all use it, so they can't disagree. The keys must be
equal. For Go it ignores the major at the end, `/v2` or gopkg.in's `.v2`, because each Go major has its own module path.
A name in another registry has another key, and a look-alike name never matches. The database compares with the same
pattern, and a test asks both about the same nine pairs.

*Rejected:* a join through the title or the address, which the story rules out. A jsonb value, because every read would
compare its parts.

### 5. Use is how many popular repositories name a package

A package's use is the number of the most starred public GitHub repositories of its registry's language whose own
manifest names it directly. One reader covers all nine registries. Each registry adds one entry: the search, the
manifest's file names and a parser. The live test read about 6,700 repositories:

| Registry | Read / naming packages | Most named | Named by, at place 100 |
|---|---|---|---|
| npm | 1,351 / 1,142 | typescript 681, eslint 610, prettier 461, vite 324 | 57 |
| PyPI | 500 / 345 | pytest 189, numpy 162, requests 149, pillow 127 | 21 |
| crates.io | 500 / 375 | serde 319, serde_json 295, clap 221, tokio 216 | 37 |
| Packagist | 500 / 415 | phpunit 290, phpstan 150, mockery 116, guzzle 82 | 13 |
| NuGet | 500 / 141 | Microsoft.NET.Test.Sdk 69, BenchmarkDotNet 52 | 12 |
| RubyGems | 400 / 287 | rake 132, rubocop 110, simplecov 97, rspec 81 | 15 |
| Go | 500 / 427 | testify 251, x/sys 203, x/net 199, uuid 168 | 31 |
| Maven | 1,000 / 739 | junit 286, kotlin-gradle-plugin 213, okhttp 148 | 30 |
| Swift | 1,000 / 198 | swift-argument-parser 43, swift-collections 22 | 2 |

"Most used" means the first 100 places of a registry that at least 10 of those repositories name. The 10 cuts Swift's
thin tail and nothing that would reach the list. No package is left out for its kind. Only the groups that Maven Central
doesn't hold, `androidx.*` and `com.google.android.*`, are not counted. The counts need about 134 requests to GitHub a
week. The app's token allows 5,000 an hour. If GitHub returns fewer than nine in ten of the repositories that a count
asks for, the count is not used.

*Rejected:*

- **The registries' own download counts.** npm, Go and Maven publish no usable list. The others are led by helpers that
  nobody names, such as `sebastian/*`, `block-buffer` and `rpds-py`. By downloads, `smallvec` and `ora` rank above
  TypeScript 7 and ESLint 10.
- **deps.dev,** which the story names. It counts dependents for npm, Cargo, Maven and PyPI alone. It has added none for
  new versions since December 14, 2026, and it stops serving the old counts on May 20, 2027.
- **ecosyste.ms.** Its terms forbid use by other applications without written consent, and its plans start at $200 a
  month.
- **A list kept in the repository,** because it goes stale and a person would choose what is popular.

### 6. The five rules in code

1. **Use:** decision 5.
2. **A new major version:** the first stable version of the newest major that is neither yanked, retracted nor
   deprecated. Below 1.0 the minor version counts. A version whose first number is the year of its release is no major,
   which leaves out `packaging`, `black`, `certifi`, `attrs` and `mysql-connector-j`. A package that reaches 26 in 2026
   by counting is told apart by the year of its version 25. `@types/node` 26 follows Node.js and still looks like a
   calendar, so it is missed. A Go major is another module path, so the reader tries the next `/vN`.
3. **The maker's notes,** in this order:
   - the release text of the version's tag, then the version's section in a changelog. The tag is tried in twelve
     spellings, the package's own names first and the bare version last. A bare tag counts only if the package's own
     manifest at that tag names this package and this version. A release that is over a week older than the version in
     the registry belongs to something else.
   - A text with at least 120 characters besides its links counts by itself. A shorter one counts through the first link
     that the maker wrote in it, cut to the version's section. That is how TypeScript 7 points at its announcement.
     GitHub's own links to comparisons and pull requests don't count. Neither does a link in a line about a single
     change, because the line repeats the title of a pull request and anybody can write that title.
   - If nothing longer exists, a short text counts from 40 characters on.
   - .NET has one page of breaking changes for each major version, and one constant names it.

   Of the 200 packages in the first 100 places with a new major version, 171 have notes. An address has one Finding, so
   a package whose notes are at a taken address goes on to its next notes.
4. **No Skill:** no public Skill Topic follows it. For a package that never had a Skill Topic here, the folders of
   carlnotes/skills decide. A folder's name comes from `toSkillSlug`, so it matches the registry too. The folder of a
   deleted Skill waits for the publisher's pull request to remove it, so it doesn't count: the story lets that Finding
   count again at once. The folders are read from the repository's public archive without a token, because the
   organization refuses a token that lasts longer than 366 days.
5. **Not turned down:** no Finding of the package with a thumbs-down for the same major version. A Finding that a person
   bookmarked, liked or commented on stays anyway, so its family takes no second place for that major version.

A family is what one repository releases in one registry with the same major version within 24 hours, named after the
most used package. "The same version" in the story is read as the same major, because helpers are often a patch apart.
The exact match missed `eslint` with `@eslint/js`. If a member has a Skill, the others stay only if the notes name one
of them by its registry name.

*Rejected:* `skillGuideDiscovery.ts` as the proof of rule 3, because it returns unverified guesses for npm. A release
with a near date, because a date proves nothing about the text.

### 7. One number orders the list

```
points = release date in years
         - log2(place x size of the largest registry / size of this registry) / 2
         - log2(max(1, majors in the last 12 months / 2))
         - floor(better packages of the same registry / 4)
```

In words: a year of age costs as much as a four times worse place. A place counts in proportion to its registry, so
place 3 in a registry with a tenth of the projects counts like place 30 in the largest one. A package with more than two
majors a year loses points, which keeps `uvicorn` and `golang.org/x/*` from changing the list every week. Every further
four packages of one registry rank as if a year older, so no registry fills the list. A package that is already on the
list gets 0.1 point, about five weeks, so that a small change of the counts does not swap two Findings every week.

The weight of the place is measured. In every registry the count falls with about the square root of the place: the
first package has 6 to 22 times the count of the hundredth.

**The size of a registry** is the number of public repositories in its languages that have at least 10 stars and a push
in the last 12 months. GitHub gives all nine numbers in one request:

| PyPI | npm | Maven | crates.io | Go | NuGet | Packagist | Swift | RubyGems |
|---|---|---|---|---|---|---|---|---|
| 203,605 | 190,998 | 47,650 | 47,158 | 39,930 | 27,859 | 21,643 | 13,492 | 8,326 |

If GitHub doesn't give the sizes, no registry's counts can be used, and the list stays as it is.

`relevance_score` stores `0.65 + points since 2020 / 100`, and never less than the 0.6 that Topic Memories need. The
number is absolute, so a Finding that a Skill keeps holds its order without an update.

| | Registry | Package | Age in months | Place | Named by | Points |
|---|---|---|---|---|---|---|
| 1 | npm | typescript 7.0.2 | 5.7 | 1 | 681 | 6.470 |
| 2 | PyPI | pillow 13.0.0 | 2.5 | 4 | 127 | 5.790 |
| 3 | npm | eslint 10.0.0 | 10.7 | 2 | 610 | 5.554 |
| 4 | npm | vitest 5.0.0 | 3.9 | 6 | 287 | 5.334 |
| 5 | PyPI | httpx 0.29.0 | 1.1 | 10 | 86 | 5.241 |
| 6 | PyPI | openai 3.0.0 | 4.6 | 8 | 94 | 5.112 |
| 7 | PyPI | ruff 0.17.0 | 2.7 | 5 | 122 | 5.025 |
| 8 | npm | lint-staged 17.0.0 | 7.8 | 7 | 262 | 4.894 |
| 9 | Packagist | phpunit/phpunit 13.0.0 | 10.7 | 1 | 290 | 4.483 |
| 10 | NuGet | Microsoft.Extensions.DependencyInjection 11.0.0, with the rest of .NET 11 | 1.6 | 4 | 49 | 4.424 |
| 11 | Swift | swiftlang/swift-syntax 604.0.0 | 3.5 | 3 | 19 | 3.955 |
| 12 | Packagist | guzzlehttp/guzzle 8.0.0 | 5.4 | 4 | 82 | 3.932 |
| 13 | NuGet | xunit.runner.visualstudio 4.0.0 | 4.5 | 7 | 44 | 3.782 |
| 14 | npm | rollup 5.0.0 | 0.4 | 24 | 147 | 3.621 |
| 15 | crates.io | itertools 0.16.0 | 0.6 | 26 | 105 | 3.543 |
| 16 | npm | @babel/core 8.0.0 | 6.5 | 14 | 172 | 3.506 |
| 17 | Swift | apple/swift-crypto 5.0.0 | 3.4 | 6 | 15 | 3.457 |
| 18 | crates.io | sha2 0.11.0 | 9.2 | 11 | 156 | 3.444 |
| 19 | RubyGems | simplecov 1.0.0 | 5.6 | 3 | 97 | 3.429 |
| 20 | crates.io | base64 0.23.0 | 5.3 | 18 | 140 | 3.417 |

Next in line are sass 2, Maven's central-publishing-maven-plugin 0.12, parking_lot 0.13, laravel/framework 13,
huggingface-hub 2, globals 17, NSubstitute 6, kotlinx-datetime 0.9, pandas 3 and mcp 2. Vite 8 would be on the list with
5.147 points, but Vite has a Skill Topic today. 200 packages in the first 100 places have a new major version from the
last 12 months, and at least 10 repositories name 182 of them. So today's list does not need 24 months.

**The run of January 1, 2027.** The built code read all nine live registries in 197 seconds and chose the same 20
packages. Only the order of five moved: httpx before Vitest, and swift-crypto before Rollup and Babel. Each of the 20
links opens a page of the maker about that version, and none of the packages has a Skill. Next in line are sass 2,
parking_lot 0.13, laravel/framework 13, huggingface-hub 2, `go.yaml.in/yaml/v4` 4, kotlinx-datetime 0.9, NUnit 5,
pandas 3, mcp 2 and mypy 2. The same evening a second run with the final counting rules took 199 seconds. It gave the
same 20 in the same order and the same next ten.

**Why the size counts.** Without it, a place in a small registry counts as much as one in a large registry. Ruby then
has four of the 20 places, three of them test helpers, and Babel, Rollup, Sass and pandas are outside the first 28. The
appendix shows both lists. A weight of a quarter in place of a half lets Laravel 13 and a Maven publishing plugin in and
puts Rollup and Babel out. A full weight compares plain numbers of users: npm and PyPI then take 15 of the 20 places.

**Checked by hand.** Developers of each language would know all 20. The weak spots are Swift's thin counts and .NET 11
under the name of its most used package. No Go and no Maven package is in the first 20: Go's candidates have no notes or
a low place, and Spring Boot 4 and JUnit 6 are 13 to 15 months old.

*Rejected:* a fixed number of places for each registry, because it would show weak packages in a quiet month. Two sort
keys, because the findings limit and the page both sort by one score. An hourly decay like a news site's, because it
needs an update of every row in every Scan.

### 8. One Source, made by the server

The Topic has one Source of the new kind `package_registries`. Its ingester is
`packages/pipeline/ingest/packageRegistries.ts`, with its helpers in `packages/pipeline/majorReleases/`. One Scan does
this, with no model:

1. Read the sizes of the registries and which packages have a Skill. Nothing can join or leave the list without both.
2. Count the direct uses, all registries at once.
3. Read the versions of the packages that pass the count, through the switch in `skillPackageReleases.ts`. The readers
   get a repository reader that reads nothing, so this step sends GitHub nothing except for Swift, whose registry it is.
4. Apply the rules and order the packages in one pure function, `chooseMajorReleases`.
5. Read the makers' notes in order until 30 packages have some. 20 are the places. 10 are spare and fill the place of a
   page that the safety check refuses. 30 is also how many pages a Scan scores today. If fewer than 20 packages of the
   last 12 months have notes, steps 4 and 5 run again for 24 months, with the notes that are already read.
6. Return the page's address, the title "<package> <version>" and the notes as the page's text. The text starts with the
   title, because a maker's notes don't always name the package.

The live run read all nine registries in 202 seconds and filled the 20 places and the 10 spare ones.

**Last good answer.** A registry that fails three times in a row is not asked again in that Scan, and nothing that it
returned before is used. Its packages stay on the list, with the version and score stored on their Findings. The same
holds for one package that can't be read. If GitHub gives no sizes or the folders of carlnotes/skills can't be read, the
list stays as it is and nothing joins. The Scan's record names what did not answer through `fallbackMode`, which exists
today. If nothing answers in the first Scan, the Source fails and the next Scan tries again.

**Time limits.** A registry has ten minutes and a package two. So neither a registry that hangs nor a Go module with
thousands of major versions uses up the 30 minutes of the Scan's stage. What is over its limit counts as not read. A
page on a maker's own site that can't be read concerns this one package, so it isn't one of the three failures in a row.

The kind is absent from the editable Source kinds, so no picker, suggestion, chat or MCP call can send it.

*Rejected:* a table or a stored file with the last answers, because the Findings hold them. A separate job, because the
story asks for an ordinary Scan. The Scan's stage allows 30 minutes, and reading 500 repositories took about one. The
live run before the hand-off measures the whole Scan.

### 9. The review takes the chosen pages and nothing else

Each chosen page carries its package, version and score from the ingester to the review.
`packages/pipeline/review/releasePageList.ts` holds the rules that differ. For this Topic the review:

- reads only chosen pages. A link from a comment never becomes a Finding, and a Finding that a Skill keeps is not
  reviewed again, so its note stays.
- lets them pass the relevance gate and skips the search for duplicates, because code already chose.
- stores the code's score in place of the model's, with no bonus for a custom Source.
- updates package, version and score on the present Findings before it starts.
- asks for a note only for a page that takes a place and needs one: the Topic has no Finding about this major version at
  the page's address, the Topic's context changed, or the maker changed the notes. In a week without any of these it
  calls no model and writes no recap.
- lets the next spare page step in if the safety check refuses a page. The refused page loses its Finding.
- makes a Finding new again if its address now explains the package's next major version: new note, date and Scan, and
  no rating. Bookmarks and comments stay.

At the end `filterTopicFindings` gets the addresses that take a place. Findings that are neither there nor exempt go
first, then its limit works as today. An empty list never empties the Topic.

A stored page belongs to every Topic that found it. The Source writes its title and notes again when they change, so
another Topic with the same page shows them too. So a maker who links somebody else's page renames it everywhere. That
stays, because the story wants the package and the version in the title, and only a package of the first 100 places of
its registry gets that far.

*Rejected:* letting the model score decide, because the story asks for code. Deleting the leftovers in the ingester,
because one place removes Findings today.

### 10. A Finding with a public Skill is exempt

`filterTopicFindings` spares bookmarked, rated and commented Findings today. The query gains one condition: a public
Skill Topic follows this Finding's package. Nothing else changes, so the Finding keeps score, note, date and reactions.
The ingester leaves the package out, so no later version adds a second Finding. The choice and the exemption ask the
same question, so a Finding is always one or the other: exempt, or ranked with the rest. If the Skill is deleted, the
next Scan ranks its Finding like any other. A Skill can't be private on main, because the form asks to clear the package
first.

Anybody's bookmark or comment keeps a Finding, as on every Topic and as the story says ("someone"). So strangers can
make the list longer than 20, and never shorter.

*Rejected:* a stored flag, because it could disagree with the Skill.

### 11. Only an admin rates here

Today every follower of a public Topic can rate its Findings, and one shared thumbs-down hides a Finding for all. On
this list a stranger could hide TypeScript for everybody. The definition says who may rate, and `canRateTopic` reads it.

*Rejected:* leaving it as it is. Storing who rated, because that adds a column for one Topic.

### 12. A note of one or two sentences

`summarize-resource.md` asks for three to six sentences today. It gets one optional trusted block. The block is empty
for every other Topic, so their prompt stays byte for byte the same. For a major version it holds a new fragment prompt,
`scan-review-major-release.md`: one or two sentences, what breaks and who is affected. The page's text goes through the
same untrusted fence as any other.

A page about a major version may have 30,000 characters in place of 8,000, and the Topic's context 8,000 in place of
32,000, so the reserved input stays the same. 13 of the 30 pages of the live run have longer notes than 8,000
characters. In guzzle 8 the removed parts start after 12,781 characters, and in Vite 8 after 20,211.

*Rejected:* asking for it in the Topic's description, because the description is public and sits inside the untrusted
fence.

### 13. The Topic is made with one tap

`POST /topics/releases` takes the time zone and an optional Team, creates the Topic through `createTopic` with the fixed
settings and returns it, or returns the one that exists. `GET /topics/releases` tells the admin menu whether it exists,
because the Topic lists show an admin only their own and followed Topics. The unique index settles two taps.

It starts as "Open Source Releases" with the tags "open source" and "releases", public, weekly on Wednesday at 09:00 in
the admin's time zone, with the podcast on. Day and time are those of a Topic that an agent creates.

Visibility, frequency, findings limit and Source stay fixed on every save. The Topic's kind names those settings and the
text of the refusal, and the save answers 409. The form hides those sections. Title, description, tags, image, podcast,
day and time stay open, as on a Skill. The Topic joins the admin's default Team, or the Team whose page the menu was
opened from.

### 14. The popup's Skill row

One query loads the Skills of all Findings of a page, with each Skill's latest episode and its latest episode with a
film. The answer gains `skill` on a Finding: id, name, kind, package, image and both episodes. Web and mobile share one
row, `FindingTopicRow`, for Skill and Topic, with the image, name and buttons that exist today. MCP results carry the
Skill's title, url and package.

The same field gives View Skill its address. That link stands at the far right of the Finding's row and of the title in
the info box, in the place of Make a Skill (decision 15).

The answer also gains `canMakeSkill`, true only for an admin while no Skill Topic follows the package, a private one
included. So neither client has a rule of its own.

### 15. Make a Skill

One shared component, `FindingSkillAction`, shows View Skill or Make a Skill at the far right of a Finding's row and of
the title in the info box. The button moves nothing under the title, so the source and the reactions keep their places.
On a phone a long title wraps beside it. Evan chose these places on the local copies.

Make a Skill asks first, because the press starts paid work. The dialog names the release and the most that the Skill's
guide costs, $10. `SKILL_GUIDE_BUDGET_DOLLARS` in `packages/contracts` holds that number for the job and the text. Both
apps pass their own confirmation to the shared button. A press on the row's button, in its dialog or in its form opens
no info box.

The hint of a row stays open while the pointer moves onto it. Without a change it covered the far right of the row
above, and a press there opened the wrong info box. The hint now lets the pointer through. Radix's wrapper around it
takes the pointer even if its content does not, so the rule is in `globals.css`, as for `popover-panel`.

`POST /topic-findings/:id/skill` returns the Skill that follows the package if there is one. Else it fills in the form's
values and calls `createTopic`, with the same checks. Whatever starts the guide of a new Skill made with the form starts
it here too, because both go through that one function. If two requests race, the lock on the package decides and the
loser returns the winner's Skill. The response is the Skill's id, or the values that the server has and the one missing
field. The client then opens `EditTopicModal` with them. The missing field has a red border and a note and takes the
focus. The form can still be saved without a Team, as today. If the popup closes before the response, nothing opens.

- **Title:** the maker's own spelling, such as ESLint and PHPUnit, then ": Releases & Upgrades". It comes from the
  repository's page on GitHub, the page of the package's folder and the release's notes. A spelling other than the
  registry's counts four times, because commands and file names use the registry's. A generic last part takes its scope
  or vendor, such as Babel and Laravel.
- **Prompt:** the text of the live Zod Skill as the versioned template `follow-package-releases`, with the name, the
  language and the package filled in.
- **Tags:** the package and the language. Go's tag is "golang", because "go" is a common word.
- **Sources:** the repository's `releases.atom` and the Finding's page.
- **Schedule:** weekly on Monday at 09:00 in the device's time zone, as the form starts.
- **Language:** from the registry. An npm package is Vue or Svelte if it depends on that framework and on no other, or
  if its name has that word. A Maven package is Kotlin if its coordinate has kotlin, kotlinx or ktx, or if its POM needs
  kotlinx-coroutines. The rule was right on all 23 npm packages and on 11 of the 12 Maven packages that I tried. The
  miss is Koin, which needs only the Kotlin standard library. It lands in Java Skills, and an admin can move it.

A new Skill starts at the highest findings value in the form today. The server's own default is still 10, so the kind's
definition sets it there too.

*Rejected:* a model that writes title and prompt, because the tap would wait and could fail. A new menu for one item.

### 16. One link under the name of Skills, Releases and Inspections

"How CarlNotes inspections work" stands right under the title row of a Skill, of Open Source Releases and of every
Inspection, with the launch icon. It opens the docs page about Inspections. Evan chose the words, the place and the
page, because a Skill is best understood through the Inspection that uses it. The label and the address are one
constant, `INSPECTIONS_EXPLAINER_LINK` in `packages/contracts`, and the kind's definition says which kinds show it. The
link is a plain anchor, so a crawler follows it. A press sends `visit_explainer_opened` with the kind.

The docs page starts with how an Inspection works, in steps with pictures (decision 42). It names no price and no score,
because both change.

`SkillTopicSection` still shows nothing before the first entry, and Open Source Releases has no such section. A
published Skill shows one line above its guide that says what the guide is for.

*Rejected:* a line and a link inside the Skill section. They stood there in the first copies, with a heading over
nothing on a new Skill and on Open Source Releases.

### 17. The explainer Topic Post

It shares our Topic Post about Inspections, which is not public yet. `EXPLAINER_ARTICLE` beside the link's constant
holds its path, and null until then. So nothing is published before somebody sets the path. Whoever sets it also links
the article on the docs page. A test fails if only one of the two is done.

One function in `packages/pipeline/topicPosts/` runs as a child workflow when a Scan of a Skill or of Open Source
Releases starts. That one place covers a new Skill from a Finding or the form, every Skill that exists, a retry and a
changed address. It publishes only if the address is a published Topic Post and the safety check read the page. An
address that the owner edits by hand goes back to the article at the next Scan. An image that the owner uploads stays.

`topics.explainer_topic_post_id` is the mark. Null means not yet published. An id without a row means that somebody
deleted the Topic Post, so nothing is published again. It has no foreign key, because a key would clear it.

The function writes the summary and takes the page's preview image. The code for stored previews and for the strict
image check sits in the API app today, out of the worker's reach. It moves to `packages/pipeline` and both apps use it.
No Discussion is recorded, no search engine is notified, and nobody gets a message.

The Topic Post shows on its Topic's page and at its own address. It stays out of the home page, the news, search,
profiles, Team pages, the sitemap and the Topic's review context. Every Skill carries the same article, so those pages
would fill with copies. In the review context it would make each Skill review all its pages again.

*Rejected:* a boolean on `topic_posts`, because it goes with the row. Publishing from the create route, because the Scan
has to do it for the other cases anyway. A drawn image, because each Skill would pay for one. A docs plugin that adds
the article's link by itself, because one test does the same with less code.

### 18. Unused schema leaves in two releases

Nothing on main reads or writes `resources.engagement`, `findings.viewer_count` and
`package_skills.next_release_check` by name. They can't go now: the release being replaced selects whole rows of the
three tables, and its inserts name every column. They leave the TypeScript schema, their `DROP` statements are taken out
of the generated migration, and the comparison of model and database accepts exactly their names. A later release drops
them with the trigger.

The table `topic_video_sections` stays as it is on main. Nothing has read it since November 12, 2026, but a drop deletes
its rows and needs an approval of its own. The later release can drop it with the columns.

*Rejected:* dropping them now, which breaks the previous release during the deploy.

### 19. The model is no reason for a full read

Each place that forces a full read or paid work on unchanged code after a switch, and what it becomes. Places 8 to 15
are not in the story. Place 15 came with a fix on main of December 31, and the browser run of January 1 found it.

| | Today | Becomes |
|---|---|---|
| 1 | `inspectionRepositoryModules.ts:76,186` `baselineAfterModelChange` removes the baseline on a save | Deleted. A save writes the model alone |
| 2 | `inspectionReadHistory.ts:326` decodes the state `modelChanged` | Removed. An already removed baseline reads as missing: one more full read, reason `baseline` |
| 3 | `inspectionReadHistory.ts:287` compares the alias, so every earlier finding is rechecked on paid calls | The comparison goes |
| 4 | `inspectionReadDecision.ts:207,267` gives the reason `model` | Removed. The other seven reasons stay |
| 5 | `inspectionReadEvidence.ts:237,239,315` passes both on | Removed. The alias stays as the read's own identity |
| 6 | `inspectionReadPreview.ts:300,312,348` and `estimateInspectionRead.ts:46` price a full read | Removed, so the price is that of the next read on the chosen model |
| 7 | `startInspection.ts:143,344` offers a read on an unchanged commit after a switch | Removed. Only Full is offered there |
| 8 | `inspectionStages.ts:407` stores the baseline only if the saved model still matches | It always stores it |
| 9 | `discoverInspectionFiles.ts` reads every file without a note of the new model, so a switch reads the whole repository again | On an incremental read, a file outside the selection that another model read last is left alone: no read, no judgment, and it counts as covered. `pathsByEarlierModel` in the stored evidence names those files. A file that the current model read last behaves as today. `estimateFileNotes.ts` counts the same files |
| 10 | `inspectionReadHistory.ts:396` stores the notes' version only if this read used notes | It carries the version and the earlier decisions on |
| 11 | `inspectionReadDecision.ts:259` asks for a full read after other workspaces were picked, unless the last read left file notes | Stays. The last read decides, whichever model reads next |
| 12 | `inspectionRepositoryLine.ts:72` "The inspection model changed." | Stays for reports that stored the reason |
| 13 | `inspectionSkillHistory.ts:18` puts owner, model and payer into the key of each finished Skill review | All three leave the key (the owner for part 5). A review that the previous release wrote is found by one of its former keys, which the rows of the Topic's own Inspections can still produce, so none is repeated. A later release drops the former keys |
| 14 | `inspectionExecution.ts:300` ends a running own-key read as soon as the customer selects another model | The running read asks for its own model on the same key. A replaced key still ends it |
| 15 | `inspectionReadDecision.ts:166` takes direct neighbors of any size only if this read uses file notes, so a small change after Opus is a full read on Fable | After a read with file notes every model takes them. The ordinary finder also gets the evidence that it needs, and none of it makes the read full |

*Kept:* the reader's identity in quotes, in past costs and in file notes, and the rule that a new Inspection doesn't
resume the half-finished attempt of another model.

*Effects:* a file that another model read last waits for a change or for the next full read before new reader rules
reach it. An open finding is checked again on the new model if its file, a direct neighbor or its evidence changed, as
it is today. File notes exist for Opus on the platform alone, and only after a full read on Opus. So after a full read
on Fable or GPT an incremental read on Opus uses the ordinary finder until Opus has read everything once. After Opus,
Fable and Opus again, the notes of the first read that still match are used.

*Eval:* `--suite model-switch` compares the read after a switch with the same model's read on its own baseline. It runs
offline with a scripted model too. That run showed that the eval's report counted Opus judgments as calls of a wrong
model outside the shared-read proof. The report now expects the judgments where a platform Inspection makes them.

*Rejected:* keeping the baseline and rechecking every finding on the new model, because rule 1 of the story forbids to
pay for unchanged files.

### 20. How the five promises are kept, and which test proves each

| Promise | How | Test |
|---|---|---|
| A package with a Skill never takes a place | `chooseMajorReleases` leaves out packages with a Skill Topic, a folder or a thumbs-down | `chooseMajorReleases.test.ts`, one case each |
| It never loses its Finding | The exemption by `package_key`, and no second review | `maxTopicFindings.test.ts`: 20 and five show 25. Integration: one Scan and ten more |
| The list is full | The choice comes before the cut, the window widens, ten are spare | 30 qualify, one gets a Skill and the next takes its place. 14 in 12 months, 26 in 24 |
| Many developers use every package | First 100 places, named by at least 10 repositories | Recorded answers of all nine registries, one live run and a check by hand |
| A switch loses no finding and starts no full read | The removed reasons of decision 19 | Decision, preview, start and publish for every kind and pair of models, and three evals |

## Part 3: Go Skills

Read on December 31, 2026, at `627d04e1` of `carlnotes/skills`. The rules for a check exist twice: in
`packages/pipeline/packageSkills/` and in the public checker. Both change together.

### 21. A check can name the part of the package that it uses

The checks `example` and `removed` get one optional field, `packagePart`. Without it a check means what it means today.
The part joins an entry's id only when it is set, so every published entry stays valid under its id.

| Registry | What fails today | The part | How the checker confirms it |
|---|---|---|---|
| Go | Only the module's root is imported | A folder: `prometheus`, `api/prometheus/v1` | `go list` answers with the checked module, and the package is neither `main` nor below `internal` |
| Python | The module's name is guessed from the package's, so `beautifulsoup4`, `pyyaml` and each submodule fail | A module: `bs4`, `google.cloud.storage` | The file list of the package's wheel holds it |
| Ruby | `require` takes the gem's name | A path for `require`: `google/protobuf` | `gem which` finds it, and inside this gem |
| Rust | Default features only | One feature: `derive` | The crate names it. It joins the key of the check's image, because Cargo picks features at build time |
| .NET | Only `<package>.dll` is loaded, so NUnit fails | An assembly: `nunit.framework` | It lies beside the package's other assemblies for the same framework, and all of them are loaded |
| npm, Maven, Composer, Swift | Nothing. They have a path or a full name | Refused | |

**The checker reads more Python packages.** It refused a package with compiled code, such as Pillow or PyYAML. It also
refused one whose requirements use `==1.*`, extras or a marker, such as `httpx`. For others it fetched only the direct
requirements, so `openai` and `mcp` could not be imported. Now pip chooses the wheels for the checker's platform and
adds the ones that the requirements need. It accepts only wheels from PyPI, because a source package runs code when it
is installed. The checker compares the package's own wheel with the digest that PyPI publishes, and unpacks all of them
in the sandbox without a network.

The part must exist in every release that the check runs. A package that a release removes as a whole stays listed and
not covered. `api` shows the part the way code writes it: `prometheus.NewCounter`, `bs4.BeautifulSoup`. An Inspection
finds the entry as before, because it looks for the last name.

*Rejected:* the import path inside the expression, because the checker could no longer tell that the code belongs to the
package. A field for each registry, because five names would say one thing.

**An npm check can name one peer package.** A database driver is not part of `drizzle-orm`, so `drizzle-orm/postgres-js`
can't load in the checker. Of the 447 entry points of `drizzle-orm` 0.45.4, 391 load there. 54 need a peer that the
package declares, such as `postgres`, `pg` or `mysql2`, and two need `react`, which it doesn't declare.

The checks `runtime`, `types`, `export` and `storedValue` get the optional field `peerPackage`, one npm name. The
checker takes the version range from the `peerDependencies` of the release that it checks and installs the peer without
scripts. A program can then import the peer too, but it must still use the checked package. The checker refuses a peer
that the release doesn't declare, and a range that is an address or an alias. The peer joins the key of the check's
image. The writer gets the names of the declared peers with each section.

*Rejected:* a writer that avoids peers, because no change of a database driver could ever be checked. An image with all
declared peers, because `drizzle-orm` declares 29.

### 22. Go's own grammar decides what a Go example may hold

Allowed are calls, selectors, literals, operators, an index and composite literals. A composite literal has a type of
`pkg`, a basic type, or a slice, an array or a map of these, also of pointers to them. `&` may stand before it. So
`pkg.NewClient(&pkg.Options{Addr: "localhost:1"})` passes. Beside the package's own types, an example may use
`context.Background()`, `context.TODO()` and the duration constants of `time`. Function literals, channels, goroutines,
assignments and every other package stay refused.

The app decides with the Go grammar of the source reader, in the command that parses examples today. The public checker
has no source reader. It decides with `go/parser`, which its Go image already holds. One list of accepted and refused
expressions tests both.

**A value and an error.** Most Go constructors return both, and an example stays one call. Go lets a call with two
results fill a function with two parameters. So the checker's program holds one small helper with two parameters:

```go
func resultAndError[T any](value T, err error)
```

The checker builds the example as one value first. If Go refuses that and accepts the call inside the helper, the
helper's program runs. A call with three results fits neither, so it is refused.

The recorded result is one text: `{"error":false,"value":…}`, or `{"error":true,"message":"…","value":…}`. A value that
can't become JSON, such as a client that holds a channel, is recorded by its type, as in `{"type":"*kafka.Producer"}`.
So is a value that JSON writes as `{}` or that needs more than 256 bytes. A pointer in the text of an error differs in
each run, so a result with one is refused.

A call that returns only an error is recorded in the same form, with `null` as its value. A function that an example
names without a call is recorded by its type. That proves a changed signature, such as that of `Query` in
`client_golang` 1.25.0.

**A build that fails.** Go's compiler gives no codes, so the checker knows six messages: undefined, cannot use, not
enough arguments, too many arguments, invalid operation and unknown field. A message counts only if it is the only one
and doesn't concern the checker's own helper. Until now no message of Go could prove anything, because Go writes
`./main.go` where the checker looked for `main.go`.

**The image compiles the package once.** A check builds on one core with 768 MB and 38 seconds a command. Measured in
the checker's own sandbox:

| Constructor | Built in the sandbox | With the package compiled in the image |
|---|---|---|
| `api.NewClient` of `client_golang` 1.25.0 | 12 s, 380 MB | 0.3 s |
| `kafka.NewProducer` 2.16.1, which links C code | 15 s, 336 MB | 1 s |
| `redis.ParseURL` of go-redis 9.24.1 | The compiler needs more than 768 MB and is stopped | 1.6 s, 448 MB |

All three answer without a server. The image now compiles the folder that the check names, with the packages that every
program imports. That takes 9 to 16 seconds and at most 1.8 GB, inside the 2 GB of the checker's builder. It runs as the
user of the checks and without a network, and it runs none of the package's code. Go reads the compiled files from the
read-only image, so nothing is copied. If the folder can't be compiled there, the image stays usable, because a removed
name needs no compiler.

*Rejected:* braces in the pattern of allowed characters, because a pattern can't tell a literal from a function's body.
A second statement such as `value, err := …`, because the grammar would have to follow names between statements. More
memory for every check, because a check runs code that nobody has reviewed.

### 23. A change that no check covers is counted

**Why Kafka says "2 of 2".** `migrationSourceText` takes everything under a "Fixes" heading out before the writer reads
the notes. Version 2.15.0 says only there that `ErrMsgTimedOut` "is now counted as a timeout error", and 2.15.1 is
written the same way. Nobody listed those lines, so nobody counted them.

The fixes of a guide are sections of their own now, and the fixes of several releases share one request. The writer
lists each line that changes what a caller gets or has to do, and gives it no entry. If it writes an entry anyway, the
code drops it. A change that shows only with a running server is listed the same way. A listed line without an entry
already counts as not covered.

A job reads its guide three times, and the fixes once: after the first read of everything else, and before the second. A
job whose $10 end in a later read has then still listed them.

A package can publish a release while a job reads. The job then keeps each joined section of fixes that it has read, and
joins only the fixes of releases that none of them holds. Otherwise the new release would move the borders of all
sections, and each one would be paid for and counted a second time.

**An unusable answer is paid again at most twice.** A repair that came back with two entries, or a short section whose
answer was cut off, was asked for again until the Skill's $10 were gone. The third answer now counts as it is. The
prompt asked for both: one entry in a repair, and a second entry for a replacement that needs an argument. It now says
that a repair has one entry.

**A new writer counts no change twice.** The public count added up the lines of every guide job that a Skill ever had.
Each version of the writer lists the same changes in other words, so each one added them again. The count now takes the
newest guide job that has ended, and the Scans after it. Until the first guide job ends, its lines count as they come.

*Rejected:* counting by words such as "now", "no longer" and "instead of". They find four lines of Kafka and none of
2.15.1, and for Hono they also find lines about internals and docs. An entry for a fix that a program can prove, because
the living spec keeps repairs out on purpose. That is an open choice.

**A replacement that needs an argument.** The Hono entry for `HonoRequest.prototype.routePath` says "routePath() in
hono/route". In a middleware that is wrong after `await next()`: `routePath(c)` then names the middleware's own route.
`routePath(c, -1)` is right. No program tests a replacement, so its text has to be exact. If the source says that the
replacement needs an argument, or gives another result depending on where it is called, the entry says so. That
difference also gets an example entry of its own. If the source doesn't say it, the entry stays as it is, and the writer
adds nothing from memory.

### 24. A guide covers every release

A guide job reads the maker's pages in this order:

1. **The Topic's own pages,** which an admin chose
2. **Every other page about an upgrade:** pages on the package's registered site, pages that a release links, and files
   of its repository such as `MIGRATION.md`
3. **The changelog** in the package's folder
4. **Release pages** of the newest major version, those with a breaking change first and then the newest. A release that
   says nothing by itself leads to at most three announcements, and a job reads twelve at most, each one once.

A page about an upgrade is read whole. A changelog or a release page adds only the releases that no page before it
explains, so each change is listed once. A page explains the releases that its headings name. The changelog of
`client_golang` ends at 1.24.1 on its default branch, and 1.25.0 breaks two things in `api/prometheus/v1`. The release
page of 1.25.0 now completes it. A job reads at most 24 release pages that tell of a change. This one rule replaces the
second search that a job runs today if the first page names no releases.

**What is read of a page.** In a changelog and on a release page, a line of a list is read only if it has a word of
change, such as "removed" or "now", or if a heading above it speaks of changes. Lines about the maker's own docs, tests
and builds are left out. Each section repeats the headings that it stands under, so the writer sees that "Android
specific" belongs to "Breaking".

**What is read first.** Sections about a breaking change come first: pages about an upgrade, the first release of a
major version, and text below a heading that speaks of changes. Then come the other changes, and then the fixes. A job
that runs out of its $10 has read what matters most.

**What counts as a gap.** A job with a gap collects its pages once more in a later run. Only a page whose request fails
is a gap: a lost connection, or a response with 429 or 5xx. A page that was read and tells of no release is none, such
as the `UPGRADING.md` of Next.js, which only links to other pages.

**Which release pages belong to a package.** For every registry but npm, the reader of Tech Stack already ties releases
to the package. The release pages of an npm package come from GitHub, back to the first release of its newest major
version. That takes at most ten requests of 100 releases each. Next.js 16 needs seven, because its previews are releases
too. A tag with the package's name is its own. A tag with a version alone is its own in two cases:

- npm names no folder for the package, and the repository has the package's name.
- npm names a folder, the `package.json` in it at that tag names the package and that version, and no tag starts with
  the package's name.

Packages that share such a tag share its page. So the page must also name this package, unless the repository has its
name.

**Six widely used packages have no guide today:**

| Package | Where its maker explains the newest major version | Why today's search misses it |
|---|---|---|
| `@temporalio/worker`, `react`, `react-native` | Release pages with bare tags | They live in a folder, and a package in a folder gets no bare tags |
| `react`, `typescript` | A page that a release links: `react-19-upgrade-guide`, `announcing-typescript-7-0` | Nobody follows the link, and the release page of TypeScript 7.0.2 is nothing but that link |
| `next` | `docs/01-app/02-guides/upgrading/version-16.mdx` | npm names the repository in its short form, `vercel/next.js`, and the search looks in two folders only |
| `github.com/gin-gonic/gin` | `CHANGELOG.md` | Its headings start with a name, as in `## Gin v1.13.0` |

The rules that find them name no package:

- **A linked page** counts if its address names the package and the major version of the release that links it. The
  address stays checkable from the release's text alone, and a redirect is not followed. A page about an upgrade is read
  with the other guides. An announcement is read only if the release's own page tells of no change, because a page with
  details says more than its announcement. A link in a line about a single change doesn't count. Otherwise the title of
  one merged pull request could put a stranger's page into a Skill as the official guide.
- **A page below `docs/`** counts if its folder or its own name is about upgrading and its name ends with the newest
  major version, as in `upgrading/version-16.mdx` and `migrate-to-10.0.0.md`. The repository must have the package's
  name.
- A repository's short form is read, and `.js` at the end of its name doesn't count.
- A heading can name the package before the version, by its whole name or the last part of it. "Migration from v7" names
  version 8, if that is the newest major version.
- A tree of files that GitHub can't list within 100 requests, such as TypeScript's, ends only the search for files. The
  release pages are still read.

**Whole notes.** The release readers cut a version's notes at 12,000 characters. The section "Behavior changes" of
go-redis 9.24.0 comes after that, so its Skill never saw it. The readers now keep the whole text, and Tech Stack cuts it
where it reads it. Tech Stack's results stay the same.

**A page that was right stays right.** An entry's page is checked again each day. Today that check fails for the guide
of an older major version and for a release page that newer ones push off the list, and then it blocks the whole Skill.
It now accepts each address that still belongs to the package:

- What the registry's record proves, as today.
- A page whose address names the package and one of its stable major versions. The job that read it found the address in
  the notes of a release.
- In the package's public repository, a guide file at any commit and for any major version, and the page of any stable
  release. GitHub's present address of a renamed repository counts too.

The check asks GitHub once whether the repository is public, and only if the record doesn't prove every page. If the
request fails, the check is repeated and nothing is blocked. If the repository is no longer public, the page is refused.

*Rejected:* the changelog in the root of the repository for a package in a folder, because its release pages hold the
same text and each names one version. Every page that a release links, because those are mostly issues and posts.

### 25. The proof and its order

`urfave/cli` stays a fixed control of the checker. `client_golang` 1.24.1 to 1.25.0 joins it, checked in
`api/prometheus/v1`. Three names are gone: `TSDBBlocksBlockMetadata`, `TSDBBlocksCompaction` and `TSDBBlocksStats`. The
false fourth claim, that `TSDBBlocksResult` is gone too, must fail. The other new controls are in
`packagePartControls.ts`:

| Package | Releases | What is proved |
|---|---|---|
| `protobuf` (Python) | 5.29.6 to 6.30.0 | `MessageFactory.GetPrototype` is gone from `google.protobuf.message_factory` |
| `net-ssh` (Ruby) | 7.3.11 to 8.0.0 | `CompatibleVerifier` is gone below `net/ssh` |
| `syn` (Rust) | 1.0.109 to 2.0.0 | `ItemMacro2` is gone with the feature `full` |
| `NUnit` (.NET) | 3.14.0 to 4.0.0 | `CollectionAssert` is gone from `nunit.framework`, and .NET 6.0 is the new minimum |
| `confluent-kafka-go/v2` | 2.14.2 to 2.15.0 | `IsTimeout` of a timed out message turns from false to true |
| `drizzle-orm` | 0.33.0 to 0.34.0 | `$client` exists in `drizzle-orm/postgres-js`, with the peer `postgres` |

Each removed name has a false claim beside it, about a name that stays. It must fail.

One constructor of each of the three modules proves the helper: `kafka.NewProducer`, `redis.ParseURL` and
`api.NewClient` of `client_golang`. None of them needs a server. Four cases must fail: a call with three results, a
second statement, an import of `os` or `net`, and a claim about an error that isn't true. They run at one release,
because a language entry needs an earlier release that gives another result. The entry of `drizzle-orm` with a peer that
the package doesn't declare must not run.

The release goes in this order, so that no entry with the new field reaches a checker that refuses unknown fields:

1. A pull request in `carlnotes/skills` with the field, the grammar and the controls. **Verify package skills** passes
   and it merges. The checker then takes entries with and without a part.
2. The app deploys. The prompt in production is still the old one, so no entry has a part.
3. The new writer prompt is synced. A rollback goes the other way: the old prompt first.

A new writer reads each Skill's guide again once, for at most $10 a Skill. The site's search finds eleven Skills today,
so that is at most $110. Five packages cost $0.32 to $6.93 each in the paid runs, $2.38 on average, so about $26 is
likely. Parts 1 and 3 change the same files, and so does the work on main that starts a new Skill's guide at once. All of
it goes out in one deploy, so each Skill reads its guide again once.

**The writer's instructions are cached.** Every request starts with the same instructions, an estimated 4,300 to 5,000
tokens, and the writer paid their full price each time. They are a block of their own now, which costs a twentieth when
it is read again within five minutes. That leaves more of a Skill's $10 for its guide. It goes out here, because each
change of the writer makes every Skill read its guide again.

**What leaves with the new writer.** `reopenSkillGuideJobs.ts` reopens four jobs of the writer before this one, once.
Every Skill gets a new job now, so the file and its tests go. `hasNamedRelease` ran an empty entry through the writer's
checks and compared the text of the refusal. `findSectionRelease` takes its place and asks the writer's own function
for the release of a section.

**What a check still can't prove.** Each such change stays listed and not covered:

- A call that only answers against a running server, such as a Kafka producer's delivery or a Redis command.
- A gem that needs other gems, such as `activerecord`, because the image installs a gem without its dependencies.
- An item behind two Rust features, because a check names one.
- A new field that breaks a Go struct literal without field names, such as `kafka.TopicPartition{nil, 0, 0, nil, nil}`
  in 2.1.0. Go reports `too few values`, and the checker counts six other compile errors. The next pull request in
  `carlnotes/skills` can add it.
- A changed method of a Go interface, such as `Query` of `client_golang`. A call needs a server, and the type of the
  method proves no repair.
- A change whose release before it can't be installed, such as all of `client_golang` 1.0.0. The registry lists v0.12.1
  before it, a wrong tag that Go refuses.

**The four repairs of a real project.** A team that moved to Hono 5 repaired four things that the Skill didn't warn it
about. After the deploy each one has an entry, or the hand-off names the official text that is missing:

| Repair | What Hono's own pages say on December 31, 2026 |
|---|---|
| The route label after `await next()` | The migration guide says that `routePath(c)` names the middleware there and that `routePath(c, -1)` returns the last matched route |
| `bodyLimit` answers 413 for a streamed body | Nothing in the guide or in the notes of 5.0.0 to 5.0.7 |
| Two copies of Hono in one install turn typed errors into 500 | Nothing in either |
| `declare module "hono"` loses context types from 5.0.4 on | Two lines about fixes, in 5.0.4 and 5.0.7. They are listed and give no entry |

## Part 4: packages that a parent workspace declares

### 26. One rule says which package.json an npm import belongs to

`npmManifests.ts` holds the rule. It starts at the `package.json` nearest to the file and walks up with the existing
`listFolderChain`:

1. The nearest `package.json` that declares the package wins. Declared means named in one of its four groups, under the
   name that the code imports.
2. Otherwise the next folder up is asked.
3. The walk ends after a folder with its own lockfile and at a `package.json` that can't be read. The package is unknown
   then.
4. If none declares it, it stays unbound.

The additions name two places that stop at the nearest `package.json`. There are four:

| Place | What changes |
|---|---|
| `inspectionSkillInputs.ts:79`, Skills | It asks the rule for each imported name |
| `packageCallSites.ts`, call sites of every kind | The same. Its guard against a hoisted package stays for what the rule leaves unbound |
| `packageCallSites.ts`, scripts that can't be read | Such a file marks the packages that it can import as incomplete, a parent's among them, and no others |
| `qualityDependencyCandidates.ts:310`, unused packages in Cleanup | A nested import, also of a type alone, counts as use of the parent's package |

A finding keeps the workspace of its file and names the `package.json` that declares the package. Tech Stack stores both
today. All other ecosystems keep their code.

A `package.json` or an npm lockfile that is too large or can't be fetched stays in the snapshot as an empty text, as a
Composer or Bundler lock does. The search ends there. Before, such a file was missing, and its workspace silently took
versions from a folder above.

*Rejected:* `listProjectFolders`, the helper for Composer and Bundler, because it stops at the nearest folder when
nothing has a lockfile.

### 27. A workspace finds its lockfile above it

`npmDependencies.ts` looks for a lockfile beside the workspace and in the repository's root, and nowhere between. In
`qoomon/actions--access-token` the lockfile is `server/package-lock.json`, so three packages of `server/deployments/aws`
have no version. The nearest lockfile above now counts, with the workspace's path relative to it. The Node and Bun
versions that the `package.json` beside that lockfile allows count for the workspace too.

A picked folder has the same gap: only the root `package.json` joins it. Each `package.json` up to the nearest lockfile
joins now, with that lockfile, and the root's joins as before. The list ends at the lockfile, because Tech Stack would
otherwise report packages of an outer project that the folder doesn't use.

### 28. No Inspection has to read everything again

No reason for a full read is touched, and `INSPECTION_READ_RULES` stays. Two smaller versions rise.
`INSPECTABLE_FILE_RULES_VERSION.upgrades` goes from 16 to 17, because the stored files of a picked folder lack the new
ones. The scanner version `cleanup` goes from 10 to 11, because its evidence changed. Both renew an open estimate. The
id of a stored verdict holds neither version, so no verdict is asked again. A finished Skill review is found again, so
only files with a new binding are reviewed.

A full read that an error or an outage ended goes on for seven days. So far any other version of a scanner ended it, and
every saved verdict of Code Quality was paid for again. Each attempt runs the scanners anew, so their versions don't
count there now. Other rules for the scopes, the files or the source reader still end a saved read. Tech Stack gets such
a rule here, so its interrupted read starts over with the file notes that it has.

An Inspection of these kinds can also run while the release starts. Its read stays the baseline of every language. The
stored languages used to follow from all four versions. Such a read then counted for TypeScript, JavaScript and Go
alone, and the next Inspection read everything again. They follow from the source reader's version now.

Performance, Security and Code Quality keep the stored files of a commit that they have read. A picked folder of these
kinds gets the files above it with its next commit.

On December 31, 2026 both results are the same before and after. Tech Stack reads 15,047 package imports of carlnotes
and 143 of hercules-js, Code Quality 20,195 and 317. None takes its package from a `package.json` above its own.

## Part 5: an Inspection moves to another account

### 29. A run keeps its payer, and only the Topic has an owner

The schema already says it. `inspections.owner_id` is "who the Inspection bills", and `episodes.owner_id` is "the user
that the podcast episode bills". Both stay as they are on every past row. `topics.owner_id` and its copy
`topic_repositories.owner_id` move. Code that asks whose Inspection it is asks the Topic.

The Drizzle properties `inspections.ownerId` and `podcastEpisodes.ownerId` become `billedUserId`, the word that
`recordedSpend.ts` and the pipeline use for the same person. The columns keep their names, as `homeOrder` does. The
compiler then lists every reader, and nobody can take the payer for the owner by accident.

*Rejected:* the new owner in `inspections.owner_id` and a second column for the payer. That rewrites every past run, and
one missed cost reader bills the wrong person.

### 30. Every place that reads an owner

**It asks whose Inspection it is. These change:**

| Place | Before | Now |
|---|---|---|
| `topicMonthCosts.ts` `toTopicCostSince`, behind the Topic page, the feed, the activity page, the calendar and the scan rows | Sums every run of the Topic, so the new owner would see the old owner's costs | Sums the runs that the Topic's present owner paid for |
| `inspectionLog.ts` `loadInspectionLog` | Shows the owner what a run cost on an own key, and its provider pause | Shows both only to the person who paid for that run |
| `inspectionRepositoryModules.ts` `readInspectionRepositoryModules` | Sends the picker what the last three runs cost | Sends only the runs that the present owner paid for. The server's own estimate uses all |
| `inspectionEstimates.ts` `loadSucceededInspectionCostsByTopicId` | Compares past costs with the plan of who paid | With the plan of the Topic's owner |
| `repositoryJournalReads.ts` `performanceSites` | Tech Stack takes the call sites of a Performance run only if the owner paid for it, so the old runs would be lost | The Topics that `readableSources` allows are enough |
| `inspectionSkillHistory.ts` `loadSkillReviewIdentities` | The owner is part of the key of a finished Skill review | It leaves the key with the model and the payer (place 13 of decision 19). The Topic's id stays in it |
| `topicVideoInputs.ts` `loadTopicVideoPodcastEpisode`, `topicVideoImage.ts` `generateTopicVideoImage`, `topicVideoRoutes.ts` `startStaleFilmRebuild` | A film that is made or repaired later bills whoever paid for the episode, a former owner too | It bills the same person, or the Topic's owner if somebody took the Topic over after the episode (`toTopicVideoBilledUserId`) |
| `topicVideoAnimationQuota.ts` `reserveTopicVideoAnimation` | It counts against that person's monthly limit | It counts against the person who pays for the film |
| `repository_takeaways.pool`, read through `loadJournalScope` | The owner is inside a hash, so the new owner would find no facts | The facts that this Topic wrote get the new owner's hash in the same transaction |
| `closeAccountActivities.ts` `deleteClosedAccountActivity` | Deleting a user deletes the runs that they paid for | Decision 37 |

**It asks who pays, or acts on a run while it runs. These stay:**

| Where | Places |
|---|---|
| Sums and limits | `recordedSpend.ts`, `inspectionExecution.ts` `customerCommittedCents`, `inspectionDispatchLimits.ts` `reserveInspectionModelAttempt`, and for Scans and chats `quotas.ts`, `inspectionChat.ts`, `dailySpendCutoffs.ts`, `monthlyBudgetCutoffs.ts` and `dailyTopicLimits.ts` |
| The payer of a running Inspection | `inspectionExecution.ts`, `inspectionProviderRequest.ts`, `inspectionProviderRecovery.ts`, `pinnedInspection.ts`, `pinInspectionCommit.ts`, `dispatchInspection.ts`, `restartInspection.ts`, `inspectionProgress.ts`, `inspectionStages.ts`, `inspectionCost.ts`, `planInspectionPodcastEpisode.ts`, `inspectionScriptInput.ts`, `updateInspectionFieldNotes.ts`, `repositoryJournalReads.ts` `scriptJournalBackground`, `discoverInspectionFiles.ts`, `pinnedPackageChangeRead.ts`, `runInspectionActivities.ts`, `inspectionEnrichmentActivities.ts`, `inspectionFindingActivity.ts` and `reapedKinds.ts` |
| A run that goes on with an earlier one | `inspectionResumeSource.ts` `findInterruptedInspection` and its callers take no run from before a takeover. So a new owner never goes on with a run that the old owner paid for. A run of a teammate goes on with the owner's (decision 43) |
| Media of a run | `inspectionMedia.ts` `loadInspectionMediaBilledUserId` finds nothing for a run from before a takeover. That is right, because no unfinished media crosses one (decision 34). `podcastEpisodeImage.ts`, and the recording of an episode |
| Scans, which this story doesn't move | `personalSourcesLinkQueue.ts`, `extractSkillEntries.ts`, `runTopicScanActivities.ts`, `topicMemoryEvidence.ts`, `topicMemorySelection.ts` |

**It reads the Topic's owner or the copy beside the repository. These move with the row:**

`authorization.ts`, `topicPermissions.ts`, `topicViewAccess.ts`, `inspectionMetadata.ts`, `inspectionChecks.ts`,
`inspectionRepositoryChoices.ts`, `inspectionEstimates.ts` `loadScheduledInspectionCentsLeft`,
`inspectionReadEvidence.ts`, `installedRepositoryReader.ts`, `revokedRepositories.ts`, `repositoryJournalScope.ts`,
`writeInspectionFindingTitles.ts`, `scheduledInspectionRepositories.ts`, `chatTurnAuthorization.ts`,
`chatTurnAnswer.ts`, and in the API `adminInspections.ts`, `createInspectionResults.ts`, `topic/helpers.ts`,
`inspectionFrequencies.ts`, `inspectionTopicNames.ts`, `inspectionTopicPage.ts`, `inspectionRepositoryRoute.ts`,
`inspectionRepositoryChecks.ts` and `inspectionRepositoryModules.ts`. `inspectionProviderRecovery.ts` compares both and
finds nothing for a former owner.

**It never moves:** the provider connection and its events, GitHub grants and setup states, `spends`,
`topic_image_renders`, `inspection_chat_attempts` and `topic_video_motion_uses`.

`inspection_file_notes.owner_id` is read only in `packages/db/inspectionFileNotes.ts`. Decision 34 copies those rows.

### 31. An offer has its own table

`topic_transfer_offers` holds one row for each offered Topic. Topics that are offered together share the token.

| Column | Meaning |
|---|---|
| `token` | In the address. Starts with `transfer-`, then a random uuid |
| `topic_id`, `sender_user_id` | Both cascade |
| `recipient_user_id`, `recipient_email` | The named account or address. At least one is set |
| `offered_at` | When the offer was made. It counts toward the 20 offers of that day, and the end date follows from it |
| `expires_at`, `ended_at`, `outcome` | `accepted`, `declined`, `withdrawn` or `expired`. `ended_at` and `outcome` are null while the offer is open |
| `recipient_seen_at`, `sender_seen_at` | When the recipient saw the offer, and when the sender saw how it ended. Until then it counts as new |

A unique index on `topic_id` where `ended_at` is null allows one open offer for each Topic.

An invite row can't carry this, for four reasons. Whoever holds an invite's link can accept it, and the apps accept as
soon as the page opens. An invite is unique for a Topic and a person, so an offer would collide with an ordinary invite.
It has one target, and an offer has up to four. Its answer is a closed set of values in the frozen contract.

What the offer reuses: the address `/invite/<token>`, the check `isInviteRecipient`, the recipient's own setting for
invites, the blocks between two people, `sendAccountEmail`, the email layout and the way back after sign-in. The prefix
tells both apps what the address opens without a request.

Migration 0253 adds the table and a trigger that renews the update counts of both people after each change of an offer.
It also drops the unique index `topics_id_owner_unique`. It came with personal sources in
migration 0131, no foreign key uses it, and it would give every change of owner a lock that blocks the start of a run.

*Rejected:* more columns on `invites`.

### 32. Who may offer, to whom, and until when

- **Who:** a new capability `topic:transfer` with its own rule: an admin, who owns the Topic, whose kind can be handed
  over by its definition (decision 2). The admin's general rights don't reach it, so no admin can give away somebody
  else's Inspection. The clients show the item by `isAdminRole`, as the Skill option does.
- **Search:** `GET /admin/console/accounts` finds people of every role. `fetchUserSearchPage` asks it for one role or
  for all. The search field and the list of `ManageAdminsModal` are one shared component now, `UserSearchMenu`, and the
  transfer leaves the owner out. A full address without an account is offered as that address.
- **What:** Inspections of one repository that the sender owns, each with a finished report. All are picked by default,
  with a switch for each, because the app has no checkbox. The modal also lists every open offer of the repository.
- **Limit:** 20 offers a day. The story asks for the invite quota, but it doesn't bind an admin.
- **End:** 30 days, or 90 days after the start of the oldest last full read among the picked ones, if that comes first.
  A full read that is already older doesn't shorten the offer. The modal then says that the next run reads everything.
- **Email:** it goes out after the row is written. If it can't be sent, the offer ends at once and the modal says so.

### 33. The page shows each person only what they may see

One function builds the answer for the person who asks. It never loads what that person may not see, so no client has to
hide anything.

| | Stranger | Signed in as somebody else | The sender | The recipient |
|---|---|---|---|---|
| Performance, Code Quality and Tech Stack of a public repository | Repository, report card, number of open issues | The same | The same | Also the first three open issues of each |
| Security of a public repository | "Sign in to see it" | "Only the person it was offered to can see it" | "Only the person you offer it to can see it here" | Report card, number and first three issues |
| A private repository | "A private repository", nothing else | The same | The same | The same, until their own GitHub App access is proven |
| Estimates, plan and what they get | No | No | No | Yes |
| Buttons | Take it over, through sign-in and back | Log out | Links to the Inspections that they still own | Take it over, and No thanks |

- **Named** means the offered account, or an account that has verified the offered address. An account with the offered
  address that hasn't verified it sees what a stranger sees, and a button that sends the verification email.
- **Kept open:** the response says for each Inspection whether the sender and the followers can still read it afterwards
  (`isKeptOpen`), and the page writes one line for each case.
- **Visibility** is read from GitHub again if the last answer is older than ten minutes, and always for a takeover. A
  repository that turned private counts as private. If GitHub doesn't answer, the page names nothing and asks to try
  again. Activity waits two seconds for it, leaves the name out for that time, and asks again after half a minute at the
  earliest.
- **Head and share image** are fixed: "Take over an Inspection on CarlNotes", without a repository, a person or a grade,
  and `noindex`.
- **Estimates** are a second request, because they read the repository. They use the plan and the provider key of the
  person who asks and the file notes of the present owner (`nextOwner` in `previewInspectionReadOptions`). They read a
  public repository without a grant and a private one with the person's own. Each is matched by its kind. A full read
  shows its reason. A failed estimate says that it isn't available and gives no default price. It is kept for a minute,
  so the page's polls for the other prices don't start it again. One request asks GitHub for the repository once. If the
  person's plan can't run the next one, the answer says why in `planRefusal`, and the page names the plan that can.
- **Reason texts** are those of `inspectionReadReason`. Changed rules get their own reason, `rules`, with the text "The
  rules for this inspection changed." They shared "The selected workspaces changed." before. The text doesn't say whose
  rules, because Code Quality also follows the repository's own guides, such as its AGENTS.md.

### 34. The file notes are copied first, then one transaction moves the Topic

**The copy.** Taking over copies the notes that the offered Topics use, 500 at a time: a new id, a new encrypted payload
with the new owner in it, the same input digest, and each Topic's newest link to the note, with the same end date. A
note counts only for a Topic of its own owner, so the copies have no effect yet. Notes that are already copied are
skipped, so a copy that stops goes on with the next press.

**The order.** A press tries the transaction first. So every other reason for a refusal shows before a note is copied.
If only notes are missing, the press copies them and tries the transaction once more.

**The clean-up.** The sweep's clean-up of expired notes runs every 15 minutes. It also takes the old owner's links after
a takeover, and copies for a takeover that never came. It looks for both on the day after an offer ended and deletes
10,000 links at a time. What it misses goes with its own end date. An open offer keeps its copies.

**The transaction** locks in this order: both users, the new owner's grant, `topics`, the offer, `topic_repositories`. A
pause and a deletion lock `topics` before `topic_repositories`, and a deletion takes the offer along. A start locks only
`topic_repositories` and then inserts its run. No lock here blocks a foreign key check. The transaction takes no lock on
notes and only reads whether one is missing. Then everything is checked again:

1. The offer is open, and the sender still owns each Topic.
2. Both accounts exist. Neither is closing or blocked everywhere, and neither blocked the other.
3. The person is the named one.
4. No work of these Topics is open. Open work is a running Inspection, an episode that records, a film that renders, and
   the media and the email that a report waits for. Each but the Inspection counts for one day after its last change.
   No recording and no attempt of a film takes that long. Whatever is unfinished after a day is stuck and ends with the
   takeover: requests are deleted, and a recording or a film is saved as failed. Otherwise the sweep could start a film
   again, and it would bill the new owner.
5. The person has no Inspection of the same kind on the same repository.
6. No file note is missing from the copy.
7. For a private repository, the person's own grant is valid.

If one check fails, nothing is written, and the page shows one plain sentence for it. In case 5 it links to the
Inspection that they have. A second press after success opens the Topic. The offer keeps the account that answered it.
Emails, caches and Dashboards follow after the commit.

**A worker can't write under the old owner afterwards.** No run is open, and `startInspection` compares the owner under
the row's lock today and refuses an older quote. For a scheduled start it also reads again whether the schedule is
paused, because the sweep can have chosen the Topic before the takeover paused it.

**A person can't either.** A follow, an invite, an edit, a deletion, a new Team member and a new Team check the rights
first and then wait for the Topic's lock, which the takeover holds. Each reads the Topic again once it has the lock
(`lockTopicWithSameOwner`, `lockTopics`). A write for a Topic with another owner is refused with a 409: "This Topic has
a new owner or is gone. Load the page again." A new member or a new Team gets only the Topics that are still theirs. A
change from the calendar names the version of the schedule, which the takeover raises.

**No two of these writes wait for each other.** Every write that changes the followers, the invites or the Teams of a
Topic locks the Topic before its first write, as the takeover does. So do an unfollow, an email's unsubscribe link, a
deleted invite, and a Team that is left or deleted. One lock has no order: the row of `badge_versions` that everybody
shares, which a trigger changes. If Postgres ends a takeover because of it, the takeover runs again, at most twice.

**GitHub is asked again.** The page uses GitHub's answer for up to ten minutes. The takeover asks without it, because
the repository can have turned private since, and the page and the emails use the new answer.

*Rejected:* a workflow for the copy. One request is fast enough: 40,000 notes of 3 KB each take 10.6 seconds on the
local database, and a second press that finds nothing to copy takes 0.2 seconds. The notes of 5,000 files with 1.2
million links, which is 60 inspected commits of four kinds, take 4.2 seconds, and their clean-up takes 6.3 seconds.

### 35. What moves and what stays

| Part | What the transaction does |
|---|---|
| `topics` | New owner, no owning Team, schedule paused, no featured place. A `private` Topic of a public repository becomes `invite`, so that the old owner can still read it |
| Teams that show the Topic | It leaves every Team that the old owner is in, through the code that takes a Topic out of a Team today. A protected one leaves every Team |
| `topic_repositories` | New owner, their own grant or none, no priority among their repositories and no due check. The baseline, the modules, the model and the frequency stay |
| Page address, runs, report cards, findings with state and reason, comments, Topic Posts, podcast episodes, films, README badge, snapshots | Nothing. All of them hang on the Topic's id |
| File notes | Nothing. The new owner's copies are there already, and the old owner's links go with the next clean-up (decision 34) |
| Journal facts | New hash for the facts that this Topic wrote |
| The new owner | Follows the Topic, as every owner does |
| Followers of a public repository | They stay. The old owner keeps following and gets one accepted invite row, because an owner removes a follower through that row today |
| Invites that nobody has accepted, also declined ones | They end. A link that some people have used stops working for the next ones |
| An earlier loss of GitHub access | It ends, because the new owner has just proven access |
| Followers of a private repository and of every Security Inspection (a protected Topic) | All go, with their invites and their private podcast addresses, the old owner first |
| Past costs, spend history, Budget, admin's cost views | Nothing |
| Chats with Carl, notes, bookmarks, ratings, reactions | Nothing. They belong to the person who wrote them |

**The old owner is always an admin,** because only an admin makes an offer. `isAllowed` already answers `topic:view`
for an Inspection without the admin's general rights, and so do the feed and the calendar. A test that reads every
route, document and reading tool, and the security audit of this change, found the places that didn't ask that question:

| Place | Before | Now |
|---|---|---|
| `isAllowed` for `topic:invite` and `topicPost:publish` | Every admin passed, so an admin could invite themselves to an Inspection that they can't open, or write on it | Only somebody who may view the Inspection passes |
| An author's own news, and their own list of Topic Posts on their profile | Every post of theirs, and for an admin every Inspection | A post on an Inspection only while they may open it |
| An author's own draft (`canReadTopicPost`) | Always theirs to read | On an Inspection only while they may open it |
| Another person's profile, tiles and news, read by an admin (`toAdminReadFilter`) | Everything that the person sees | No Inspection that isn't public |
| The tables of the console and of another person's Activity, read by an admin | The row with its latest podcast episode | The row without the episode. Name, dates, visibility and costs stay, because they are the admin's own work |
| The search of Topics, podcast episodes and Topic Posts, on the site and as a tool, and the episode that the player starts next | An admin found everything | Everything but an Inspection that they can't open (`toFindableTopicFilter`). A Topic Post of a repository that isn't public is found by nobody, as its Topic and its episodes already were |
| The notes of a page (`loadPageAccess`) | An admin listed every note | On an Inspection only if the admin may open it. A reported note still shows and is deleted through its report |

The rule holds for every admin and every Inspection, not only after a takeover. Each fix sits in the function that all
its callers share. The rights of an admin to edit and to delete any Topic stay, as the living spec asks. The routes for
settings ask for the right to view first, and those for images and films return no finding.

An invite Topic keeps its visibility. A stranger with its address reads the notice that it needs an invite, with the
Topic's name, as the living spec of the Topic page says. For a private repository even that notice stays away.

### 36. The first full read survives

| What the next read needs | Where it is | After the takeover |
|---|---|---|
| Baseline | `topic_repositories.read_baseline`, without an owner in it | Moves with the row |
| Snapshot | Its key holds the Topic's id | Same key |
| File notes | One set for each owner | Copied, with the same end |
| Finished Skill reviews | Key with the owner | The owner leaves the key, and a review from before this release is found by its former one |
| Facts of the Journal | Hash with the owner | New hash |
| Model | `topic_repositories.inspection_model` | Stays selected. After part 2 another model is no reason for a full read |

A pause deletes none of this. The owner's pause writes only `topics.schedule_paused_at`. `topic_repositories.paused_at`,
which hides the notes, is set only for an archived, unavailable or oversized repository. A test keeps it so.

Five reasons for a full read remain: the rules changed, the last full read is 90 days old, more than three tenths of the
code changed, a change needs a wider read, or the baseline can't be used. The page works them out with
`decideInspectionRead` on every visit, so a new release of the app corrects the estimate by itself and every valid note
is reused.

### 37. A former owner can close their account

`inspections.owner_id` and `episodes.owner_id` delete with their user. Without a change, a former owner who closes their
account would take the reports of the new owner along. So the close first points those rows at the Topic's owner and
marks the runs as paid by the platform, in both columns that say who paid. Every sum that a user sees leaves such runs
out, and so do the log, the limit of an own key and the costs that the picker gets. A film that is repaired after such a
close is the platform's cost too, because a film follows the mark of its run. The same happens to the runs that a
teammate paid for (decision 43), and a run that is under way goes on.

`topic_repositories.taken_over_at` holds the time of the last takeover (migration 0255). The accepted offer knows it
too, but it is deleted with either account. After two takeovers a film of the first owner's episode would then bill the
first owner again.

*Rejected:* a payer that can be null, because every reader of decision 30 would need a case for nobody.

### 38. How people and agents hear of it

- **Emails:** one to the recipient with the repository, the grades except Security's and the end date. One to the old
  owner when it is taken over. An email about a private repository names nothing. Both use the layout of today's invite
  email.
- **In the app:** `/badges` gains one optional field with the open offers for a person and the ended offers of a sender.
  The Activity page lists them under **Inspection offers**, and the count beside Activity holds the new ones until their
  page is opened. A sender's own withdrawal is no news. `topicInvites` can't carry them, because the apps accept those
  with one request.
- **Mobile:** it shows the offer and opens the page in the browser. The admin's menu item and modal exist there too.
- **Agents:** `read_activity` lists the newest 20 offers in both directions with their state. No tool makes, accepts or
  ends one. The routes take a signed-in session and no agent key.
- **Routes:** `GET`, `POST` and `DELETE /topics/:id/transfer` for the sender. `GET /topic-transfers/:token` for every
  visitor. `POST /topic-transfers/:token/estimates`, `POST …/accept` and `POST …/decline` for the recipient.
- **Files:** `packages/contracts/topicTransfers.ts`, `packages/db/schema/topicTransfers.ts`, `apps/api/topicTransfer/`
  and `packages/client/topicTransferClient.ts`. The web gets `TopicTransferDialog.tsx` and `TopicTransferPage.tsx`,
  which the route `invite.$token.tsx` shows for the token of an offer. The app gets its own `TopicTransferDialog.tsx`.
- **Telemetry:** offered, page viewed, accepted, declined, withdrawn, and refused with its reason. No event holds a
  repository, a name or an address.

### 39. How the four promises are kept, and which test proves each

| Promise | How | Test |
|---|---|---|
| The old owner is never billed for a run of the new one | The owner is read under the lock of the start. A takeover waits for every open run and its media. Films ask `taken_over_at`. Grants, keys and connections never move | Integration: a start and a takeover at the same moment, in both orders. A run, a film and an image after the takeover, and a film after two takeovers and a closed account. The old owner's month, Budget and history before and after |
| The new owner never pays twice for the first full read | Decision 36 | A model stub that fails on every call: an unchanged repository sends nothing. One changed file sends that file and its neighbors. One paid run on a fixture |
| No Security finding and no private name reaches anybody else | Decision 33 loads by person. Followers of protected Topics go | One test builds the page, the API, search, feed, email, head and share image for a stranger, another account, the recipient before and after the address is verified, and the old owner. It looks for the finding's title and the repository's name in each |
| A takeover that stops changes nothing | Copies without effect, then one transaction | A stop after the second batch and at each write of the transaction. All rows of both accounts are the same as before, and the next press finishes |

Two tests cover the moment of the takeover itself. `racingTakeovers.integration.test.ts` runs a second press, starts, a
deletion and another offer against it. `writesDuringTakeovers.integration.test.ts` runs the writes of decision 34
against it and compares who can open the Topic afterwards.

## Evan's notes of January 1, 2027

Five notes came while part 5 was built and after it. Decisions 40 to 42 are a commit each, and 43 and 44 are one. The
fifth note, the place of **Make a Skill** in the info box, is in decisions 14 and 15.

### 40. A Fix Prompt recommends GPT-6.3 Astra for Codex

- **One source:** `fix_prompt_model_recommendations` holds the recommendation that the web, the app and the MCP tools
  show for an issue, an upgrade and the export. Two places named an older Astra: the large Performance fix (GPT-6.2
  Astra) and all three rows of Tech Stack (GPT-6 Astra), which `packages/db/migrate.ts` adds once.
- **The change:** migration 0254 puts GPT-6.3 Astra into every Codex row that names GPT-6.2 Astra or GPT-6 Astra, also
  if an admin saved it. Effort, note and order stay, and so does every other model. OpenAI's page lists GPT-6.3 Astra
  with the same efforts as before, so no effort changes.
- **What stays:** an Inspection still reads with GPT-6.2 Astra. That model passed the evals for finding issues, and
  GPT-6.3 Astra missed a planted one. Security still recommends only Claude.

### 41. A long Fix Prompt copies on a phone

Evan pressed Copy on the prompt for all Performance issues on a phone, and nothing was copied. The prompt has 507,474
characters. It was tried at that size in Safari on the iPhone simulator with iOS 27.2.

| Cause | Proof | Fix |
|---|---|---|
| The page froze for about 5 seconds while the code got its colors, and a press in that time had no effect until the end | Measured. Coloring adds about 5,100 words to the page. One style rule made Safari check the whole page after each of them, 0.8 ms at a time. The rule had `:last-child` inside a `:has()` before a sibling. Chrome isn't affected | The rule no longer needs `:last-child`, because every paged section ends with its pager. The page is busy for about 1 second. 840 section headings on 148 pages keep their space. A test refuses such a rule |
| A copy that Safari refuses inside a dialog failed without a word | Measured with a refused clipboard. The second way to copy used a field outside the dialog, and the dialog took the focus back | The field stands inside the dialog. If that is refused too, a dialog shows the whole text, selected. In the simulator, one tap and **Copy** took all 507,474 characters |
| Evan's own phone refused the copy | Not proved. Nobody saw the button or the phone's browser | Covered by the row above, and by **Share**, which takes the place of Download on a phone and needs no clipboard |

- **One helper:** `apps/web/src/lib/clipboard.ts` is behind every copy control of the web. It starts the copy within the
  press. Two controls, **Copy link** for an invite and the invite in the share menu, create the link first, so they pass
  the link as a promise. Some versions of Safari refuse a copy that starts after a request.
- **The dialog:** `UncopiedTextDialog` is mounted once beside the toasts. A store holds the refused text, because a copy
  can start in any component. The dialog closes with its page.
- **Share:** the sheet takes the markdown file, not its text, because a file of 508 KB goes to an agent's app, to Files
  or to a computer over AirDrop. If the sheet doesn't open, the browser downloads the file.

### 42. Seven short pages explain Inspections

The one docs page about Inspections has 15,388 words and no picture on `main`. Evan asked for short, concise
descriptions in the format of our other docs, with pictures, and for each language's logo.

| Page | What it explains |
|---|---|
| Health Code Inspections, at its old address | How an Inspection works, the four kinds, and how to start one |
| What each inspection checks | The subjects and severities of each kind |
| Report card and README badge | The score, the badge, and an Inspection that stops early |
| Issues and fix prompts | The statuses, the prompts and the Binder |
| Languages in inspections | What Carl follows in each language, and the limits |
| Costs, models and schedule | The estimate, the limits, the models and the plans |
| Private repositories | Where the code goes, and who sees the results |

- **The sidebar** has a section of its own for them, and **Take over an inspection** moves there. The first page keeps
  its address, because the app, the README and other sites link it.
- **What left:** worked examples of a score, the fix commands of each language, and limits that a reader meets in the
  report anyway. The seven pages have about 8,400 words.
- **What was wrong:** the old page said that a partial badge shows the word "partial", which it never does, and that
  Fable reviews the issues of every model. Claude Opus reviews its own issues.
- **The logos** come from `simple-icons`, which the docs already use. A plugin draws them at build time, so the Markdown
  stays plain for the docs search, the chat and the llms files. The package has no logo for Java and C#, so they show
  OpenJDK's and .NET's. A test fails if the source reader parses a language without a section and a logo.
- **The pictures** show sample data of a made-up repository. The two that the release note of v0.29.0 also shows stay as
  they are, because that page reads them from `main`.

*Rejected:* one page with fewer words. A reader who looks up one language would still scroll through the rest.

### 43. Whoever starts an Inspection pays for it

Evan saw a price of $153 to $265 in the Inspect window of a Topic that belongs to another account, and the full
Inspection was closed to everybody but the owner: "if i see the cost there i should pay it because i approved it and i
should be able to pay for a full inspection too. it comes out of the person who triggered it's budget just like topics
do." A manual Scan already bills the person who starts it.

**Two questions, two answers.** Whose code it is decides who reads it: the Topic owner's billing choice, which is our
platform's models or the owner's own key. Who starts it decides whose Budget pays.

| The Topic runs on | Who starts it | Who pays | Full Inspection |
|---|---|---|---|
| The platform's models | A person | That person, for the models, the podcast episode and the film | Open to whoever may start one |
| The platform's models | The schedule or a push | The Topic's owner | If the plan of the read asks for it |
| The owner's own key | Anybody | The owner: the key for the models, the coffee fund for the podcast episode and the film | The owner alone |

- **An own key stays as it is.** Our privacy page promises that every model call that reads the code runs on the owner's
  account. A teammate's own key never reads the code of somebody else's Topic.
- **The plan and the Budget of the payer count.** `isInspectionCoveredByPlans` asks for the owner's plan as before, and
  for a plan with inspections if somebody else pays. The estimate asks first, so nobody waits for a price that they
  can't use. The start asks again, and holds the amount on the payer's Budget.
- **Nobody pays for a price that they didn't see.** A start without a confirmed estimate is refused for everybody but
  the owner. A confirmation is signed for one person, one commit and one price.
- **The work stays with the Topic.** The baseline, the file notes, the Journal and the finished Skill reviews belong to
  the Topic's owner, whoever paid. So the next Inspection is incremental. `readInspectionExecution` returns that owner
  as `topicOwnerId` beside `billedUserId`.
- **An interrupted Inspection can be finished by somebody else.** The new one goes on with the saved steps and pays for
  the rest. The one limit is a takeover: nothing from before it is continued.
- **Sums.** The pages of a Topic show the owner only what the owner paid. A teammate finds their share in the month on
  the account page. The admin's views add up both.
- **The names on the wire stay.** `ownerFull`, the header `X-Inspection-Full` and the stored read reason `owner` keep
  their names for installed apps and stored rows. They mean "a full one, on request".

| Promise | Test |
|---|---|
| The person who starts a full one is billed, the owner isn't, and the saved model stays | `inspectionBilling.integration.test.ts`, with an owner who has no Budget left |
| A missing plan, a short Budget or an unseen price starts nothing and writes no row | The same file, `startInspection.test.ts` and `inspectionsRoute.test.ts` |
| An own key is used and paid by its owner alone | The same file, in both directions |
| The next Inspection still reads one changed file | `teammateInspections.integration.test.ts` runs both and counts the requests |
| A closed account takes no report along and bills nobody else | `closedAccountReports.integration.test.ts`, with an Inspection under way |

*Rejected:* a switch "Teammates can start Inspections" for owners. Nobody spends an owner's money anymore, so there is
nothing to switch off.

### 44. The Inspect window has a model select

- **The place:** left of Cancel and Inspect, across from them, on web and mobile. It is the select of New inspection and
  Edit inspection. At the width of a phone it takes a row of its own above the buttons.
- **The saved model is chosen at first.** Another choice counts for this Inspection alone, for the owner too. Edit
  inspection stays the place that saves a model, and the schedule uses that one.
- **A change** stops the request that is under way, shows the estimating line with its shimmer, and then the new prices.
  The choice between incremental and full stays. A late answer to an earlier choice is dropped.
- **Security** lists Claude Opus 5.6 alone. An own key shows no select, because its owner chooses the model with the
  key. The server checks both again.
- **The line above the buttons** says who pays: "Your coffee fund pays for this inspection." If the price is over the
  person's Budget, it says by how much. On an own key it names the key and the owner's coffee fund.
- **The request** names the model in the header `X-Inspection-Model`. An installed app sends none and gets the saved
  model, as before. The answer names the model that the price is for.

*Rejected:* a saved default for each person. The Topic has one schedule and one model, and a second place to save it
would hide which one counts.

## Bugs found in the code that this touches

**Fixed here:**

- npm documents above 32 MB can't be read, so Tech Stack has no answer for `vite` (39 MB), `prisma` (44 MB) or
  `drizzle-orm` (65 MB). The limit becomes 100 MB. The Skills' own reader stops at 75 MB and takes the same constant,
  because `drizzle-orm` has a Skill. The weekly list reads npm documents one at a time.
- Vite has no notes in Tech Stack at all. Its repository tags Vite as `v8.4.6` and its other packages by name, and the
  reader expects `vite@8.4.6`. If a package in a folder has no tag with its own name, the reader now looks at the bare
  tag of the newest version. If the `package.json` in that folder at that tag names this package and this version, the
  bare tags are its own. Its headings also put the version inside `<small>`.
- Places 8, 13, 14 and 15 of decision 19, and the server's default of 10 Findings for a new Skill.
- The living `scan-calendar` spec names the package icon for Skills. The code shows CpuAi.
- A changelog hides the releases that it doesn't name yet, and a package in a folder gets no release page with a bare
  tag (decision 24).
- A Skill never saw what stands after the first 12,000 characters of a version's notes, such as the behavior changes of
  go-redis 9.24.0 (decision 24).
- A Scan's job refused the release page of an npm package in a folder, such as Vite's, because only the guide search
  read those pages.
- The public count of a Skill added up the same changes for each version of the writer (decision 23).
- The release of a section was read from the last version number in its first two lines. So "Minimum required Go version
  is now 1.25" could bind a section to a wrong release. A first line that names only a release now decides.
- A section lost the headings above its own, so "Android specific" stood without "Breaking". A heading without text cost
  a request of its own.
- The guide of an older major version, or a release page that newer ones push off the list, blocks a Skill at its daily
  check (decision 24).
- Vite writes the headings of its patch releases inside `<small>`, so the changes of 8.4.1 to 8.4.6 fell under the
  preview above them and were lost.
- npm's short form of a repository, such as `vercel/next.js`, was not read.
- The public checker finds no minimum version for a NuGet package whose assembly has another name, such as NUnit.
- A lockfile between a workspace and the repository's root is never found, and a picked folder misses the manifests
  between them (decision 27).
- A full read after a change of Carl's rules says "The selected workspaces changed." It gets its own reason (decision
  33).
- The unique index `topics_id_owner_unique` serves nothing (decision 31).
- An admin can make an invite for an Inspection that they can't open, and accept it (decision 35).
- Attachments and viewer counts asked for a right with a Topic that they had read without its kind, so the rule for a
  private Inspection was skipped there.
- A Topic Post's page on an Inspection could offer a comment share that the server refuses.
- The page of an Inspection asked for the Topic's Personal sources for each of its editors, which the server always
  refuses.
- The findings eval counted the judgments of a read on Opus as calls of a wrong model.
- MCP titled an Inspection's notes "Tasting notes" and labeled every suggested Topic "Topic".
- A package whose tags have no `v` had its changelog looked for at `v<version>`.
- A Skill of a Maven package whose newer versions name a flavor, such as Guava's `33.8.0-jre`, followed the last version
  without one.
- PyPI's document of a whole project can be larger than the reader's 8 MB, so `aiohttp`, `coverage`, `hypothesis` and
  `grpcio` lost their GitHub link. The reader takes the document of the newest release.
- A Go version from before a module's first go.mod counted as its newest (`k8s.io/client-go`), and a version that the
  proxy lists but can't return ended the read (`github.com/Masterminds/semver/v3`).
- npm's `engines` field as a list ended the read of `lodash` and `jsdom` in Tech Stack.
- The time to read an HTML page or file grew with the square of its size if its tags were never closed, and numeric
  entities stayed as written. One page of 5 MB could hold a worker for an hour. `htmlToMarkdown` reads each character
  once now, and it no longer takes a `<link>` for a list item or a comment for text.
- The HTML reader also ran the cells of a table and nested blocks together as one word, ended a tag at a `>` inside a
  quoted attribute value, and ended a script at a tag such as `</scripture>`.
- One null character in the title or the text of a page failed the whole Scan, because Postgres refuses it.
- The last line of a long release note was read only up to the character limit, so half a sentence could count as a
  change.
- A link preview that is read again kept the page's old image if the page has none now.
- The strict check of a Topic Post's image called a file without any frame clean. It counts as not checked now.
- Joining a Team could deadlock with a Topic that leaves another Team for this one.
- The edit form of both apps offered "public" for a Security Inspection on a public repository, which the server always
  refuses.
- Two Skill entries of one release shared a React key in the info box of an issue, so one of them could show the text of
  the other.
- An Inspection that ran while a release changed the file rules or a scanner kept its read for three languages alone, so
  the next one read everything again (decision 28).
- A new version of a scanner ended an interrupted full read, although the next attempt runs the scanners again. Its
  saved verdicts were paid for a second time (decision 28).
- Two quick taps on **Share** also copied the link, because the browser refuses a second sheet beside an open one.
- A repair of a Skill entry that came back with two entries was paid again until the Skill's $10 were gone. So was a
  short section whose answer was cut off. Each ends after three answers now.
- The time to find the links of a package's documentation site grew with the square of the page's size. A page of 1 MB
  with links that are never closed took two minutes.
- An example for a Skill could reach another module through a text, as in `getattr(pkg.adapters, "os")` or
  `("shell_" . "exec")("id")`. The container has no network and no rights, so the harm was a false proof. The app
  refuses such an example now. The public checker still accepts it, and its list needs the same names.
- The hint of a Finding's row covered the far right of the row above (decision 15).
- The info box of an Inspection called its film "Coffee Break film", its failed recording said "Coffee Break podcast
  failed to record.", and the docs said that its film shows in "Coffee Break Cinema". All three name the Health Code
  film or podcast now.
- The public checker expected Go's error lines without a leading `./`. It refused every Python package with a
  dependency such as `httpcore==1.*`, with an extra or with a needed marker, downloaded only the direct dependencies of
  a Python package, and accepted only wheels that are pure Python.
- The Skill writer paid the full price for its fixed instructions on every request. They are cached now.
- The list of users in Manage admins couldn't be scrolled on a phone (decision 32).
- The rule for a typed email address of an invite stood in five copies. Now one schema holds it.
- Every admin saw the Inspections of other people that aren't public, with name, image and latest episode, on a profile,
  in the news, in Activity and in the console. An admin could also list the notes of an Inspection that they can't
  open, and edit other people's private and team notes, which the living spec already refused (decision 35).
- An author's own Topic Posts on an Inspection that they can't open any more still showed with the Topic's name.
- The search showed every admin the name of other people's Inspections, with their podcast episodes and Topic Posts. It
  also showed the title and the summary of a Topic Post about a private repository to the people who may open it, while
  the living spec keeps such an Inspection out of every search (decision 35).
- A scheduled Inspection started although its schedule was paused after the sweep had chosen it (decision 34).
- The README badge of a partial Security Inspection could count its open issues for everybody. The living spec allows
  the type and the score alone.
- Two older tests left state behind, so the suite passed or failed by the order of its files.
- The sign-up page's **Log in** link forgot the page to return to, and the link in the verification email led to the
  home page (decision 33).
- The tooltip of the update count was cut off in a narrow window, and one very long word of a finding's title ran out of
  the info box on a phone.
- One style rule made every change of a page slow in Safari, and a copy that Safari refuses inside a dialog failed
  without a word (decision 41).
- **Invite by link** with Gmail, Outlook, Yahoo or Proton opened an empty tab and replaced the CarlNotes page with the
  composer, because a browser returns no tab for a window opened with `noopener`.
- The search field of a dropdown inside a dialog didn't take the keyboard until it was clicked: the tags and the Teams
  of the Topic form and the people in Manage admins. The dialog took the focus back. `focusSearchField` sets it once the
  dropdown is open.
- **Edit topic** and **Edit inspection** had no **Paused** switch if they were opened from the Topic's own page, because
  the page's data left the pause out. A new owner could not resume the schedule there.
- An Inspection without any result to publish never ended its workflow, and neither did a podcast script without a
  chapter. Temporal ends a workflow only for a failure of its own kind and repeats the step after any other error.
- The smoke test of the GitHub App failed on main. It expected 404 for everybody after a repository's access ends, while
  the owner gets a recovery page since an earlier change.

**Listed, not fixed:**

- Tech Stack reads the first 300 releases of a repository. The fix changes paid results of customers and needs its own
  eval. A free check on December 31, 2026 shows that `ai`, `@tanstack/react-start` and `@tanstack/ai` don't need it:
  they get the notes of every version between ours and the newest from their own changelogs. Vite got none, for another
  reason. That one is fixed here, and the same fix gives `react`, `react-native`, `@babel/core` and `@temporalio/worker`
  their notes. Three more packages of our own stack get none. `hono` has more than 300 releases. `zod` and `drizzle-orm`
  live in a folder that their npm record doesn't name. The same proof can cover all three: look for the package at the
  bare tag in the root and in the usual folders.
- `toml` and `toml_edit` add a build part to every version, such as `1.0.0+spec-1.1.0`. The shared version rule counts
  those as no stable versions, so neither crate can join the list.
- Four Swift repositories moved and can't be read under the name that manifests still use: `apple/swift-docc-plugin`,
  `apple/swift-syntax`, `kylef/stencil` and `stephencelis/sqlite.swift`. `swiftlang/swift-cmark` has too many tags.
- Maven repositories with many artifacts, such as Guava's and JUnit's, get no notes in Tech Stack without proof that a
  tag is the artifact's own.
- On an ordinary Topic a Finding stays if a later review calls its page unsafe. On Open Source Releases it goes.

## Where the story and the code differ

| The story says | The code or the source says | This change |
|---|---|---|
| Download counts from the registries or deps.dev | No usable list for npm, Go and Maven, and deps.dev is closing its counts | Direct use in public repositories |
| Requests send no key | GitHub's search needs a token | The app's own token without permissions, to GitHub alone, as Tech Stack does |
| Swift may come later | Swift is enabled on main | Covered now |
| The finding's existing menu | Text buttons and no menu | A button at the far right of the row and in the info box |
| One tap and no dialog | The tap starts paid work of up to $10 | Evan asked for a confirmation |
| A line and a link in the Skill section, "How CarlNotes Skills work" | The section is empty on a new Skill | Evan moved the link under the name: "How CarlNotes inspections work", also on Inspections |
| A Releases section | It would hold that line alone | Evan dropped it |
| Two buttons beside a Topic's name today | Only the podcast's play button | The film button from the episode's row joins it |
| Drop four unused parts | Three are still named by the previous release's reads and writes | One drop now, three later |
| The folders of carlnotes/skills are one GitHub request away | The organization refuses our token | Its public archive, without a token |
| `topicKind` is free | The feed's filter query has that name with plural values | The query keeps its name on the wire, the code calls it `topicFeedKind` |
| `releases` is free | It names the app's own release notes, their table and page | Code says `releasesTopic` and `majorRelease` |
| Link posts "send no email" | They also start a paid Discussion and join news, lists and the review context | Decision 17 leaves those out |
| A page can be noindex, follow | A page that is not indexed says noindex, nofollow today | One new field on the page head |
| The Go grammar of the source reader decides what an example may hold | The public checker has no source reader | Go's own `go/parser` there, and one list of cases for both |
| Kafka's notes for 2.15.0 and 2.15.1 name changed behavior | They do so only under Fixes, which the writer never sees | Decision 23 |
| Two places stop at the nearest `package.json` | Four do | One rule for all four |
| An offer uses the invite quota | An admin's invites have no limit | 20 offers a day |
| Followers move along, and nobody but the recipient sees a Security finding | The old owner invited those followers | They stay on public repositories and go everywhere else |
| The old owner becomes a follower who can read | Only a role opens a `private` Topic | It becomes `invite` if its repository is public |
| The new owner can remove the old one | An owner removes a follower through an invite row alone | The old owner gets an accepted one |
| Another model is a reason for a full read on the page | Part 2 takes that reason away | The model that did the first read stays selected, and no text is needed |
| A notification in the app | There are counts and the Activity page, and no list of notifications | A count and an entry there |

## Risks / Trade-offs

- **Popular on GitHub is not the same as popular in companies.** Java and .NET projects are rarer among starred
  repositories, so their registries weigh less than they do in companies → the weight is one number in the code, the
  hand-off shows the list with and without it, and the live run is checked by hand.
- **Swift's counts are thin,** 19 and 15 repositories for its two packages, and a package that is newer than the repo's
  copy of the Swift Package Index is missing → the limit of 10 stays, an admin can turn a package down, and the
  Inspection guide says how to refresh the copy.
- **GitHub changes its search or its limits** → the list keeps its last good answer, and the Scan's record says so.
- **The clean-up touches more than 100 files** → it lands first and alone, with no visible change, and the counts,
  filters and texts of the other kinds are compared before and after.
- **File notes, leads and the Skill writer change in other sessions at the same time** → place 9 and the rename of
  decision 29 wait until those three fixes are on main and taken in. If main takes a migration number of this change,
  this change's files are renumbered.
- **An incremental read on a second model trusts what the first model covered** → that is the owner's wish. The evals
  measure what the second model misses.

- **A reader of an owner column is missed** → the new property names make the compiler list all of them, and the tests
  read every cost and every page from both accounts.
- **The copy of the notes is slow for a very large repository** → 40,000 notes take 10.6 seconds, and a copy that stops
  goes on with the next press.
- **A company on the free plan can't make an ordinary Topic after a takeover,** because an Inspection counts against its
  one Topic → it can read everything at once, and the choice is listed below.
- **The rename touches files that "Speed up large Inspections" changes too** → it comes after that work is taken in, and
  it changes names alone.

## Migration Plan

1. The pull request of the public checker merges (decision 25).
2. The release job runs 0252: the enums, columns, checks, index and trigger, and the filled values.
   Then it runs 0253, the table of the offers and one dropped index, 0254, the model's new name in the
   recommendations, and 0255, the empty column `taken_over_at`. Each opens with the lock limit that the repo asks for.
   Nobody runs them on the shared database before the release.
3. The app, web and worker services replace the previous release. Its rows without a kind get one from the trigger.
4. The prompts are synced.
5. An admin taps Releases on production. No Topic is made by the migration. Until an admin makes the first offer,
   nothing about an owner changes.
6. When our post is live, one constant changes. The next Scan of each Skill then publishes the link Topic Post.
7. A later release drops the three columns, the index and the trigger. With Evan's approval it also drops the table
   `topic_video_sections`.

**Rollback:** the previous release runs on the new schema, because every new column is nullable or has a default. It
shows Open Source Releases as an ordinary Topic. The old worker skips a kind of Source that it doesn't know, finds
nothing and applies the old findings limit, so the next weekly Scan could remove Findings that a Skill keeps. Skip that
Scan on the calendar before a rollback. It calls the address of an offer an unknown invite. Inspections that were taken
over keep working, but the previous release shows the old owner's costs to the new one, and it would delete the moved
reports with the old owner's account. So no former owner's account may be closed during a rollback. It also brings back
the pages and searches through which every admin reads other people's Inspections (decision 35). A former owner is an
admin, so go forward with a fix in place of a rollback once a Security Inspection or a private repository has moved.
An Inspection that a teammate pays for still publishes its report under the previous release, but it gets no podcast
episode and no film, the owner's next Inspection finds none of its file notes, and the report goes with the teammate's
account. So let those end before a rollback, and close no such account during one.

## Open Questions

None stop the build. These are the choices that Evan may want to turn, each with the default that this change takes.

| # | Choice | Default |
|---|---|---|
| 1 | Which settings of Releases are fixed | Visibility, weekly, findings limit and Source. Everything else is open |
| 2 | A guaranteed place for each registry | No. A weak package would take it in a quiet month |
| 3 | An advantage for a package that is already on the list | 0.1 point, about five weeks |
| 4 | ecosyste.ms as a paid source | No |
| 5 | Who rates on Releases | An admin alone |
| 6 | Where our link Topic Post shows | On its Topic's page and its own address, with no Discussion |
| 7 | That post if the Topic stops being a Skill | It stays as an ordinary link post |
| 8 | "The same version" of a family | The same major version within 24 hours |
| 9 | Versions named after a year | No major versions |
| 10 | A Kotlin package that nothing marks as Kotlin, such as Koin | Java Skills, and an admin can move it |
| 11 | Repositories with more than 300 releases | Listed, not fixed |
| 12 | The Team of Releases | The admin's default Team, or the Team page that the menu was opened from |
| 13 | An own key that is replaced during a read | The read ends, as today |
| 14 | A fix that a program could prove, such as `ErrMsgTimedOut` | Counted, no entry |
| 15 | Rust features in one check | One |
| 16 | A package that a release removes as a whole | Listed and not covered |
| 17 | The words that pick a release page | The four of today. A longer list reads 93 pages of Hono in place of 27, and 24 are kept |
| 18 | Offers a day | 20 |
| 19 | Followers of a Security Inspection or a private repository | They leave with the old owner |
| 20 | Open invites of the old owner | They end |
| 21 | Open issues on the takeover page | The first three of each Inspection |
| 22 | No thanks on the takeover page | Yes, so that the sender hears of it |
| 23 | An offer of several Inspections, one of which the person already has | Nothing moves. The page names it, and the sender can offer the others |
| 24 | A free account's Topic limit after a takeover | Unchanged: the Inspection counts |
| 25 | How much the size of a registry counts | As much as the place in it. The appendix shows the list without it |
| 26 | Who pays on a Topic whose owner uses an own key | The owner, as before, and only the owner starts a full one |
| 27 | A teammate without an Enterprise plan | They can't start an Inspection on the platform's models. Until now the owner's plan was enough, because the owner paid |
| 28 | The model that is chosen in the Inspect window | It counts once. Edit inspection saves one |

## Appendix: sources and their terms

All terms were read on December 31, 2026.

| Source | What it gives | Why CarlNotes may use it |
|---|---|---|
| GitHub GraphQL API | Popular repositories with their manifests, release texts, changelogs | The Terms allow API use, also by commercial products, without excessive requests or shared tokens. The Acceptable Use Policies say that collecting through the API is not scraping. 5,000 points an hour, and a Scan needs under 200 |
| npm registry | Versions and dates of a package | The Open Source Terms allow the public API for commercial projects, up to about five million requests a month |
| PyPI | Versions, dates, yanked flags | The API terms forbid only excessive use and spam |
| crates.io index | Versions, dates, yanked flags | Open to all without a limit on the index. The API allows one request a second with a named client |
| Packagist | Versions and abandoned flags | Open to all with a named client and at most ten requests at once |
| NuGet V3 API | Versions, dates, listed and deprecated flags | The supported public interface. A clause in another section forbids building a mirror, which this is not |
| RubyGems API | Versions, dates, yanked flags | Open to all, ten requests a second |
| Go module proxy and pkg.go.dev API | Versions, dates, retractions | Google's public services with no extra terms |
| Maven Central | Versions and dates | The terms of March 31, 2026 allow reasonable use. Commercial use there means publishing, and Tech Stack reads it already |
| Swift Package Index list | Which GitHub repositories are Swift packages | Apache-2.0. The repo already holds a copy with 13,591 repositories, so the Scan sends no request. The Skills docs page credits it |

CarlNotes stores only a package's name, version, dates and score and a link to the maker's page. The note is its own
text.

## Appendix: the list with and without the size of a registry

Both lists come from the same counts of December 31, 2026. The first 20 are the list, and the next ten wait for a free
place. Both runs of January 1, 2027 against the live registries have the same first 20 in both columns.

| | With the size of a registry (kept) | Without it |
|---|---|---|
| 1 | npm typescript 7.0.2 | npm typescript 7.0.2 |
| 2 | PyPI pillow 13.0.0 | Packagist phpunit/phpunit 13.0.0 |
| 3 | npm eslint 10.0.0 | Swift swiftlang/swift-syntax 604.0.0 |
| 4 | npm vitest 5.0.0 | NuGet Microsoft.Extensions.DependencyInjection 11.0.0 |
| 5 | PyPI httpx 0.29.0 | PyPI pillow 13.0.0 |
| 6 | PyPI openai 3.0.0 | RubyGems simplecov 1.0.0 |
| 7 | PyPI ruff 0.17.0 | npm eslint 10.0.0 |
| 8 | npm lint-staged 17.0.0 | Packagist guzzlehttp/guzzle 8.0.0 |
| 9 | Packagist phpunit/phpunit 13.0.0 | Swift apple/swift-crypto 5.0.0 |
| 10 | NuGet Microsoft.Extensions.DependencyInjection 11.0.0 | npm vitest 5.0.0 |
| 11 | Swift swiftlang/swift-syntax 604.0.0 | PyPI httpx 0.29.0 |
| 12 | Packagist guzzlehttp/guzzle 8.0.0 | NuGet xunit.runner.visualstudio 4.0.0 |
| 13 | NuGet xunit.runner.visualstudio 4.0.0 | PyPI openai 3.0.0 |
| 14 | npm rollup 5.0.0 | PyPI ruff 0.17.0 |
| 15 | crates.io itertools 0.16.0 | npm lint-staged 17.0.0 |
| 16 | npm @babel/core 8.0.0 | Packagist laravel/framework 13.0.0 |
| 17 | Swift apple/swift-crypto 5.0.0 | RubyGems mocha 4.0.0 |
| 18 | crates.io sha2 0.11.0 | RubyGems webmock 6.0.0 |
| 19 | RubyGems simplecov 1.0.0 | RubyGems json 3.0.0 |
| 20 | crates.io base64 0.23.0 | crates.io itertools 0.16.0 |
| 21 | npm sass 2.0.0 | NuGet NSubstitute 6.0.0 |
| 22 | Maven org.sonatype.central:central-publishing-maven-plugin 0.12.0 | crates.io sha2 0.11.0 |
| 23 | crates.io parking_lot 0.13.0 | crates.io base64 0.23.0 |
| 24 | Packagist laravel/framework 13.0.0 | Packagist orchestra/testbench 11.0.0 |
| 25 | PyPI huggingface-hub 2.0.0 | Maven org.sonatype.central:central-publishing-maven-plugin 0.12.0 |
| 26 | npm globals 17.0.0 | crates.io parking_lot 0.13.0 |
| 27 | NuGet NSubstitute 6.0.0 | Maven org.jetbrains.kotlinx:kotlinx-datetime 0.9.0 |
| 28 | Maven org.jetbrains.kotlinx:kotlinx-datetime 0.9.0 | Maven com.puppycrawl.tools:checkstyle 14.0.0 |
| 29 | PyPI pandas 3.0.0 | npm rollup 5.0.0 |
| 30 | PyPI mcp 2.0.0 | RubyGems puma 8.0.0 |

## Appendix: sketches of a transfer

The words are drafts. Every part is a component that exists: the dialog, the search list, the checkbox, the report card
and the invite page.

**The menu item and its modal.** The item is "Transfer inspection", between Share topic and Delete topic.

```text
 Transfer inspection                                      ×
 acme/shop
 ┌──────────────────────────────────────────────────────┐
 │ Find a person by username or email                   │
 └──────────────────────────────────────────────────────┘
   jo           jo@acme.dev                 ← a user
   jo@acme.dev  No account yet              ← an address alone

 ☑ Performance   ☑ Code Quality   ☑ Tech Stack
 ☑ Security      The new owner will see its findings.

 Moves: the page, reports, findings, history and followers.
 Stays: what you paid, your keys, your chats and notes.
 The first full read counts until March 14, 2027.
                                          [ Send offer ]
```

```text
 Transfer inspection                                      ×
 acme/shop is offered to jo@acme.dev
 Performance, Code Quality, Tech Stack and Security
 The offer ends on January 30, 2027.
                                            [ Withdraw ]
```

**The takeover page for a stranger, on a desktop.** The report cards stand side by side, and below each other on a
phone.

```text
                        acme/shop
          The first full Inspection is already done
          evan offers it to you until January 30, 2027

 ┌─────────────┬─────────────┬─────────────┬─────────────┐
 │ Performance │ Code Quality│ Tech Stack  │ Security    │
 │     82%     │     91%     │     74%     │ Sign in     │
 │  14 issues  │   6 issues  │  9 upgrades │ to see it   │
 └─────────────┴─────────────┴─────────────┴─────────────┘

                     [ Take it over ]
```

**The same page for the recipient, on a phone.**

```text
 acme/shop
 The first full Inspection is already done

 Performance                82%
 14 open issues
  · High    Orders load once per row
  · High    No index on orders.shop_id
  · Medium  Images resize on every request
 Next run  Estimate: between $4 and $9
 …Code Quality, Tech Stack and Security, the same way

 You get every report, the history and the Fix Prompts.
 The next run reads only what changed since December 14.
 It needs the Enterprise plan or later.
 Nothing runs and nothing is charged until you start it.
 evan can still read along until you remove them.

 [        Take it over        ]
           No thanks
```

A full read shows its reason above the estimate: "Next run: a full read. The last full read was at least 90 days ago.
Estimate: between $60 and $90". A private repository without proven access shows "evan offers you the Inspection of a
private repository" and one button, Connect GitHub.

**The email.**

```text
 Subject: evan offers you the inspection of acme/shop

 The first full inspection of acme/shop is done
 evan ran it on CarlNotes and hands it over to you.
 Performance 82% · Code Quality 91% · Tech Stack 74%
 A Security inspection is included. Sign in to see it.

 [ See the report ]

 The offer ends on January 30, 2027. It is for this address.
```
