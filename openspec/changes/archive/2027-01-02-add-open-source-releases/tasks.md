# Tasks

The parts are built in this order, and each one ends with its own check and its own commit message. "Decision" means the
numbered decision in the design. Every test that needs a database runs on its own one, never on the shared one.

# Part 1: Open Source Releases

## 1. One stored kind

- [x] 1.1 Read `logs/story-prompt.md` and `logs/story-prompt-additions.md` again, take in the newest `origin/main` and
  check each file that the design names. Verify: `git merge-base --is-ancestor origin/main HEAD` passes, and the design
  lists each place that moved.
- [x] 1.2 Add the enums, columns, checks, index and trigger of decisions 1, 3, 4 and 17 to `packages/db/schema/`, take
  out the three unused columns and write migration 0252, which fills the kinds and the Team languages. Verify:
  `packages/db/migrationRules.test.ts` passes, and `bun run db:replay <base commit>` finds no difference on its own
  databases.
- [x] 1.3 Let the comparison of model and database accept exactly the three columns and the index that wait for their
  drop. Verify: a test in `packages/db/` fails once a fourth name is missing from the model.
- [x] 1.4 Test the migration in `packages/db/topicKinds.integration.test.ts`: each existing Topic gets its kind, and so
  does a row that the previous release writes or edits during the deploy. The database refuses a Topic that is both an
  Inspection and a Skill, and a second Releases Topic. Twelve Skills Teams get their language by today's names, C#
  Skills among them, and Javascript Skills gets none. Verify: `bun run test:inspection-integration` passes with it.
- [x] 1.5 Write the kind in `createTopic.ts`, `createInspectionTopic.ts`, `packageSkill.ts` and the seed. Verify: tests
  show that a Topic becomes a Skill with a package and an ordinary Topic without it.
- [x] 1.6 Add the kinds, the Releases Topic, the major release and the explainer Topic Post to the domain-model skill.
  Verify: `bun scripts/check-agent-parity.ts` passes, and the new code uses only those names.

## 2. One definition per kind, with no visible change

- [x] 2.1 Before any change, record the texts, icons, filter values, counts and feed values that today's helpers give
  for the three kinds in `packages/contracts/topicKinds.test.ts`. Verify: the test passes on the code as it is.
- [x] 2.2 Write `packages/contracts/topicKinds.ts` as decision 2 says. Verify: the recorded values of 2.1 come from the
  definition, an unknown kind reads as an ordinary Topic, and an answer without `topicKind` falls back to the two older
  fields.
- [x] 2.3 Add `topicKind` beside `inspectionKind` and `packageSkill` in the API and MCP answers. Verify:
  `scripts/check-contract-freeze.ts` passes, and a test reads each new answer with the schema of app version 0.1.0.
- [x] 2.4 Call the feed's filter `topicFeedKind` in code and keep its query name and values on the wire. Verify: a test
  parses every value in `contracts/0.1.0.json`.
- [x] 2.5 Replace the guesses in `packages/contracts` and `packages/core` and delete the helpers that this leaves
  unused. Verify: the tests of both packages and knip pass.
- [x] 2.6 Replace them in `apps/api`, the MCP tools included. Verify: the API tests and the MCP smoke test pass with
  unchanged expected texts.
- [x] 2.7 Replace them in `packages/db`, `packages/models`, `packages/pipeline` and `apps/worker`. Verify: their tests
  and the workflow bundle check pass.
- [x] 2.8 Replace them in `apps/web` and `apps/mobile`, each with one map from icon name to icon. Verify: the web
  stories of ordinary Topics, Inspections and Skills match their baselines, and the mobile parity checks pass.
- [x] 2.9 Add the structure test `scripts/topicKindChecks.test.ts` with its short list of allowed places. Verify: it
  passes on the repo and fails on a fixture for each of the five patterns.

## 3. The Team of a language

- [x] 3.1 Find a Team by its stored language and store the language when an admin saves the Skill form. Verify: tests
  show that a renamed Team still gets the next Skill, that a second Team for a language is not stored, and that no code
  compares a Team's name.
- [x] 3.2 Work out the language of an npm and of a Maven package from its own metadata. Verify: tests with recorded
  documents put a plain npm package, a Vue one, a Svelte one, a Java one and a Kotlin one into the right Team.

## 4. The package of a Finding

- [x] 4.1 Write the one function that compares two packages and the one SQL condition for "a public Skill follows this
  Finding's package". Verify: tests cover equal keys, a Go major at `/v2`, the same name in another registry and a
  look-alike name.
- [x] 4.2 Add that condition to the exemptions of `filterTopicFindings`, and let it remove Findings that are neither
  chosen nor exempt first. Verify: tests show 25 Findings with 20 places full and five Skills, a Finding that counts
  again once its Skill is deleted, and a bookmarked, rated or commented one that stays.
- [x] 4.3 Read who may rate from the definition, in the API, the MCP tools and both apps. Verify: tests show that a
  follower and a Team leader can't rate on Releases, that an admin can, and that nothing changes on other Topics.

## 5. The choice of packages

- [x] 5.1 Write the small reader for GitHub's GraphQL API with the public read token. Verify: tests on recorded pages
  show three tries, a registry marked as unanswered after them, and the token sent to `api.github.com` alone.
- [x] 5.2 Write the table of the nine registries with search, file names and parser in
  `packages/pipeline/majorReleases/`. Verify: a test per registry on recorded manifests, and broken, huge or hostile
  manifests give no name and no error.
- [x] 5.3 Export the registry switch of `skillPackageReleases.ts` with an optional repository reader, and let both npm
  readers take documents up to 100 MB from one constant. Count a bare version tag for a package in a folder if the
  `package.json` at that tag proves it, and read a version inside `<small>` in a heading. Verify: the Skill and Tech
  Stack tests pass, and a test sees no request to GitHub. Tests cover Vite's tags, a bare tag of another package and one
  that can't be read, and a free live check gives every version of Vite between ours and the newest its notes.
- [x] 5.4 Write rule 2. Verify: tests cover previews, yanked, retracted, unlisted and deprecated versions, a yanked
  `x.0.0` followed by a stable `x.0.1`, a new minor below 1.0, calendar versions and a Go major.
- [x] 5.5 Write rule 3, with every link read through the guarded public fetch. Verify: tests cover the twelve tag
  spellings, the changelog section, the first link of a short release text, the .NET page, a private address behind a
  link and a package without notes.
- [x] 5.6 Group the families. Verify: tests cover `eslint` with `@eslint/js`, two registries of one repository, a member
  with a Skill with and without its own name in the notes, and two versions a day apart.
- [x] 5.7 Read the sizes of the nine registries in one request and write `chooseMajorReleases` with the order of
  decision 7. Verify: tests cover a small and a large registry at the same place, sizes that can't be read, a package
  with a Skill Topic, one with only a folder, one turned down that returns with its next major, 30 that qualify with 20
  shown, one of them getting its Skill, 14 in 12 months and 26 in 24, fewer than 20 in 24 months, and the first five of
  one registry.
- [x] 5.8 Add the Source kind `package_registries` and its ingester. Verify: tests cover the last good answer for a
  registry, for one package and for the folder list, the Scan's record, the same answers twice, and that no client can
  send the kind.
- [x] 5.9 Check the requests of a whole recorded Scan. Verify: a test fails on a host outside the list, a package that
  no list named, or a header with a key anywhere but at GitHub.

## 6. The review of the chosen pages

- [x] 6.1 Carry package, version and score from the ingester to the review, and review chosen pages alone. Verify: tests
  show that a link in a comment and a Finding with a Skill are not reviewed.
- [x] 6.2 Store the code's score, and refresh score and version before the review. Verify: tests show an unsafe page
  replaced by the next package, and a new major at the same address that loses its rating and is reviewed again.
- [x] 6.3 Add the optional block for a major version to `summarize-resource.md` with its fragment prompt, and register
  both. Verify: a test shows an identical prompt for every other Topic, and the eval has a case whose page tries to give
  orders.
- [x] 6.4 Test eleven Scans in a row on a database. Verify: a Finding whose package gets a Skill keeps note, date, order
  and reactions, makes no new recap line, chapter or news, and gets no second Finding from a later version, while the
  next package takes the free place.

## 7. The Releases Topic

- [x] 7.1 Write `POST /topics/releases` and `GET /topics/releases`. Verify: tests show one Topic after two requests at
  once, its fixed settings after an edit that tries to change them, and a refusal for a person who is not an admin.
- [x] 7.2 Add Releases to the admin menu of New Topic on web and mobile, and hide the fixed settings in the form.
  Verify: tests and stories show the item while no such Topic exists, no item afterwards, and the plain Inspection
  button for everyone else.
- [x] 7.3 Show the rocket and the word Releases wherever a Skill has its mark: menu, badge, cards, search, filters,
  calendar, episodes and the Update button. Verify: one story per place on web and mobile, and the recorded values of
  2.1 are unchanged for the other kinds.
- [x] 7.4 Keep the Skill section and the install button off this page. Verify: the server HTML of Open Source Releases
  holds the link under the name without `nofollow`, and neither a Skill section nor an install button.
- [x] 7.5 Record the new actions in `apps/docs/telemetry-coverage.md`. Verify: a test per action sees its event.

## 8. The Skill in the popup

- [x] 8.1 Load the Skills of a page of Findings in one query and add `skill` to the API and MCP answers. Verify: tests
  count one query for 25 Findings, and show nothing for a deleted Skill or for the same name in another registry.
- [x] 8.2 Draw the Skill row above the Topic row with one shared row component on web and mobile. Verify: tests show
  title, podcast and film button for a visitor, no button before the first episode or film, and no row without a Skill.

## 9. Make a Skill

- [x] 9.1 Fill in title, Prompt, tags, Sources, language and Team on the server. Verify: tests give `zod` the fields of
  the live Zod Skill, and two Temporal packages two Skills.
- [x] 9.2 Write `POST /topic-findings/:id/skill`. Verify: tests show every field after one tap, the same start of the
  guide as for a Skill made with the form, one Skill after two taps at once, the existing Skill after a late tap,
  nothing created with a missing value, and a refusal for a person who is not an admin. Once the fix that starts a guide
  at once is on main, the route calls `startSkillGuide` after its commit, as every caller of `savePackageSkill` does.
- [x] 9.3 Add the button on web and mobile, at the far right of the row and of the title in the info box. It asks first,
  then opens the new Skill, or the Skill form with the missing field marked. View Skill takes its place once the package
  has a public Skill. Verify: tests and stories on both, and a press in a browser on the button of a row above
  an open hint.
- [x] 9.4 Start every new Skill at the highest findings value on the server too. Verify: a test creates one without the
  field.

## 10. The link under the name and our link Topic Post

- [x] 10.1 Link the docs page about Inspections under the name of a Skill, of Open Source Releases and of every
  Inspection, and count `visit_explainer_opened`. Verify: tests read the server HTML of the three kinds and of an
  ordinary Topic.
- [x] 10.2 Move the stored link previews and the strict image check from the API app to the packages. Verify: the link
  preview and link Topic Post tests pass unchanged.
- [x] 10.3 Publish, update and never repeat the link Topic Post, as decision 17 says. Verify: tests cover a Skill from
  the tap, one from the form, one that existed before and Open Source Releases, each with exactly one post and no email,
  a docs address that publishes nothing, a changed address, a deleted post, and a failure that the next Scan repairs.
- [x] 10.4 Keep that post out of the lists, the sitemap and the review context, and mark its page `noindex, follow`.
  Verify: a test per list, and one on the page head.
- [x] 10.5 Rewrite the Skills docs page in the order that the story names, and start the Inspections page with how an
  Inspection works. Verify: each statement is checked against the code, a test ties the article's path to its link on
  the page, and `bun run build:docs` passes.
- [x] 10.6 Check part 1. Verify: the gate passes, the recorded choice gives the 20 packages of the design, and
  `logs/commit-messages.md` holds its message.

# Part 2: a model switch keeps the Inspection

## 11. The model is no reason for a full read

- [x] 11.1 Delete the places 1 to 7 of decision 19 and keep place 12 for old reports. Verify: tests for the decision,
  the preview and the start show an incremental read after a switch, for Performance, Code Quality and Tech Stack,
  between all pairs of models and after three switches in a row. The seven other reasons still give a full read on the
  saved model.
- [x] 11.2 Store the baseline whatever model was saved during the read (place 8), and let a running own-key read keep
  its model (place 14). Verify: tests save another model during a platform read and an own-key read, and both end on
  their own model with a baseline.
- [x] 11.3 Read only the files of the incremental selection on the new model, and carry notes and earlier decisions on
  (places 9 to 11). Place 9 waits until the parallel reads, the end for stuck lead sessions and the faster new Skills
  are on main and taken in. Verify: a full read on Opus, a switch to Fable and one changed file send only that file and
  its neighbors, every other finding keeps its status, and a switch back uses the notes that still match.
- [x] 11.4 Take model, payer and owner out of the key of a finished Skill review, and find one of the previous release
  by its former key (place 13). Verify: tests switch the model, change the owner and start from a stored report of the
  previous release, and none sees a second review of an unchanged pair.
- [x] 11.5 Price the next read on the chosen model. Verify: a test compares the price in Edit inspection, the price in
  the dialog and the read that starts, on mode and model, for each pair.
- [x] 11.6 Keep Security on Opus. Verify: the existing refusals pass, and no client offers another model.
- [x] 11.7 Let the incremental eval start from another model's baseline. Verify: `bun run eval:inspection-findings`
  prints the plan for Opus then Fable, Fable then Opus, and Opus then GPT-6.2 Astra without a paid call.
- [x] 11.8 Correct the Inspection guide and the telemetry coverage. Verify: no page or spec asks for a full read after a
  model change, and `bun run build:docs` passes.
- [x] 11.9 Check part 2. Verify: the gate passes, and its commit message is written.

# Part 3: Go Skills

## 12. A check can look below a module's root

- [x] 12.1 Add `packagePart` to the checks `example` and `removed`, and `peerPackage` to `runtime`, `types`, `export`
  and `storedValue`, in `packages/contracts/packageSkills.ts`. The part joins an entry's id, its proof key and its `api`
  when it is set. Verify: a test reads the published entries of `hono`, `zod` and the Kafka client and gets the same
  ids. npm, Maven, Composer and Swift refuse a part, and every registry but npm refuses a peer. A program must use the
  checked package, also with a peer.
- [x] 12.2 Teach `parse_skill_example` in `crates/source-reader` Go's rules of decision 22, and take the character
  pattern away for Go alone. Verify: one shared list of accepted and refused expressions passes in the crate's tests,
  with a function literal, a channel, a goroutine, an assignment, a second statement, `os`, `net`, `time.Now()` and a
  foreign type inside a literal among the refused ones. The accepted ones hold `context.Background()`,
  `context.TODO()` and `5 * time.Second`.
- [x] 12.3 Change the public checker in its separate clone: the two fields, the confirmation of the part per registry,
  Go's own parser, the helper for a value and an error, the package that the Go image compiles once, the Rust feature
  and the peer in the image key, the minimum version of a NuGet package whose assembly has another name, and the new
  controls of decision 25. Verify: every control passes, one constructor of each of the three Go modules among them.
  Each false claim fails, and so do a call with three results, a second statement, an import of `os` or `net`, an untrue
  claim about an error and an undeclared peer, and the three published folders pass unchanged. Nothing is pushed. The
  branch and its message go into the hand-off.
- [x] 12.4 Measure a first build of the three Go modules inside the checker's limits of one core, 768 MB and 38 seconds
  a command. Verify: one removed name and one constructor of each run through. A constructor that can't run without a
  server is named with the exact reason. If a build is too slow, the image compiles the package once and the measurement
  is repeated.
- [x] 12.5 Give the writer the lines of a fixes section, and let it list those that change what a caller gets or has to
  do, without an entry. Count no change twice after a new version of the writer. Verify: a test in the layout of Kafka's
  changelog shows its fixes in a section of their own. Database tests show that this section is read once, in the first
  read, and that the newest ended guide job and the Scans after it give the count. An entry for a fix is still refused.
- [x] 12.6 Read a guide's pages in one pass, where a later page adds only releases that no earlier one explains, and
  give a guide job the whole notes of a release. Order the sections, filter the lines and name the gaps by decision 24.
  Verify: tests in the layout of the real pages find the page of go-redis with the behavior changes of 9.24.0 and the
  page of `client_golang` 1.25.0. Kafka's guide stays one document. Vite's patch releases keep their own version, and
  Tech Stack's results for its recorded packages don't change.
- [x] 12.7 Find the upgrade guides of Temporal, React, Next.js, React Native, TypeScript and Gin with the rules of
  decision 24. Verify: a test for each of the six, on recorded answers, finds a guide of its maker, other packages of
  the same repositories don't get it, and a free live check reads all six. A live comparison of the eleven Skills that
  exist shows no guide lost.
- [x] 12.8 Accept the page of a published entry for as long as its address belongs to the package. Verify: tests for the
  guide of an older major version, a release page beyond the first 300, another repository and a file that is no guide.
- [x] 12.9 Write version 17 of `extract-skill-entries.md`: the part, the peer, Go literals, calls that return a value
  and an error, what a replacement needs, changes that need a server, lines from fixes, and notes that cover several
  packages. Verify: the offline checks of `bun run eval:package-skills` and `bun run check:eval-coverage` pass, and the
  largest request for each language stays within the writer's 36,000 bytes.
- [x] 12.10 Delete `reopenSkillGuideJobs.ts` and its tests, and let the collection of a guide ask one function of the
  writer for a section's release. Verify: the tests of the guide jobs pass, and no code names the reopened jobs.
- [x] 12.11 Run the registry suite for the three modules with `EVAL_LIMIT_DOLLARS=100`. Verify: each ends with a checked
  change of its API, or the report names each listed change and the exact reason it can't be checked. The changed
  behavior that Kafka lists under the fixes of 2.15.0 and 2.15.1 is in its count, and Hono's lines about internals are
  in none. The case with Hono's text about `routePath` ends with the argument in the advice.
- [x] 12.12 Say in the Skills docs what the count includes, and check part 3. Verify: `bun run build:docs` and the gate
  pass, and both commit messages are written, one for the app and one for the checker.

# Part 4: packages that a parent workspace declares

## 13. One rule for an npm import

- [x] 13.1 Write the rule of decision 26 beside `workspaceForFile`. Verify: tests cover the parent's declaration, the
  file's own, two parents, a nested lockfile, a broken `package.json`, an alias name and no declaration.
- [x] 13.2 Use it for Skills and for call sites, and mark every package that an unreadable script can import. Verify:
  tests show the parent's version for a nested file, a type alone without a runtime use, Tech Stack counting the use,
  and the finding that names the declaring `package.json`. The test at `packageCallSites.test.ts:158` changes on
  purpose, and the two on a malformed nested manifest and on two workspaces stay.
- [x] 13.3 Use it in Cleanup. Verify: tests show that a package that only nested files import is not suggested for
  removal, and that an unused one still is.
- [x] 13.4 Take the nearest lockfile above a workspace, and bring each manifest above a picked folder. Verify: a test on
  the recorded manifests of `qoomon/actions--access-token` binds `hono` and `@hono/aws-lambda` for the AWS and
  Cloudflare files with their versions, for the whole repository and for a picked folder.
- [x] 13.5 Raise the two versions of decision 28. Verify: a test shows an incremental read after the release, with the
  finished Skill reviews of unchanged files reused.
- [x] 13.6 Compare carlnotes and hercules-js before and after. Verify: every row of Tech Stack and every suspicion of
  Code Quality is identical, and no import takes its package from a parent.
- [x] 13.7 Correct the Inspection guide and check part 4. Verify: `bun run build:docs` and the gate pass, and its commit
  message is written.
- [x] 13.8 Let an interrupted read go on after a change of a scanner (decision 28). Verify: an integration test lowers
  each version of the policy key in turn. Only the scanners' versions keep the saved findings.

# Part 5: an Inspection moves to another account

## 14. Who paid, and who owns

- [x] 14.1 Take in the newest `origin/main` once the three fixes of 11.3 are on it, and rename `inspections.ownerId` and
  `podcastEpisodes.ownerId` to `billedUserId` with unchanged columns. Verify: `bun run db:generate` writes nothing, the
  type check names no reader that decision 30 lacks, and all tests pass.
- [x] 14.2 Change the readers that show or compare costs: `toTopicCostSince`, the log and the estimates. Verify: an
  integration test gives a Topic another owner and compares every cost that both accounts see, with both months, both
  Budgets and the admin's views.
- [x] 14.3 Bill a later film or image of an old episode to the Topic's owner. Verify: tests make a film, a repair and an
  image and find them in the new owner's month and monthly limit alone.
- [x] 14.4 Read Performance call sites by Topic. Verify: a test shows Tech Stack of the new owner with the call sites of
  a run that the old owner paid for, and none of a Topic that the new owner can't read.
- [x] 14.5 Keep the reports of a former owner who closes their account. Verify: an integration test closes the account
  and finds every report, episode and film, an unchanged month of the new owner, and no row with the closed user.

## 15. The offer

- [x] 15.1 Add the table of decision 31 in `packages/db/schema/topicTransfers.ts` and migration 0253, which also drops
  the unused index. If main has taken 0252 or 0253 by then, this change's files are renumbered. Verify: the migration
  rules pass, `bun run db:replay` finds no difference, and a test sees a second open offer for a Topic refused.
- [x] 15.2 Add `topic:transfer` and the field of a kind's definition that allows it. Grant `topic:invite` on an
  Inspection only to somebody who may view it. Verify: tests on every route and MCP tool cover an owning admin, an admin
  who doesn't own the Topic, an owner without the role, a follower, a Team leader and each other kind of Topic. An admin
  without access gets no link and no invite for a person. An admin who follows the Inspection gets both.
- [x] 15.3 Write `packages/contracts/topicTransfers.ts` and the routes that make, read and withdraw an offer. Verify:
  tests cover four Inspections of one repository, some of them left out, full reads of 10, 80 and 100 days ago, an
  unfinished report, an ended offer that a new one replaces, the twenty-first offer of a day, and a recipient who
  refuses invites or blocked the sender.
- [x] 15.4 Let the client search accounts without a role, and move the search field and list of `ManageAdminsModal` into
  one shared component. Verify: tests show Manage admins unchanged, and for a transfer an admin found, the owner left
  out and a full address without an account offered.
- [x] 15.5 Write the two emails and add their kind to the account emails. Verify: tests with a recording stub see one
  email each without the text of a finding or Security's grade, nothing about a private repository, and an offer that
  ends if its email can't be sent. No test sends one.

## 16. The takeover

- [x] 16.1 Write the answer behind the page for each kind of visitor, and read the repository's visibility again.
  Verify: the privacy test of decision 39 passes for a public repository, a private one with and without access, one
  that turned private, and GitHub without an answer.
- [x] 16.2 Let a preview price the read for the person who would pay, and give changed rules their own reason. Verify:
  tests cover a free account, Enterprise and an own key on another model, each reason for a full read with its text,
  changed rules that still count every valid note, and an estimate that fails.
- [x] 16.3 Copy the file notes in batches. Verify: tests cover a stop after the second batch, one kind that moves while
  three stay and the three later, the end date of a copy and the clean-up after a withdrawn offer. The time for 40,000
  notes stands in the report.
- [x] 16.4 Write the transaction with its checks, its rows and what follows it. Verify: integration tests on rows of
  every kind compare both accounts and a stranger before and after. Each refusal, two presses at once, a start at the
  same moment in both orders and a stop at each write change nothing or move the Topic once.
- [x] 16.5 Prove the next read for all four kinds. Verify: with a model stub that fails on every call, an unchanged
  repository ends well. One changed file sends that file and its neighbors. The run bills the new owner, and the old
  owner's month stays the same.
- [x] 16.6 Take access to protected Topics from the old owner and all followers, and keep both on public ones. Verify:
  tests read the page, the API, the MCP tools, the search, the feed and the private podcast address as the old owner and
  as a follower. The old owner is an admin in these tests, and an invite that they make for such a Topic is refused. On
  a public repository the new owner can remove the old one.

## 17. The screens of a transfer

- [x] 17.1 Add the menu item and the modal on web and mobile. Verify: stories show it empty, with a user found, with an
  address without an account, with an open offer and after a failed email. Tests show no item for everybody but the
  owning admin.
- [x] 17.2 Build the takeover page at the invite's address. Verify: stories show a stranger, another account, an
  unverified address, the recipient, a full read with its reason, a private repository, an ended offer and an
  Inspection that they already have, each on a phone and a desktop. A test signs up from the page and comes back to it.
- [x] 17.3 Show offers on Activity with a count on web and mobile, and open the page from the mobile app. Verify: tests
  show the count until it is seen, and that opening an address accepts nothing. The parity checks pass, with the menu
  item noted as the one admin action in the app.

## 18. Agents, docs and telemetry of a transfer

- [x] 18.1 List offers in `read_activity`. Verify: tests show the state and the end date to both people, no name of a
  private repository without access, and a refusal in every tool and route for an agent that tries to make or accept
  one.
- [x] 18.2 Record offered, viewed, accepted, declined, withdrawn and refused in `apps/docs/telemetry-coverage.md`.
  Verify: a test per action sees its event, and none holds a repository, a name or an address.
- [x] 18.3 Write `take-over-an-inspection.md` in the public docs, the admin's steps in the deployment guide, and the
  domain-model rows for a Topic Transfer and a Transfer Offer. Verify: each statement is checked against the code, and
  `bun run build:docs` passes.
- [x] 18.4 Check part 5. Verify: the gate passes, and its commit message is written.

# All parts together

## 19. Checks of the whole

- [x] 19.1 Run the choice of packages once against the live sources, without a Scan. Verify: a check by hand of all 20
  finds a new stable major version, a page that opens and no Skill for each. The hand-off shows the list and the next
  ten, with and without the size of a registry, and says which one is kept and why.
- [x] 19.2 Run the paid evals on one ledger with `INSPECTION_EVAL_LIMIT_DOLLARS=100`: the incremental suite for Opus
  then Fable, Fable then Opus and Opus then GPT-6.2 Astra, the summary suite with the page that gives orders, and one
  incremental run on a fixture after a takeover. Verify: each finds what the same model finds on its own baseline and
  loses no earlier finding. A run that hits the limit is reported as not passed.
- [x] 19.3 Take a browser through the whole way on a separate database with sample data: Releases from the menu to a new
  Skill, a model switch, and a transfer between two accounts from the offer through the stored email and a sign-up to
  the first incremental run on a small fixture repository. Verify: every new screen is on the list for the UI review
  with the account to sign in with and its local address on web, on a phone and in the app. Skills and Releases belong
  to Hotcup, and the transfer starts from Carl-Builder, who owns our Inspections.
- [x] 19.4 Take in the newest main, compare each MODIFIED requirement with main's spec and run the whole gate while
  holding `/tmp/carlnotes-heavy-run`, with `REDIS_URL=redis://127.0.0.1:1`. Verify: `bun run check`, `bun run
  test:inspection-integration`, `bun run build:ui`, `bun run build:docs` and `openspec validate add-open-source-releases
  --strict` pass.

## 20. Evan's notes of January 1, 2027

- [x] 20.1 Put **Make a Skill** or **View Skill** at the far right of the title's row in the info box, on the web and in
  the app. Verify: a story measures that both stand on one line at 1100 and 375 pixels, also with a long name.
- [x] 20.2 Recommend GPT-6.3 Astra to Codex in every row that names an older Astra. Verify: a database test finds no
  older Astra in the default rows, and sees the migration change only the name in rows that an admin saved.
- [x] 20.3 Let a phone copy a long Fix Prompt (decision 41). Verify: in Safari on the iPhone simulator, the real prompt
  of 507,474 characters is copied whole while the code gets its colors, after a refused clipboard, and by hand after
  both ways are refused. Share opens the sheet with the file. Tests cover each way, and one refuses the slow style rule.
- [x] 20.4 Split the docs page about Inspections into seven short pages with pictures, and show each language's logo
  (decision 42). Verify: each page is compared with the old one and the code, no link or anchor is dead, every page is
  looked at on a desktop and a phone in both themes, and a test ties the languages page to the source reader.

## 21. Who pays, and which model

- [x] 21.1 Bill a manual Inspection to the person who starts it if the Topic runs on the platform's models, a full one
  included (decision 43). Verify: a database test with an owner who has no Budget left sees the row, the hold and the
  month on the teammate alone. Scheduled Inspections and those on an own key still bill the owner.
- [x] 21.2 Check the plan and the Budget of the payer before the estimate and again at the start. Verify: a missing
  plan, a short Budget, a plan that ended after the estimate and a start without a confirmed price each write no row.
- [x] 21.3 Keep the baseline, the file notes, the Journal and the Skill reviews with the Topic's owner. Verify: after a
  teammate's full Inspection the owner's next one sends one changed file, its judgment and the architecture, and each
  person's month holds their own share.
- [x] 21.4 Let a teammate go on with an interrupted Inspection that the owner paid for, and nobody with one from before
  a takeover. Verify: a database test for each.
- [x] 21.5 Bill the podcast episode and the film to the payer of their Inspection, and work on old ones after a takeover
  to the new owner. Store the time of the takeover (migration 0255). Verify: a test takes a Topic over twice, closes the
  second owner's account and finds the third owner as the payer of an old film.
- [x] 21.6 Leave the report on the Topic if the teammate who paid for it closes their account. Verify: a test closes it
  while the Inspection runs. The Inspection goes on, and no sum of the owner changes.
- [x] 21.7 Put the AI model select into the Inspect window on web and mobile, with the estimating line, the prices of
  the chosen model and the line that says who pays (decision 44). Verify: stories and tests cover another model, a late
  price, Security, an own key, a short Budget and a missing plan. An app that sends no model gets the saved one.
- [x] 21.8 Correct every requirement, guide and docs page that says that the owner always pays. Verify: `openspec
  validate add-open-source-releases --strict` passes, and no dead link is left.

## Workflow follow-up

- Ship steps 1 to 12 run once for all five parts and Evan's notes. Then another session reviews the whole diff. After
  its go, the archive, the commits and the push follow without another question, as Evan wrote on January 1.
- Each part has its own commit message in `logs/commit-messages.md`. The checker in `carlnotes/skills` has its own, with
  its pull request.
- The pull request of the checker merges through **Verify package skills** before the deploy. The prompts are synced
  after the deploy.
- `bun run contract:freeze` runs once after the merge, and `mcp-views:freeze` if the bundle of the MCP views changed.
- The release job runs the migrations 0252 to 0255. A later release drops the three columns, the index and the trigger.
- Evan taps Releases on production, inspects `qoomon/actions--access-token` with the Hono Skill, and offers the first
  transfer.
- The pictures of the UI tests are looked at and approved after the push, from the run of the pushed commit.
