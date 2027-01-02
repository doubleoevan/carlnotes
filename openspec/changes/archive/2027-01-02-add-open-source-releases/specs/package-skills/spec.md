# Spec Delta

## ADDED Requirements

### Requirement: An admin makes a Skill from a Finding

A Finding of Open Source Releases SHALL offer Make a Skill at the far right of its row and of the title in its info
box, on web and mobile, to an admin alone and only while no Skill Topic follows its package. A press SHALL ask for a
confirmation that names the release and the most that the Skill's guide costs. The confirmation SHALL create the Skill
Topic and open it without a form, after the same checks as the Skill form. Its first Scan SHALL start at once.

#### Scenario: The button on the list

- **WHEN** an admin looks at the new releases and opens one whose package has no Skill
- **THEN** Make a Skill stands at the far right of its row, and at the far right of the title in its info box
- **AND** a press on the row's button does not open the info box

#### Scenario: The confirmation

- **WHEN** an admin presses Make a Skill on the Finding "eslint 10.0.0"
- **THEN** a dialog asks "Make a Skill from eslint 10.0.0?" and names the $10 limit, and Cancel creates nothing

#### Scenario: The admin confirms

- **WHEN** an admin confirms on a Finding whose package verifies and whose language has a Team that the admin leads
- **THEN** the new Skill Topic opens with every field filled in, and its first Scan starts

#### Scenario: Two requests at the same moment

- **WHEN** two requests arrive together, from a second press, a retry or another admin
- **THEN** one Skill Topic exists and both requests open it

#### Scenario: The form would refuse it

- **WHEN** a check of the Skill form refuses the new Topic, such as the admin's quota or the text check
- **THEN** nothing is created, and the reason shows that the form would show

#### Scenario: A person who is not an admin

- **WHEN** a visitor, a follower or a leader of the Team who is not an admin opens the Finding or calls the route
- **THEN** no button shows and the route refuses

### Requirement: A Finding links the Skill of its package

If a public Skill Topic follows a Finding's package, View Skill with the launch icon SHALL stand where Make a Skill
stands, for everyone, and SHALL open the Skill's page: in a new tab on the web, and on its own screen in the app.

#### Scenario: A package with a Skill

- **WHEN** a visitor looks at the Finding "vite 8.0.0", whose package has a public Skill
- **THEN** View Skill stands at the far right of its row, and at the far right of the title in its info box

#### Scenario: A late request

- **WHEN** a request to make a Skill arrives after a Skill Topic follows the package
- **THEN** it opens that Skill Topic and creates nothing

#### Scenario: A private Skill

- **WHEN** the only Skill Topic of the package is private
- **THEN** neither View Skill nor Make a Skill shows

### Requirement: The server fills in a new Skill

For Make a Skill the server SHALL fill in the package, the title, the Prompt, the tags, the maker's release feed and
guide as Sources, public visibility, the highest findings value, the podcast switch and the Team that holds the Skills
of the package's language. The language SHALL come from the registry, or from the package's own metadata where a
registry serves several languages.

#### Scenario: The filled fields

- **WHEN** an admin makes a Skill from the Finding "zod 4.0.0"
- **THEN** the Skill is titled "Zod: Releases & Upgrades", is public, keeps the highest findings value, has its podcast
  on and has the maker's release feed and guide as its Sources

#### Scenario: One registry serves several languages

- **WHEN** an admin makes a Skill from a plain npm package, an npm package made only for Vue, a Java package and a
  package made only for Kotlin
- **THEN** the Skills join the Teams of TypeScript, Vue, Java and Kotlin

#### Scenario: The Team was renamed

- **WHEN** the Team that holds the TypeScript Skills has a new name
- **THEN** the next npm Skill still joins it

#### Scenario: A project with a package per language

- **WHEN** an admin makes Skills from the Findings of Temporal's Python and Go packages
- **THEN** two Skills exist, each with its own package and Team

#### Scenario: A Skill made with the form

- **WHEN** an admin creates a Skill with the form and leaves the findings field as it opens
- **THEN** the Skill keeps the highest findings value

### Requirement: A missing value opens the Skill form

If a value is missing, Make a Skill SHALL create nothing and SHALL open the Skill form with every known value filled in
and the missing field marked.

#### Scenario: The package can't be verified

- **WHEN** the registry does not confirm the package
- **THEN** the form opens with the package field marked, and no Topic exists before the admin saves

#### Scenario: No Team for the language

- **WHEN** no Team holds the Skills of the language, or the admin does not lead the Team that does
- **THEN** the form opens with the Team field marked and every other field filled in

### Requirement: A check can name the part of a package it uses

A check SHALL be able to name one part of its package: a folder of a Go module, a Python module, a path that Ruby
requires, a Rust feature or a .NET assembly. The checker SHALL confirm that the part belongs to the package in each
release it runs, and SHALL refuse a dependency's part, a Go `main` package and a Go `internal` folder. A check without a
part SHALL mean what it meant before. Every other registry SHALL refuse the field.

#### Scenario: A Go module without a package in its root

- **WHEN** an entry says that `client_golang` 1.25.0 removed `TSDBBlocksStats` and names `api/prometheus/v1`
- **THEN** the checker looks in that package of both releases, and the entry passes

#### Scenario: A part of something else

- **WHEN** the part is a nested module, a dependency's module, a folder below `internal`, a `main` package or missing in
  one of the two releases
- **THEN** the check is refused with the reason, and the change stays listed and not covered

#### Scenario: Entries published before

- **WHEN** the new checker reads the entries of the Skills that exist
- **THEN** each one keeps its id and passes as before

#### Scenario: A name that differs from the package

- **WHEN** entries for `beautifulsoup4`, a gem whose require path differs, a crate's item behind a feature and NUnit
  name `bs4`, the path, the feature and `nunit.framework`
- **THEN** each check runs against that part

### Requirement: An npm check can name one peer package

A check that loads an npm package SHALL be able to name one of its peer packages. The checker SHALL install the peer in
the version range that the checked release declares, without running its scripts. It SHALL refuse a peer that the
release doesn't declare and a range that is no plain version range. The program SHALL still use the checked package.
Every other registry SHALL refuse the field.

#### Scenario: A database driver

- **WHEN** an entry of `drizzle-orm` loads `drizzle-orm/postgres-js` and names the peer `postgres`
- **THEN** the checker installs both and measures the change in each release

#### Scenario: A package that is no peer

- **WHEN** a check names a package that one of the checked releases doesn't declare as a peer
- **THEN** the check is refused, and the change stays listed and not covered

#### Scenario: A program that uses only the peer

- **WHEN** a program imports the peer and nothing of the checked package
- **THEN** the app and the checker refuse it

### Requirement: Advice says what a replacement needs

The advice about a removed name SHALL say so if the official source says that the replacement needs an argument or gives
another result depending on where it is called. That difference SHALL also get an example entry of its own. If the
source says nothing about it, the advice SHALL add nothing.

#### Scenario: A replacement that depends on its place

- **WHEN** the guide says that `routePath(c)` names the middleware after `await next()` and that `routePath(c, -1)`
  returns the last matched route
- **THEN** the entry of the removed `routePath` names the argument, and an example shows the two results

#### Scenario: A source that says nothing more

- **WHEN** the guide names a replacement and nothing about its arguments
- **THEN** the entry names the replacement alone

### Requirement: Go examples follow Go's grammar

A Go example SHALL be one expression that Go's grammar accepts. It SHALL be able to hold composite literals of the
checked package's types, of basic types and of slices and maps of the two, `&` before one, `context.Background()`,
`context.TODO()` and the duration constants of `time`. Function literals, channels, goroutines, assignments and every
other package SHALL be refused. The app and the public checker SHALL give the same answer.

#### Scenario: Options behind a pointer

- **WHEN** an example calls `pkg.NewClient(&pkg.Options{Addr: "localhost:1"})`
- **THEN** both checkers accept the expression

#### Scenario: Code that does more

- **WHEN** an example holds a function literal, a channel, a goroutine, an assignment, a second statement or a name of
  another package such as `os` or `net`
- **THEN** both checkers refuse it, also inside a composite literal

#### Scenario: A context and a duration

- **WHEN** an example passes `context.Background()` and `5 * time.Second`
- **THEN** both checkers accept them, and they refuse `time.Now()` and `context.WithCancel(…)`

### Requirement: A Go example can return a value and an error

A Go example SHALL be able to call a function that returns a value and an error. The recorded result SHALL say whether
there was an error, its text and the value. A value that can't become JSON SHALL be recorded by its type. A call with
three results SHALL be refused.

#### Scenario: A constructor that works

- **WHEN** an example calls a constructor of the Kafka client, go-redis or `client_golang` that returns a value and an
  error, with valid options
- **THEN** the result says that there was no error and holds the value or its type

#### Scenario: A constructor that refuses its options

- **WHEN** the same constructor gets an option that the release refuses
- **THEN** the result says that there was an error and holds its text

#### Scenario: A false claim about an error

- **WHEN** an entry claims an error that the call doesn't return, or another text than the one it returns
- **THEN** the entry fails and is not published

#### Scenario: Three results

- **WHEN** an example calls a function with three results
- **THEN** it is refused, and the change stays listed and not covered

### Requirement: Every listed change is counted

The count at the top of a Skill SHALL include each change that the release notes list and no check covers. That SHALL
include a change that needs a running server and a line in a section of fixes that states a new behavior or requirement.
A fix SHALL still give no entry. A new version of the writer SHALL count no change twice.

#### Scenario: Changed behavior among the fixes

- **WHEN** the notes of the Kafka client for 2.15.0 say under Fixes that `ErrMsgTimedOut` is now counted as a timeout
  error
- **THEN** the change counts as listed and not covered

#### Scenario: A change that needs a server

- **WHEN** a change shows only against a running broker or database
- **THEN** it counts as listed and not covered, and no entry claims a proof

#### Scenario: A fix inside the package

- **WHEN** a line under Fixes describes the package's own code and nothing that a caller sees
- **THEN** it is not counted

#### Scenario: The allowance ends in a later read

- **WHEN** a job's allowance ends in the second read of its guide
- **THEN** the lines under Fixes are already listed

#### Scenario: A new writer

- **WHEN** a new version of the writer lists the same changes in other words
- **THEN** the count takes the newest guide job that has ended and the Scans after it, and nothing of an older one

### Requirement: An unusable answer is paid again at most twice

The writer SHALL ask again at most twice for an answer that is cut off or can't be read, and for a repair that has not
exactly one entry. The second time a section SHALL be read in two halves if it can be divided. The answer after that
SHALL count as it is, with every listed change that has no entry.

#### Scenario: A repair with two entries

- **WHEN** the writer answers the repair of one change with two entries, three times
- **THEN** the change ends as refused with "Expected a single repair", and no fourth request is sent

#### Scenario: A section that can't be divided

- **WHEN** the answer about a short section is cut off three times
- **THEN** its complete entries are checked, its other changes count as listed, and the guide goes on with the next
  section

### Requirement: A guide covers every release

The writer SHALL read the maker's pages about an upgrade whole, then the package's changelog, then the release pages of
the newest major version. The last two SHALL add only lines that tell of a change, and only for releases that no earlier
page explains. A job SHALL read at most 24 release pages that tell of a change. It SHALL read breaking changes first and
fixes last. The writer SHALL get the whole notes of a release.

#### Scenario: A Go module without a changelog

- **WHEN** the writer reads go-redis, whose repository has release pages and no changelog file
- **THEN** it reads those pages, with the behavior changes at the end of the long notes of 9.24.0

#### Scenario: A changelog that ends too early

- **WHEN** a changelog ends at 1.24.1 and the registry has 1.25.0
- **THEN** the release page of 1.25.0 is read beside the changelog, and no release is read twice

#### Scenario: A release comes while a job reads

- **WHEN** a job has read the fixes of `ai` up to 7.1.23 and collects its guide again after 7.1.24
- **THEN** it reads the fixes of 7.1.24 alone, and no fix is paid for or counted twice

#### Scenario: A page hides the changelog

- **WHEN** the Topic's Sources lead to a migration page that lists changes without their releases
- **THEN** the package's changelog is read in the same job

#### Scenario: A section names no release

- **WHEN** a section of a guide or of a Scan's page names no published release
- **THEN** no request is sent for it, because each of its entries would be refused

#### Scenario: A heading above a heading

- **WHEN** a release page lists a change below "Android specific", which stands below "Breaking"
- **THEN** the writer gets the change with both headings

#### Scenario: A page that fails

- **WHEN** the request for a page fails
- **THEN** the job collects its pages once more, and a page that was read and tells of no release causes no second
  collection

### Requirement: The search finds the guides of widely used packages

The search for a guide SHALL find the maker's own upgrade guide or release notes of Temporal, React, Next.js, React
Native, TypeScript and Gin. It SHALL start from public Topic Sources, verified package metadata and the readers that
Inspections use. It SHALL give a package only the documents of that package, and never those of another package in the
same repository.

#### Scenario: Six packages without a guide today

- **WHEN** the writer looks for the guides of `@temporalio/worker`, `react`, `next`, `react-native`, `typescript` and
  `github.com/gin-gonic/gin`
- **THEN** it finds at least one document of the maker for each of them that covers the newest major version

#### Scenario: No supplied guide

- **WHEN** a public Skill has a package and no guide among its Topic's Sources
- **THEN** its guides are found without trusting a redirect or another package of the project

#### Scenario: Another package of the same repository

- **WHEN** a repository holds several packages and one guide names one of them
- **THEN** no other package gets that guide

#### Scenario: A repository that is too large to list

- **WHEN** GitHub can't list the files of a repository within the limit of one job
- **THEN** the package's release pages are still read

### Requirement: A published page stays valid

The daily check of a Skill SHALL accept the page of an entry as long as its address belongs to the package. That SHALL
be a page that the registry's record proves, a page whose address names the package and one of its stable major
versions, or, in the package's public repository, a guide file or the page of a stable release, of any major version.

#### Scenario: A new major version

- **WHEN** a package has a new major version and its search now finds the guide of that one
- **THEN** the entries of the major version before keep their page, and the Skill keeps its publication

#### Scenario: Newer release pages

- **WHEN** newer releases push the page of an entry off the first pages of the list
- **THEN** the entry keeps its page

#### Scenario: Another repository

- **WHEN** the registry names another repository, or the address leads to a file that is no guide of the package
- **THEN** the Skill waits for a review as before

#### Scenario: A repository that is no longer public

- **WHEN** GitHub no longer calls the package's repository public
- **THEN** the Skill waits for a review

#### Scenario: GitHub does not respond

- **WHEN** the request about the repository fails
- **THEN** the check is repeated, and nothing is blocked until it ends

## MODIFIED Requirements

### Requirement: Each fact needs package-bound evidence

Admit only public evidence tied to the exact registry and canonical package identity by verified registry metadata. The
release list, named repository’s releases, changelog and advisories, and named documentation site SHALL be the only
origins, with one addition: a page that the text of one of the package's own releases links, if its address names the
package and that release's major version. A link in a line about a single change SHALL NOT count. Verify the affected
package and version and every redirect. Keep all ordinary Finding uses independent.

#### Scenario: A similar name

- **WHEN** a source names a sibling package in the same project, a fork or a suffix lookalike domain
- **THEN** derive no advice from it, even if it links to the right guide

#### Scenario: A shared domain

- **WHEN** a redirect leaves the verified documentation subtree or reaches an arbitrary discussion
- **THEN** exclude its text before extraction

#### Scenario: An authoritative correction

- **WHEN** a verified changelog explains two independent code changes
- **THEN** produce a distinct candidate for each applicable fact with its own citation

#### Scenario: An announcement that a release links

- **WHEN** the release page of TypeScript 7.0.2 holds nothing but a link to `announcing-typescript-7-0` on Microsoft's
  developer blog
- **THEN** that page is read as the guide of 7.0.2, and a redirect from it is not followed

#### Scenario: A release page with details and an announcement

- **WHEN** a release page lists its changes and also links an announcement
- **THEN** the page itself is read and the announcement is not

#### Scenario: A link in the title of a pull request

- **WHEN** GitHub's generated notes of React 19 repeat the title of a merged pull request, and a stranger wrote the
  address `https://evil.example/react-19-upgrade-guide` into that title
- **THEN** the page is never read and no Skill links it

#### Scenario: Another link of a release

- **WHEN** a release page links an issue, a comparison, a sponsor or a page about another major version
- **THEN** none of them is read

## REMOVED Requirements

### Requirement: Discover an official upgrade guide

**Reason**: One pass over the maker's pages replaces the second search of a job, and the four jobs that ended without a
changelog get a new job with the new writer.

**Migration**: "A guide covers every release" and "The search finds the guides of widely used packages" keep its
scenarios about a missing guide, a hidden changelog and a section without a release. Nothing reopens a finished job any
more.
