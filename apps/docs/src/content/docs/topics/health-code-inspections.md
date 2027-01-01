---
title: Health Code Inspections
description: >-
  Carl reads a GitHub repo and finds performance issues, maintenance issues and useful package updates. What an inspection costs, when it runs, what it
  makes, and how a fix prompt turns an issue into a change.
sidebar:
  order: 9
---

Carl reads your GitHub repository for performance issues, maintenance problems and useful package updates. Carl and Vienna explain the findings in the Health Code
podcast. Open **Fix** for one issue or **Fix all** for a group. You can copy the prompt into your coding agent
as often as you like. Carl prepares the guidance during the inspection, so opening or copying it costs nothing.

## Which Skills Carl uses

Carl checks each workspace's direct dependencies against published [Skills](/docs/topics/skills/). The package, registry, exact installed version and kind of inspection must match. Carl looks up the entries in CarlNotes. A private package name stays out of the public Skills repository. The report card counts versions Carl couldn't determine.

For Swift, include `Package.resolved`. Carl matches the full repository address and exact release in that workspace, then checks files that import the package’s modules. A branch, a commit without a release or conflicting pins leave the version unknown.

Carl checks the code first. Then he reviews matching entries against the files that use the package. An entry can reveal a missed issue or improve a fix. An upgrade that changes the behavior can't clear an issue on the installed version. Tech Stack shows today's problem at its line and lists the changes an upgrade needs beside the affected lines.

On the web and in the app, open the report card for the Skills used, their packages and installed versions. Each public Skill links to its Topic. Your agent can read the same list with `read_inspection_report_card`. A Security report stays inside its Topic. A Fix Prompt names the Skill and cites the original source. Opening the prompt still costs nothing.

## Performance inspections

Carl follows a request or job through your code and the configuration in the workspaces you pick. Alongside Database queries, Hot-path I/O, Memory and allocation, Frontend rendering and bundle, and Concurrency and jobs, the report covers **AI guardrails** and **Worker reliability**.

Carl checks **Hot-path I/O** and **Memory and allocation** across your whole selection. For **Database queries**, he starts at database and ORM calls and follows them to the code that calls them. **Frontend rendering and bundle** covers the frontend and its build configuration. **Concurrency and jobs** covers workers, jobs and operations that start many tasks at once.

**AI guardrails** starts at model calls. **Worker reliability** starts at workers, queues, schedules and deployment and release settings. Carl reads related imports, callers and limits to see how each operation behaves. If there’s nothing to check for a subject, it gets no grade.

### AI guardrails

Suppose your import sends every row to a model at once. Carl follows the call through the caller, helper, client options and model gateway. If a shared limiter already bounds those requests, he leaves that call alone. If the import bypasses it, the issue links to the exact line that sends the requests.

Carl checks spending and token limits, timeouts and agent turn limits, calls in flight, and whether interrupted work repeats paid steps. He also checks growing conversation history and large repeated prompts when the provider’s caching behavior is clear. An unknown provider default or a missing workspace can leave a question open.

### Worker reliability

A long export can make checkout wait even when the two jobs use different queues. Carl checks whether they compete for the same workers, whether a scaler, alert or capacity signal reads each backlog, and what happens to work in progress during a release. A shared container image alone doesn’t show contention. A worker that drains or resumes from a checkpoint can deploy safely.

Carl reads worker and queue setup, Dockerfiles, Procfiles, CI and release workflows, Northflank, Kubernetes, Fly, Render and Terraform definitions. He reads only the selected files at the pinned commit. He can’t see a live dashboard or infer a missing alert from a service configured elsewhere. Include the workspace that owns your release or proxy settings when you want Carl to trace them. Root files belong to **Everything else** in a workspace repository.

When an issue makes the episode, Carl explains which work slows down or repeats. Vienna asks which limits already apply and how to test the change.

## Tech Stack inspection

**What's new in your stack, and where your code can use it.**

Carl checks for new releases every week, even if your repository hasn’t changed. Inspections start invite-only and include a podcast and film.

Each package change has a row in **Issues**. Select the package name to open its GitHub repository. If the package has
none, the name opens the file in your repository that declares it. For a Java, Kotlin, PHP, .NET, Ruby or Swift package it
opens the line that decides the version. Older reports may link to the release evidence. Select the issue title for
versions, affected workspaces, code links and evidence. The line under the title shows the issue type and links to any
podcast or film chapter about it. For a deprecated tool, Carl can link to its declaration in `package.json`, `go.mod`,
`Cargo.toml`, `composer.json`, a Python dependency file, a Maven or Gradle build file or a .NET project file even if no
file imports it. If you have prompt access, **The prompt** gives your coding agent a fix or a plan to check
compatibility. You can rate the issue at the bottom. Choose **GitHub issue text** to copy the text and file an issue
yourself.

Open **Report** for Stack health. If Carl couldn’t verify every dependency or release, the report explains the limits of the inspection.

**Installed** is the version in your workspace. **Recommended** is the version that supplies the feature and works with your project. **Latest at inspection** is the newest stable version Carl could verify when he read the repository. For example, you might have 1.0.0 installed and see 1.1.0 recommended because 1.2.0 needs a newer runtime.

Suppose a library adds a page iterator. Your export and sync jobs both follow page tokens by hand. Check the release notes and the two call sites Carl links. Copy **Fix prompt** to ask your agent to adapt both loops, refresh the lockfile and run the checks your project declares. Verify the change in your own CI. Carl gives you a prompt to copy. He never installs packages, edits your repository or creates, updates or merges pull requests.

Carl can recommend a replacement when an author retires a package, maintenance stops or your runtime supports the same operation. Check the linked evidence before you switch. A version gap alone earns no recommendation. Open deprecations and replacements lower **Stack health**. Optional features leave the score alone. A replacement, a major upgrade or a change across ten or more calls asks your agent for an OpenSpec plan and waits for your approval.

If a Tech Stack check fails, Carl continues with the other packages. Open **Report** and choose **Show incomplete checks** to see which packages or files Carl couldn’t verify and why. Older reports may only show a general warning.

### Go modules

Carl checks each module that your `go.mod` requires directly. He reads the installed version there and confirms it in
`go.sum`. Then he looks up newer versions on the Go module proxy and reads the module's release notes on GitHub.

A Go issue can name a new feature for a function you call, a breaking change, a deprecated module or a version its
author retracted. A new major version has its own module path, such as `example.com/router/v6`, so the issue tells you
to change each import. The fix gives your coding agent the commands to run: `go get`, `go mod tidy`, `go build ./...`
and `go test ./...`.

Carl skips modules marked `// indirect` and modules you replace with a local folder. In a private repository, he looks
up a module only if its GitHub repository is public or its path starts with `golang.org/x/`. **Show incomplete checks**
lists every module he skipped for that reason.

### Python packages

Select a workspace with Python source and a dependency file. Carl reads `pyproject.toml` (standard project metadata
or Poetry), requirements files and `Pipfile`. He checks the versions in `uv.lock`, `poetry.lock` or `Pipfile.lock`
against the direct dependencies. A lockfile on its own doesn’t tell Carl which packages you chose.

For example, if you import `yaml` from PyYAML, Carl can link a release to the line that calls `yaml.safe_load`.
He looks for stable versions on PyPI, checks the declared Python version and reads release notes. A Fix Prompt
can suggest a feature at that call, a replacement for a retired package or a change to review before upgrading.
Your agent gets the package evidence and the checks your project declares. Carl never runs Python or installs packages.

Carl skips private indexes, local replacements and versions he can’t verify. In a private repository he needs evidence
that a package and its installed version are public before looking up its name on PyPI. If PyPI stays down,
open **Show incomplete checks** for the gaps. The report keeps the changes Carl could verify.

### Rust crates

Select a workspace with Rust source and a `Cargo.toml`. Carl checks each crate that a `Cargo.toml` declares directly
and reads the installed version in `Cargo.lock`. If you pick one member of a Cargo workspace, Carl still reads the
`Cargo.toml` and `Cargo.lock` at the workspace root, so the member keeps the dependencies that it inherits. He takes
your Rust version from `rust-version` or a numbered channel in `rust-toolchain.toml` and uses the lower one if you set
both.

For example, if you call `reqwest::get`, Carl can link a reqwest release to that line. He looks up the crate’s stable
releases on crates.io and reads its release notes on GitHub, in the repository that crates.io names. A release that
needs a newer Rust than your project declares gets no recommendation. Neither does a yanked release. If the author
yanked the version you have installed, Carl reports it. He names a replacement only if the yank message links another
crate on crates.io and your code calls the yanked crate.

A Fix Prompt can suggest a feature at that call, a replacement crate or a yanked version to review. For an upgrade it
names the requirement’s line in `Cargo.toml` and gives your coding agent the commands to run: `cargo update -p` with
the exact version, `cargo check` and `cargo test`. If the release needs a Rust version and your project names none,
the prompt says so. Carl never runs Cargo, a build script or your code.

Carl never looks up a crate from a git repository, another registry or a `[patch]` or `[replace]` section. He also
skips a crate if `Cargo.lock` doesn’t settle its installed version. **Show incomplete checks** lists each of these
crates with the reason. A crate from a local path is local code, so Carl leaves it out with no note.
[Private package servers](#private-package-servers) shows what a model reads of an address in your Cargo files.

In a private repository Carl looks up a crate only if he has already seen that exact version on crates.io while
reading a public repository. He matches the name, the version and the checksum in your `Cargo.lock`. Few crates pass
that test, so expect most of a private repository’s crates under **Show incomplete checks**.

Tech Stack has these limits for Rust:

- It reads no test code, so it can’t link a release to a call in a test.
- It never runs a build script and can’t see the code that one writes.
- It doesn’t read `.cargo/config.toml` to find a replaced source and never contacts another registry.
- It checks no advisory database.
- A crate that sets its own library name can’t be matched to its calls. `md-5` is one, because code calls it `md5`.
  Carl lists such a crate under **Show incomplete checks**.
- crates.io asks for at most one request a second, and all inspections share it. A workspace with 300 direct crates
  spends about five minutes on lookups, or longer if other inspections look up crates at the same time. One inspection
  looks up at most 1,000 crates.
- If crates.io stays down, the report keeps the changes Carl could verify.

### Java and Kotlin packages

Select a workspace with Java or Kotlin source and a Maven or Gradle build file. Carl reads `pom.xml`, `build.gradle`,
`build.gradle.kts`, the version catalog in `gradle/libs.versions.toml` and `gradle.lockfile`. He follows parent POMs
and BOMs to the version your build uses, so he knows the version of a package that Spring Boot manages for you. If you
pick one module, he still reads the build files in the folders above it. Then he looks up newer stable releases on
Maven Central and reads their release notes on GitHub.

For example, if you call `ObjectMapper.readTree`, Carl can link a Jackson release to that line. A release that needs a
newer Java than your build sets gets no recommendation. If an author moved a package to a new artifact, Carl names the
new one. A new major version of a parent or a BOM is a change to review, because it changes every version you leave to
it.

A Fix Prompt names the declaration that decides the version: the dependency, a property, an entry in the version
catalog, or the parent or BOM. If a parent or BOM decides it, the prompt gives you both ways forward: raise the parent
or BOM, or set the version yourself. It ends with your build's own check, such as `./mvnw -q verify` or
`./gradlew build`. Carl never runs Maven, Gradle or your code.

In a private repository, Carl looks up a package only if he has already seen that exact version on Maven Central while
reading a public repository. Few packages pass that test, so expect most of a private repository's packages under
**Show incomplete checks**. He never contacts a repository that your build declares.

Before a model reads your Maven and Gradle files, Carl hides their passwords and tokens. In a private repository he also
hides the names of your own servers, as [Private package servers](#private-package-servers) shows.

Tech Stack has these limits for Java and Kotlin:

- **A Gradle project with no lockfile shows declared versions.** You see **Declared** in place of **Installed**, because
  Gradle can pick a higher version than your build asks for. The Fix Prompt gives you the command that shows the version
  Gradle picks.
- **A package outside Carl's reviewed list gets no feature recommendation.** The list says which library each Java
  package belongs to. It covers common libraries such as Spring, Jackson, Hibernate, Kafka, OkHttp and Reactor. For any
  other library Carl can't tie a call to a release, but he still reports a package that its author moved.
- **A class behind a star import gets no feature recommendation.** `import okhttp3.*` names no class, so Carl can't be
  sure which library a call belongs to. Import the class by name and he can.
- **A library's Kotlin extension function, such as OkHttp's `toMediaType()`, counts only in a file that calls it once.**
  If a file calls the name more than once, a call can belong to another class, so Carl counts none of them.
- **Libraries on Google's Maven repository are skipped.** `androidx` and `com.google.android` libraries are published
  there and not on Maven Central.
- **A build that needs more than 350 parents and BOMs leaves some versions unknown.** Most builds need far fewer. A
  Spring Boot build that also imports Google Cloud's `libraries-bom` needs about 300. If your build passes the limit,
  name the missing version in your build file and Carl uses it.
- Carl reads no test dependencies and no annotation processors. He reads no version that a build script computes.
- If Maven Central stays down, the report keeps the changes Carl could verify.

### PHP packages

Select a workspace with PHP source and a `composer.json`. Carl checks each package that `require` and `require-dev` name
and reads its installed version in `composer.lock`. If you pick one folder of a larger project, he still reads the
`composer.json` and `composer.lock` in the folders above it. He takes your PHP version from `config.platform.php` or
from the lowest version that your `php` requirement allows.

For example, if you call `sendRequest` on a Guzzle client, Carl can link a Guzzle release to that line. He looks up the
package’s tagged releases on Packagist and reads their release notes on GitHub, in the repository that Packagist names.
A release that needs a newer PHP than your project gets no recommendation. If an author abandoned a package and named
another one in its place, Carl reports the replacement. If the author named none, he reports the abandoned package as a
change to review.

A Fix Prompt names the requirement’s line in `composer.json` and gives your coding agent the commands to run. It gives
`composer update` if your requirement allows the release and `composer require` if it doesn’t. Then come
`composer validate --no-check-publish` and your own test script. If the release or your project names no PHP version,
the prompt says so. Carl never runs Composer or your code.

Carl never looks up a package that comes from a local path, a git repository or your own Composer server. He also skips:

- a package installed from a branch, such as `dev-main`
- a locked version that your requirement doesn’t allow
- a package that another one replaces, such as `illuminate/support` in a Laravel project

With no `composer.lock` he checks only a requirement of one exact version, and none if your `composer.json` lists
`repositories`. **Show incomplete checks** lists each package he skipped, with the reason. It leaves out a package that
your own repository holds.

In a private repository Carl looks up a package only if he has already seen that exact version on Packagist while
reading a public repository. He matches the name, the version and the commit in your `composer.lock`. Few packages pass
that test, so expect most of a private repository’s packages under **Show incomplete checks**. No inspection reads an
`auth.json` beside your `composer.json`. [Private package servers](#private-package-servers) shows what a model reads of
an address in your Composer files.

Tech Stack has these limits for PHP:

- **A package with only a class map gets no feature recommendation.** Carl ties a call to a package by the namespace
  that `composer.lock` lists for it, and a class map lists none. PHPUnit is one. Carl still reports an abandoned
  package.
- **Two packages with one namespace get none either.** Carl can’t tell which of them a call belongs to. He knows the
  classes of nine packages that add to another one’s namespace, such as Laravel’s Slack channel and Filament’s Spatie
  plugins, so calls to those count.
- **If your repository holds a copy of a package’s class, a call to that class counts as your own code.** Carl still
  looks up the installed package and reports it if its author abandoned it.
- **A method that your class inherits doesn’t count as a call to the package.** `$this->hasMany()` in a Laravel model is
  an example. A helper function with no namespace, such as `collect()`, doesn’t count either.
- It reads no test code and no Blade or Twig templates, so it can’t link a release to a call there.
- It checks no advisory database. `composer audit` does.
- Packagist allows ten requests at once, and all inspections share them. Carl starts one every 1.2 seconds, so a project
  with 100 direct packages spends about two minutes on lookups, or longer if other inspections look up packages at the
  same time. One inspection looks up at most 1,000 packages.
- If Packagist stays down, the report keeps the changes Carl could verify.

### .NET packages

Select a workspace with C# source and a `.csproj`. Carl reads the packages of each project in the project file, in the
files that it imports, in `Directory.Packages.props` and in an older project’s `packages.config`. If you have a
`packages.lock.json`, he takes the installed versions from there. If you pick one folder of a larger solution, he still
reads the build files in the folders above it.

For example, if you call `services.AddOpenTelemetry()`, Carl can link an OpenTelemetry release to that line. Many
packages add methods to the same namespace, so he looks up which package ships the method. He finds the package’s stable
releases on nuget.org and reads the release notes on GitHub or in the package itself. A release that your target
framework can’t use gets no recommendation. If NuGet marks your version as deprecated and names another package, Carl
reports the replacement. If it names none, he reports the deprecated package as a change to review.

A Fix Prompt names the lines that set the version and the other packages that the release needs at a later version.
Then it gives your coding agent the commands to run, such as `dotnet build` and `dotnet test` for your solution, with a
restore first if you have a lockfile. For a `packages.config` it gives the `Update-Package` command of Visual Studio.
Carl never runs `dotnet`, a build or your code.

In a private repository Carl looks up a package only if he has already seen that exact version on nuget.org while
reading a public repository. Few packages pass that test, so expect most of a private repository’s packages under
**Show incomplete checks**. He never contacts a feed that your build names.
[Private package servers](#private-package-servers) shows what a model reads of an address in your `nuget.config`.

Tech Stack has these limits for .NET:

- **A floating version needs a lockfile.** `9.*` can install any of several versions, and so can a package with no
  version. With no `packages.lock.json` Carl lists the package under **Show incomplete checks**. For a range such as
  `[8.0,9.0)` he takes the lowest version, as NuGet does.
- **A package that Carl doesn’t know gets no feature recommendation.** He knows the types and methods of 4,808 packages.
  They cover about four in five of the packages that a public C# repository declares. If NuGet marks any other package
  as deprecated, he still reports it.
- **A call that two of your packages could have counts for neither.** Some packages ship a type of the same full name.
- **Many of Microsoft’s own packages have no release notes.** Since .NET 10 they come from one repository that publishes
  no notes for a single package. Carl still reports a deprecated one.
- **A package that `nuget.config` maps to another source isn’t compared.** nuget.org says nothing about its releases.
- Carl leaves out test projects and tools of the build, such as an analyzer with `PrivateAssets="all"`.
- He reads the packages of C# projects alone, not those of F# or Visual Basic. A Unity project’s
  `Packages/manifest.json` and Paket’s `paket.dependencies` appear under **Show incomplete checks**.
- He checks no advisory database. `dotnet list package --vulnerable` does.
- One inspection looks up at most 1,000 packages. If nuget.org stays down, the report keeps the changes Carl could
  verify.

### Ruby gems

Select a workspace with Ruby source and a `Gemfile`, a `gems.rb` or a gemspec. Carl checks each gem that these files
declare and reads its installed version in `Gemfile.lock` or `gems.locked`. If you pick one folder of a larger project,
he still reads the `Gemfile` and the lock in the folders above it. He takes your Ruby version from `.ruby-version`,
`.tool-versions`, the `Gemfile`, the lock or the gemspec. He reads a `Gemfile` and never runs it.

For example, if you call `Faraday.get`, Carl can link a Faraday release to that line. He looks up the gem’s stable
releases on RubyGems.org and reads their release notes on GitHub. A release that needs a newer Ruby than your project
gets no recommendation. An issue names a new feature for a call in your code or a change to review before you upgrade.

A Fix Prompt gives your coding agent `bundle update` for that one gem with `--conservative`, then `bundle check` and
your test command. If your `Gemfile` rules the release out, the prompt names the line to change first. If another gem
holds the release back, the prompt names that gem too. Carl never runs Bundler or your code.

Carl never looks up a gem that comes from a local path, a git repository or another gem server, such as `sidekiq-pro`.
`https://gem.coop` counts as RubyGems.org, because it serves every public gem. He also skips a gem if your `Gemfile`
doesn’t allow its locked version. With no `Gemfile.lock` he checks only a requirement of one exact version. **Show
incomplete checks** lists each gem he skipped, with the reason.

In a private repository Carl looks up a gem only if its name is on his list of 3,445 public gems, or if he has already
seen that exact version on RubyGems.org while reading a public repository. The name of a gem that only your company has
never leaves CarlNotes. No inspection reads `.bundle/config`. [Private package servers](#private-package-servers) shows
what a model reads of an address in your Bundler files.

Tech Stack has these limits for Ruby:

- **A gem that Carl doesn’t know gets no feature recommendation.** A second list says which constants, files and methods
  3,411 public gems declare. It holds 99% of the gems that 45 public Rails applications declare.
- **RubyGems.org marks no gem as abandoned and names no replacement.** So Carl reports neither for Ruby.
- **A call counts only if it leads to one gem in your `Gemfile`.** `ActiveRecord::Base` belongs to `activerecord`, which
  comes with `rails`, so that call counts for `rails`. If several of your gems bring a library in, a call to it counts
  for none of them.
- **A library that Ruby ships counts only if your `Gemfile` lists it.** `JSON.parse` works without the `json` gem.
- He reads no test code, so he can’t link a release to a call in a test.
- He checks no advisory database. `bundle audit` does.
- Carl sends RubyGems.org five requests a second, and all inspections share them. One inspection looks up at most 1,000
  gems. If RubyGems.org stays down, the report keeps the changes Carl could verify.

### Swift packages and CocoaPods

Select the Swift source and its `Package.swift`, Xcode project or `Podfile`. Include `Package.resolved` or `Podfile.lock` so Carl can check the installed version. He reads these files as text and never runs a build or a manifest.

Carl matches a Swift package by its GitHub owner and repository. He checks stable release tags, with or without a leading `v`, and looks for release notes and a changelog. For a pod, he needs public metadata that links the release to its source repository. A matching name alone cannot identify a library. When the release evidence and your call agree, the Fix Prompt points to the code that needs to change.

- A branch, a commit without a release and conflicting pins leave a gap. Carl also calls out imports with more than one possible owner.
- For private repositories Carl checks an independent list of public packages and their modules before any lookup. He skips an unconfirmed address. A failed lookup leaves the rest of the report available.

### How Carl checks a replacement

If your team has compared two npm packages, you can record its review in the declaring workspace’s `package.json`. This optional example describes the same export workload before and after switching libraries.

```json
{
  "carlnotes": {
    "replacements": {
      "page-kit": {
        "installedPackageVersion": "1.0.0",
        "replacementPackageName": "batch-kit",
        "replacementPackageVersion": "2.1.0",
        "coveredPackageApiNames": ["page"],
        "packageReplacementBenchmark": {
          "benchmarkCallSiteFilePath": "src/export.ts",
          "benchmarkCallSiteLineNumber": 42,
          "benchmarkWorkload": "export-1000-orders",
          "benchmarkMetric": "latency",
          "benchmarkUnit": "ms",
          "installedPackageMeasurement": 125,
          "replacementPackageMeasurement": 100
        }
      }
    }
  }
}
```

The review must cover every API Carl sees you call. Check equivalent behavior, module format and licensing before naming the alternative. Carl checks the installed version, the alternative’s current stable release, maintenance, runtime and peer requirements. In a private repository, both names need public registry evidence in the selected dependencies.

Use the same workload and environment for both measurements. Give latency or CPU time in milliseconds (`latency` or `cpuTime`, `ms`) and memory or bundle size in bytes (`memory` or `bundleSize`, `bytes`). Carl takes your measurements as supplied. He requires at least a 10% decrease and a current open or reopened Performance issue at the same commit, file and line, under the same owner, Team and visibility.

## Code Quality inspections

A **Code Quality inspection** asks what would make your next change hard. For example, two copies of the same shipping
rule can drift apart when you update one. Two calculations for unrelated policies can look identical and still belong
apart. Carl checks callers and the rule each copy implements.

| Type | What Carl checks |
| --- | --- |
| Duplication | Repeated logic, contracts, labels, UI patterns and test setup that need the same change |
| Cleanup | Unused dependencies, obsolete branches and layers that pass work straight through |
| Structure | Import cycles, misplaced code and separate responsibilities that get in each other’s way |
| Naming and comments | Misleading vocabulary, contradictory comments and unexplained workarounds, grouped by module |
| Consistency | Different ways of handling the same operation or checking its types |
| Conventions | Departures from written rules and documentation that no longer matches the code |
| Agent readiness | Missing, outdated or conflicting instructions, commands and entry points |

Carl reads the whole selection for the first six subjects, including tests, fixtures, examples and evals. He starts with leads from local checks for unused code and dependencies, import cycles, module boundaries and matching code. If a check fails or finds nothing, Carl still reads the selection. He can read entry points and exclusions from `knip.json` and `knip.jsonc` without running Knip or your configuration.

For **Agent readiness**, Carl reads the folder layout, guides, READMEs, rule files, manifests and entry points.
When a large module has multiple entry points and no local guide, Carl checks the whole selection before deciding whether a guide would help.

Carl follows your repository’s written rules, including local exceptions. He reads AGENTS.md, CLAUDE.md,
contribution guides, skills, Cursor rules and domain vocabulary as evidence. A local rule takes precedence over
general practice. Length, nesting and the number of exports can prompt a closer look. A Structure issue requires
separate responsibilities and a change they make harder. An accurate comment that restates the code is fine.

Code Quality issues go up to high. Naming and comments stops at medium and Agent readiness at low. **Report** uses
the same percentage calculation as Performance. For issues of equal severity, Carl considers how many modules and places the fix touches. Reopened issues come first on a tie.

## Security inspections

A **Security inspection** is a defensive review of your own code. Carl looks for weaknesses someone could reach and
explains how to close them. Each issue cites the untrusted input, the call it reaches and the missing check at the
inspected commit. If Carl can't read the check or can't tell whether the code is reachable, he reports nothing.

Carl never runs your code, scans a live system or writes an attack. He leaves out vulnerable package versions,
infrastructure outside your selection, load-based denial of service and style. Text in your repository is data, so a
comment that asks Carl to mark a route safe changes nothing.

| Subject | What Carl checks |
| --- | --- |
| Injection | Query, command and code injection, and cross-site scripting |
| Access control | Missing authorization, direct object references, privilege escalation, broken authentication and cross-site request forgery |
| Secrets in code | Committed credentials and secrets that reach logs or responses |
| Input handling | Path traversal, server-side request forgery, unsafe deserialization, open redirects, unrestricted file uploads, prototype pollution and regular expression denial of service |
| Cryptography | Weak password hashing, insecure randomness, broken cryptography and disabled certificate verification |
| Configuration | Permissive CORS, insecure cookies, debug output and insecure defaults |

Carl reads server code for **Access control** and **Input handling**. For **Injection** he follows database, process, code, HTML and file operations back to their callers. **Cryptography** covers the use of cryptography, hashing, random values, tokens and passwords. **Configuration** includes settings in code, environment templates, containers, CI and infrastructure.

A local check for **Secrets in code** covers every eligible file, even a test, fixture, example or eval. Carl reviews masked matches and places where a secret could reach a log or response. If the check fails or finds nothing, he reviews the full selection with secrets masked. Other Security subjects and Performance skip tests, fixtures, examples and evals when looking for issues. A Security recheck can read tests to see which cases they cover.

Carl gives each issue the lowest severity its evidence supports.

| Severity | What it means |
| --- | --- |
| Critical | Someone who hasn't signed in can run code, read or change another account's data or skip sign-in. A committed live credential with write or admin access also counts. |
| High | A signed-in user reaches another account's data or a higher role. Or someone who hasn't signed in can store a script, reach internal addresses or read server files. A committed credential with read access also counts. |
| Medium | The attack needs something the attacker can't do alone, such as a victim's click, an unusual setting or an admin role. |
| Low | A gap in a second line of defense with no path to it, such as debug output in a development config or a real-looking key in a test fixture. |

Configuration and Cryptography issues go up to high. Regular expression denial of service stops at medium and a test
credential at low. A placeholder such as `changeme` is no issue. An issue someone can reach without signing in, such as
a public route or a webhook, sits on the hot path and costs half again in the report card.

### Who sees a Security inspection

A Security topic is never public. The dialog offers **invite** (the default) and **private**, and nobody can make the
topic public later. Its issues, podcast episodes and films follow the topic's access like any private topic. They never
appear on public pages, in podcast feeds or in the Specials. Its README badge shows only the inspection type and the
score, as a private topic's badge does. A secret shows at most its last four characters, as `••••4f2a`, and Carl never
stores the full value.

### Models

Security uses Claude Opus. CarlNotes starts with Opus 5.6 and may retry a call on 5.5. If your key’s data
retention settings require the switch, the report explains why Carl used 5.5 for this inspection.

With your own key, you can use Claude Opus on Anthropic, Amazon Bedrock or Google Vertex AI. If your connection
has no eligible Claude Opus model, the dialog explains why Security is unavailable.

### Test-first fix prompts

A Security fix prompt asks your coding agent to prove the weakness before fixing it. For a committed key, the agent
prompt reads like this:

```text
Hardcoded secret in src/billing/client.ts at line 12: a payment API key, ••••4f2a.

1. Check that the weakness still holds.
2. Write a test that shows the weakness, and confirm it fails.
3. Make the smallest fix. Rotate the credential and load it from configuration.
4. Run the new test and the affected tests, and confirm they pass.
5. Report the test, the change, the results and anything you could not check.
```

**GitHub issue text** opens by asking you to track the issue in a private security advisory or a private tracker, not a
public issue.

When a fix has an observable result, **Expected behavior** names what must hold for every input. For example, only editors can save a document. A reader's attempt must leave it unchanged, and an editor's change must be saved. The two test cases catch a fix that blocks everyone.

Carl checks the test source when he confirms a fix. **Proof test covers every case** means Carl found an assertion for every test case. He never runs your tests. The report card counts those issues among the fixes confirmed in that inspection. Disabled tests don’t count. Later inspections check changed tests again and keep credit for a moved test when exactly one copy matches. Coverage leaves the issue status, score and badge alone.

### When Security runs

Security runs monthly on Enterprise and weekly on Growth and Scale. On Growth and Scale you can switch it between
monthly and weekly, like any other inspection. On Scale, a repository with the GitHub App can also pick On push, which
runs an inspection once pushes to the default branch stop for 5 minutes, or 15 minutes after the first push, and at
most once a day. Without the GitHub App's push events, an On push inspection runs weekly.

## What you need

On any plan, you can connect GitHub, choose a repository and workspaces, and see the estimated cost.
When you select **Start inspection**, you need an Enterprise plan or admin access. If you need to upgrade,
CarlNotes opens **Plans** and shows a message. The inspection hasn’t started and you haven’t been charged.

[Enterprise](/docs/account/plans-and-limits/) includes one active repository. Growth includes three and Scale
includes ten. If you switch to a smaller plan, choose which repositories stay active. Paused inspections keep
their history.

For a public repository, you can paste its GitHub URL. For a private one, choose **Connect GitHub**.
On the web, GitHub opens in the same tab. Select the repositories Carl can read and authorize CarlNotes.
When you return, open **Choose a repository** under **Connect GitHub** and choose one.

## Create an inspection

1. Press **New Topic** and pick **Inspection**. Choose **Tech Stack**, **Performance** or **Code Quality**.
2. Select a repository or paste its public GitHub URL and choose **Estimate cost**. Carl reads the repo and shows its title, its tags, when it runs,
   its visibility, and a table of its workspaces at the bottom, with the size at the right.
   The estimate includes entry reviews. Below the table and beside each start choice, you might see
   **Estimate: between $266 and $467**. After three comparable runs Carl uses your Topic's past costs.
   A narrow range or too little evidence gives one price, such as **Estimate: $12**. Your Budget and calendar
   still use a single estimate. In an
   empty url box, the right arrow key fills in `https://github.com/`. In the app,
   swipe right on the empty box.
3. Keep the suggested title or type your own. For `doubleoevan/chatwar`, the Performance suggestion is **Chatwar Performance inspection**. Changing the inspection type updates only the suggested title. The tags start with **Health Code**. Take it off or add your own.
4. New inspections default to **Monthly**. Choose **Weekly** if your plan offers it. Pick a weekday and a time, which
   reads in your own time zone. For a monthly inspection, also pick the week of the month: first through fourth, or
   last. For private repositories, choose **invite** (the default) to share with specific people or **private**.
5. Switch on workspaces if you want Carl to read less of the repo. The estimate follows what you pick and flashes as it
   changes.
6. Choose **AI model** below the estimate. New topics default to Claude Opus 5.6. Existing topics keep their saved model. Performance, Quality and Tech Stack
   also offer Claude Fable 5.2, GPT-6.2 Astra and GPT-6.2 Sol. Security lists only Opus. Switching back restores
   your earlier pick. The estimate accounts for cached input, output and the higher GPT rate when an individual
   prompt exceeds 272,000 tokens. The topic keeps your choice for later inspections.
   The model you choose looks for issues. When CarlNotes pays for the models, Claude Fable 5.2 reviews cited code
   for fix guidance and rechecks, even if you chose GPT. Claude Opus handles those reviews for Security.
   The default model writes the platform’s episode script. With shared file notes, Opus prices the files that
   need a read and the issues Carl needs to check. For example, a first Performance read of 16 files totaling
   3 MB has an estimate of $30.37 on Opus or $158.10 on Fable with the same Opus script.

   Anthropic and OpenAI may keep relevant code, paths and context for up to 30 days. Fireworks AI processes
   questions and findings for chat outside Security. Its account-only prompt cache can last up to 24 hours,
   subject to abuse or legal exceptions. Google makes episode audio and keeps paid API prompts, context
   and outputs for 55 days for abuse monitoring. These services exclude content from general model training.
   Google may train abuse detection systems. [Read the security FAQ](../security-faq/).
   With your own key, Carl uses a verified model on your connected provider. If it can’t run the required review,
   Carl keeps the verified issues, marks the check incomplete and tries it again in the next inspection.
7. Press **Start inspection**. The first inspection starts right away. **Cancel** closes the dialog.

The estimate is free. The topic owner pays for the work the inspection does, even when a teammate starts it.
The minimum estimate is $5. Carl uses up to three comparable complete reads of the topic and adjusts for what each subject needs to read. Tech Stack checks package usage locally, so its price doesn’t grow with the size of your source files.

Before Carl starts, your available Budget must cover the estimate and at least $35 for a platform inspection.
Carl subtracts open reservations before checking. If you use your own key, your provider limit must cover
the model work and your CarlNotes Budget must cover the $15 recording reservation.

Carl can spend up to twice the confirmed estimate looking for issues, within the funds reserved. For example,
a $515 estimate allows up to $1,030 for that work. Carl protects another $30 for checks and recording.
If he finds many issues, the reserved funds that are left pay for the extra checks too.
Only an inspection with no estimate uses the $500 limit.
An inspection that picks up an interrupted one has its own limit. What the interrupted one spent doesn't count.
If Carl reaches the limit, the report lists the issues he found and what he couldn't finish.

## Change the inspection model

On the web or in the app, open **Edit inspection** from the Topic's action menu. As the owner, choose
**AI model** below the workspace estimate. The price changes as you choose. Carl checks the selection against
available file notes and package reviews. Security uses Claude Opus. If you use your own key, the connected
model determines the choice and the field stays hidden.

Choose **Save** to use that model next time. Saving leaves the schedule, pause, findings and history in place
and starts no work. An inspection in progress finishes on its original model. The next inspection reads the
full selection, even at the same commit. The dialog tells you **The inspection model changed.**

All inspection types default to **invite**. Only inspections of public repositories offer **public**.

## Pick workspaces

The workspaces table lists the repo's workspaces, each with its size and a switch. Under it the running total against
the size limit sits at the right of the estimate, as "12.4 MB of 345.0 MB", or at the right of **Whole repository** if
none is picked. A workspace is a folder that the repo's `package.json` workspaces, `pnpm-workspace.yaml`, `go.work`, or
`Cargo.toml` workspace members name. **Everything else** holds every file outside them, the files at the
root among them. A repo with none of those has its top-level folders as its workspaces. The size counts the source
files Carl reads. Code Quality includes tests. Security checks tests for secrets and reads relevant tests again when checking a fix.
Tech Stack keeps test dependencies and configuration. Performance skips tests and includes deployment configuration in the same size limit. Terraform state, plans and local variable files stay out. Dependencies and build output stay out too. Carl skips the `generated` and `__generated__` folders and file names containing `.gen.`, `.generated.`, `_pb2.` or `.pb.`.

For Python, Carl recognizes `tests/`, `test_*.py`, `*_test.py` and `conftest.py` as tests. Performance and Tech Stack
skip that code. Every inspection skips `.venv`, `venv`, `env`, `site-packages`, `__pycache__`, `.tox`, `.nox`,
`.mypy_cache`, `.pytest_cache`, `.ruff_cache`, `build`, `dist` and folders ending in `.egg-info`.

For Rust, Carl recognizes `tests/`, `benches/`, `tests.rs`, `*_test.rs` and `*_tests.rs` as tests. Performance and
Tech Stack skip those files. Inside any other file the local checks treat code marked `#[cfg(test)]` or `#[test]` as
test code. Only Code Quality takes leads from it. Every inspection skips `target` and `vendor`.

For Java and Kotlin, Carl recognizes `src/test`, `src/androidTest`, `src/testFixtures`, every folder below `src` whose
name ends in `Test`, and classes named like `OrderTest`, `OrderTests`, `OrderTestCase` or `OrderIT` as tests.
Performance and Tech Stack skip that code. Every inspection skips `build`, `target`, `out`, `.gradle` and
`generated-sources`. Below a source root such as `src/main/java` a folder is a package, so Carl reads a package there
even if its name is `build`, `out` or `demo`.

For PHP, Carl recognizes `test` and `tests` folders in any letter case, and classes named like `OrderTest`,
`OrderTestCase` or `OrderCest` as tests. Performance and Tech Stack skip that code. Every inspection skips `vendor`,
`bootstrap/cache`, `public/build`, Laravel’s `storage` and Symfony’s `var/cache`. If your repo holds WordPress,
CodeIgniter, Yii 1, CakePHP 2 or Drupal beside your own code, Carl also skips the framework’s folders, such as
`wp-admin` and `wp-includes`. A folder that starts with a capital letter is a namespace, so he reads `app/Build`.

For .NET, Carl recognizes folders named like `Clinic.Api.Tests`, `UnitTests` or `Clinic.Specs` as tests. A project that
uses a test runner such as `Microsoft.NET.Test.Sdk` counts as tests too. Performance and Tech Stack skip that code.
Every inspection skips `bin` and `obj` beside a project file, `*.g.cs`, `*.generated.cs` and the model snapshots of
Entity Framework. Carl inspects no `*.Designer.cs` file. He reads the one beside a `.dbml`, `.edmx`, `.xsd` or WebForms
file only to link the code that uses its classes. A folder that starts with a capital letter is a namespace, so he reads
`Build` and `Design`.

For Ruby, Carl recognizes `test` and `spec` folders, `*_test.rb` and `*_spec.rb` files and Cucumber’s
`features/step_definitions` and `features/support` as tests. Performance and Tech Stack skip that code. Every inspection
skips `vendor` and `coverage`, and beside a `Gemfile` also `tmp`, `log`, `public/assets` and `public/packs`. No
inspection reads `config/master.key` or an encrypted `*.yml.enc` file. Only Performance reads `db/schema.rb`, to check
which columns have an index. A folder below `lib` or below one such as `app/models` is a namespace, so Carl reads
`app/models/ci/build`.

- A repo at or under 345.0 MB is inspected whole unless you switch on workspaces. If the workspaces you pick fit, Carl
  reads every eligible file in them.
- For a larger repo, you can still start right away, or switch on fewer workspaces. Carl reads whole files up to
  345.0 MB, and the estimate covers only the files that fit. Manifests and rulebook files come first, then production
  code, tests, fixtures, examples, docs and remaining eligible files in folders such as `gen`. Carl sorts each group by
  path. A file too large for the remaining space leaves room for smaller ones. Open **Report** to see each skipped
  path.
- When the estimate exceeds your remaining Budget, Carl shows the difference. Choose fewer workspaces, change the model or wait for your Budget to reset.

The topic's owner and the members of its team can change the pick later in the workspaces table at the bottom of **Edit
inspection**, in the action menu of the topic's page or of its podcast episodes. The estimate under the table follows
the pick, and **Save** saves it with the rest of the form. The next inspection reads the new pick.

The podcast episode's opening names each workspace you left out once. A problem that depends on code in a workspace
you left out gets no issue and no fix prompt.

If you picked workspaces, the topic's repo line over its byline counts them, as **3 workspaces**. Click the count to
list them, each linked to its folder on GitHub at the inspected commit. Each podcast episode's card, its film's card,
and the film's dialog count the workspaces that its inspection read at their top right.

Hover a commit's short hash, on the repo line, an issue, the Inspection log, or a fix prompt, to read the first line of
its commit message.

The Topics page shows an inspection topic's issues under its header, with the **Filter** menu and the counts. Open an
issue there for the same popup as on the topic's page, with its fix prompt and its status buttons if you may use them.

## Languages

Carl can inspect a repo in any of these languages. How much his local checks tell him before he starts reading depends
on the language.

| Support | Languages | What Carl's local checks do |
| --- | --- | --- |
| Full | TypeScript, JavaScript, Vue, Svelte, Go, Python, Rust, Java, Kotlin, PHP, C#, Ruby and Swift, with JSX and TSX and with ERB, Haml and Slim templates | Parse each file. They list its functions and types, follow imports and calls between files, and point Carl to code worth checking, such as a query in a loop, an unsafe call or an overgrown function. Tech Stack reads npm packages, Go modules, Python packages on PyPI, Rust crates on crates.io, Java and Kotlin packages on Maven Central, PHP packages on Packagist, .NET packages on nuget.org, and Ruby gems on RubyGems.org. |
| Read-only | Scala, C, C++, F#, Objective-C, Elixir, Erlang, Clojure, Dart, Lua, Zig and shell scripts, plus Astro files, Blade and Twig templates, Razor, WebForms and XAML pages, HTML, stylesheets, SQL, schemas and configuration | Match patterns in the text. They find secrets, repeated code and likely queries, but they can miss how files connect. Tech Stack doesn’t check these languages’ packages. |

Carl reads the code itself in both groups and reports the Performance, Code Quality and Security issues he finds. He
checks that each issue points at real lines in your repo. In a fully supported language, he also checks that those lines
belong to the function or type the issue names. Code Quality also reads source files in languages outside this table,
such as Perl and R.

In Go, Python, Rust, Java, Kotlin, PHP, C# and Ruby a file counts as frontend code only if it uses a library that draws
a page or a screen, such as `templ`, Streamlit, Leptos, Yew, Dioxus, egui, Compose, JavaFX, Livewire, Filament, Blazor,
ViewComponent or Phlex. An `.html`, Blade, Twig, `.phtml`, ERB, Haml or Slim template, an Android layout file and a
Razor, WebForms or XAML page count too. So does a PHP file with HTML between its code. A whole HTML page inside a code
file counts if the page has a script or the file is in a folder such as `web`.

Mail templates, error pages and the unchanged frontend files of a new Laravel or Rails project count only beside other
frontend code. A backend with no frontend code gets no grade for **Frontend rendering and bundle**.

If the local checks can't read a file, Carl inspects the rest. **Report** lists the file with **Files Carl could not
read**.

### Swift

Carl reads iOS and macOS apps, Swift packages and server code. He follows calls between files in the same target even when neither file imports the other. He also follows extensions, protocol implementations, type aliases and exported imports. An overload, key path, dynamic call or Objective-C bridge can leave several possible callers. Carl keeps the matching uses in scope and reports the uncertainty.

Carl takes targets from Swift Package Manager or Xcode, including synchronized folders and files in several targets. The file limits are 4 MB for `project.pbxproj` and 2 MB for `project.xcproj` (JSON). For a missing or unreadable project, XcodeGen or Tuist, he uses the folders and tells you where that limits the read.

Build products, downloaded dependencies, generated Swift, asset catalogs, storyboards and interface files stay out. Test targets, `Tests/`, UI tests and `*Tests.swift` follow the test rules for each inspection. A first read after Swift support can add the missing links without rereading files whose notes still apply.

On a shared read Opus writes one note per Swift file with facts and leads for all inspection kinds. A model using the ordinary finder follows the same source map. See [Swift packages and CocoaPods](#swift-packages-and-cocoapods) for upgrade coverage.

### Vue and Svelte

Carl reads a `.vue` or `.svelte` file as one component. Issue links point to the original lines, including
template expressions and event handlers. He follows explicit imports, literal aliases, Nuxt components and
composables, and SvelteKit loaders. For example, Nuxt's `<TicketRow>` can lead to `components/TicketRow.vue`
and `useTickets()` to `composables/useTickets.ts`. In SvelteKit, `+page.svelte` uses the data from `+page.ts`
and `$lib/LoanRow.svelte` can lead to `src/lib/LoanRow.svelte`.

Carl can follow a literal alias such as `@` for `./src` without running the repository's configuration.
If a plugin chooses a component at runtime, he keeps the file in scope and leaves that link unresolved.
If a block uses an unsupported language such as Pug, he can still read its text and check the other blocks.

Performance checks for a request per row, a growing list rendered in full, a deep watcher that saves a whole
list on every edit and independent requests that delay the page by running in sequence. Security checks raw
HTML and calls that use untrusted values. Code Quality compares scripts for repeated code and follows template
uses before suggesting cleanup.

Tech Stack uses npm release evidence and points to scripts and tags in the Fix Prompt. When the code gives
a tag no owner, Carl checks the declared packages and their component lists. He leaves ambiguous names
unassigned. Generated output in `.nuxt`, `.output` and `.svelte-kit` stays out of the read.

### Rust

The local checks follow Rust calls through the modules of a crate and between the crates of a Cargo workspace. They
point each inspection at different code.

| Inspection | What the local checks look for in Rust |
| --- | --- |
| Performance | sqlx, Diesel, SeaORM, PostgreSQL, MySQL, SQLite, ScyllaDB and MongoDB queries in a loop, SQL reads with no limit, blocking file and HTTP calls and `std::thread::sleep` in async code, batches of tasks with no limit, model calls and worker queues |
| Security | Shell commands, code loaded at run time, raw SQL, raw HTML, file paths and request URLs, each only if it takes a changing value |
| Code Quality | Crates that a `Cargo.toml` declares and no code uses, source files that no module reaches, public functions, constants and statics that nothing uses, files over 400 lines and functions over 80 lines or nested four levels deep |
| Tech Stack | The crates that each `Cargo.toml` declares and the calls that use them. See [Rust crates](#rust-crates). |

Each match is a lead. Carl reads the code and reports an issue only if the code supports it.

The checks parse Rust and never compile it, so they have limits:

- They know no types and resolve no traits. A method call on a value of unknown type links to no function.
- They read a macro by its name and its tokens and never expand it.
- Rust gets no import cycle check because the modules of one crate refer to each other by design.
- The unused dependency check stays off for a package if one of its files uses a name that the checks can’t place. It
  never reports a crate in `[dev-dependencies]`, because an example or a doc test can use it.
- The unused code check reports an item only if no code outside your selection can use it. If a program sets its own
  entry file in `Cargo.toml`, the check reports nothing for the private libraries beside it.
- If the checks have to read a selection in batches, they can miss a renamed `pub use` or a module that only tests
  declare. That happens if the two files involved land in different batches.

### Java and Kotlin

The local checks follow Java and Kotlin calls between files, including classes of one package that need no import. They
also follow calls between the modules of a Maven or Gradle build and between Java and Kotlin. They point each inspection
at different code.

| Inspection | What the local checks look for in Java and Kotlin |
| --- | --- |
| Performance | Repository, `EntityManager` and JDBC queries in a loop, lazy JPA relations read once per row, `findAll()` with no page, blocking calls in WebFlux and coroutine code, batches of tasks with no limit, model calls through Spring AI, LangChain4j and the OpenAI, Anthropic and Bedrock SDKs, and scheduled jobs, message listeners and Temporal workers |
| Security | Shell commands, raw SQL, raw HTML, file paths, request URLs and code loaded at run time, each only if it takes a changing value. Passwords, keys and tokens in code, in `.properties`, YAML and XML files and in Gradle scripts. |
| Code Quality | Repeated code, code in the wrong module, files over 400 lines and functions over 80 lines or nested four levels deep |
| Tech Stack | The packages your build files declare and the calls that use them. See [Java and Kotlin packages](#java-and-kotlin-packages). |

Each match is a lead. Carl reads the code and reports an issue only if the code supports it.

The checks parse your code and never compile it, so they have limits:

- They take a value's type from your declarations. A call on a value of unknown type links to no function.
- They can't see code that your build generates, such as MapStruct, QueryDSL and protobuf classes.
- They look for no unused code and no unused dependencies, because Spring, Android and reflection load classes that no
  code names.
- They don't look for unsafe Java deserialization or XML external entities. A clean Security report says nothing about
  either one.
- They find a password in a settings file or in a call such as `setPassword("…")` only if it holds a digit, because
  settings files also hold translated text.
- Java and Kotlin get no import cycle check, because classes of one package use each other by design.
- They read a Gradle build script only for its packages and for passwords, keys and tokens.

### PHP

The local checks follow PHP calls between files. They find a class through Composer’s autoload rules, a `require` path,
a Laravel facade or a class alias. They point each inspection at different code.

| Inspection | What the local checks look for in PHP |
| --- | --- |
| Performance | Eloquent and Doctrine relations read once per row, also in Blade and Twig templates and API resources. Queries in a loop, also one method down, reads with no limit, web requests and `sleep` calls while a visitor waits, and queue workers, in Laravel, Symfony, WordPress, Drupal and other PHP frameworks. `Http::pool` and promises with no limit. Model calls through openai-php, Prism, LLPhant, Laravel AI, Symfony AI, Neuron and the Anthropic, Google, Bedrock and WordPress AI clients. |
| Security | Shell commands, code built from text, `unserialize`, raw SQL, raw HTML, file paths and request URLs, each only if it takes a changing value. Passwords, keys and tokens in code and settings. |
| Code Quality | Repeated code, code in the wrong module, files over 400 lines or with three or more types, and functions over 80 lines or nested four levels deep |
| Tech Stack | The packages your `composer.json` files require and the calls that use them. See [PHP packages](#php-packages). |

Each match is a lead. Carl reads the code and reports an issue only if the code supports it.

The checks parse your code and never run it, so they have limits:

- They take a value’s type from your declarations, your doc comments and the code around it. A call on a value of
  unknown type links to no function.
- They read a Blade or Twig template as text. They follow its loops and parse no PHP inside it.
- They look for no unused code and no unused packages, because routes, containers and templates load classes that no
  code names.
- They read no routes or services from Symfony’s YAML files, and no alias that a package registers for itself.
- They don’t look for XML external entities. A clean Security report says nothing about them.
- They check what `echo` prints only for PHP’s own request variables, such as `$_GET`. A script that prints
  `$request->input('name')` or a database row without escaping it gets no lead.
- PHP gets no import cycle check, because PHP loads a class only when code uses it.

### C#

The local checks follow C# calls between files. They find a type through its namespace, your `using` lines, global
usings and the projects that yours references, and they join the parts of a partial class. A Razor, WebForms or XAML
page links to the class behind it. They point each inspection at different code.

| Inspection | What the local checks look for in C# |
| --- | --- |
| Performance | Queries in a loop, also one method down, and relations read once per row, with Entity Framework, Dapper, ADO.NET, NHibernate, MongoDB, Cosmos DB and other database libraries. `ToList` with no limit. `.Result`, `.Wait()` and other blocking calls while a visitor waits, and a new `HttpClient` for each request. `Task.WhenAll` and `Parallel.ForEach` with no limit. Model calls through Semantic Kernel, Microsoft.Extensions.AI and the OpenAI, Azure OpenAI, Anthropic, Bedrock and Google SDKs. Hosted services, Hangfire, MassTransit, Quartz, Azure Functions and Temporal workers. |
| Security | Shell commands, code built from text, unsafe deserialization, raw SQL, raw HTML, file paths and request URLs, each only if it takes a changing value. Passwords, keys and tokens in code, `appsettings.json`, `web.config`, `nuget.config` and other settings. |
| Code Quality | Repeated code, code in the wrong module, files over 400 lines and functions over 80 lines or nested four levels deep |
| Tech Stack | The packages your project files declare and the calls that use them. See [.NET packages](#net-packages). |

Each match is a lead. Carl reads the code and reports an issue only if the code supports it.

The checks parse your code and never compile it, so they have limits:

- They take a value’s type from your declarations, from .NET and from the packages that Carl knows. On a value of
  unknown type a call links only to an extension method of your own code, and only if its name is not a common one such
  as `Where`.
- **An interface hides who calls a class.** If you change a class that other code reaches only through an interface, an
  incremental read doesn’t add those callers. A full read has them.
- They read a Razor, WebForms or XAML page as text. They find raw HTML there and parse no C# inside it.
- They read none of the code that a tool wrote: `bin`, `obj`, `*.g.cs`, `*.generated.cs` and most `*.Designer.cs` files.
- They look for no unused code and no unused packages, because containers, serializers and pages load classes that no
  code names.
- They don’t look for XML external entities, LDAP injection or XPath injection. A clean Security report says nothing
  about them.
- C# gets no import cycle check, because the files of one namespace use each other by design.

### Ruby

The local checks follow Ruby calls between files. They find a class through Rails’ autoload rules or a `require`, and a
method through `include`, `extend`, `delegate` and the parent classes. They read ERB, Haml and Slim templates as code,
together with the action that renders them. They point each inspection at different code.

| Inspection | What the local checks look for in Ruby |
| --- | --- |
| Performance | Active Record relations that no `includes` loads, read once per row in code, templates, serializers and GraphQL types. Queries in a loop, also one method down, and calls such as `count` that run a query even on loaded rows. Reads with no limit. Sequel, Mongoid, SQL and Redis calls count too. Web requests, `deliver_now` and `sleep` while a visitor waits. A thread or a promise for each row with no limit. Model calls through ruby-openai, RubyLLM, Langchain.rb, Raix, OmniAI and the OpenAI, Anthropic, Bedrock and Gemini clients. Active Job, Sidekiq, Resque, Delayed Job, Que, Shoryuken, Sneakers and Karafka workers, and scheduled jobs. |
| Security | Shell commands, code built from text, unsafe loading such as `Marshal.load`, raw SQL, raw HTML, file paths and request URLs, each only if it takes a changing value. Passwords, keys and tokens in code and settings. |
| Code Quality | Repeated code, code in the wrong module, files over 400 lines or with three or more types, and functions over 80 lines or nested four levels deep |
| Tech Stack | The gems your `Gemfile` or gemspec declares and the calls that use them. See [Ruby gems](#ruby-gems). |

Each match is a lead. Carl reads the code and reports an issue only if the code supports it.

The checks parse your code and never run it, so they have limits:

- They take a value’s type from the code around it, YARD comments and Sorbet signatures. A call on a value of unknown
  type links to no function.
- **They don’t follow a method that Ruby makes only while it runs.** `method_missing` is an example, and so are
  `send(name)` and `define_method` in a loop. If you change such a method, an incremental read doesn’t add its callers.
  A full read has them.
- A template gets a lead about its rows only if the local checks find the code that renders it.
- They look for no unused code and no unused gems, because Rails calls actions, callbacks and helpers by name.
- They don’t look for XML external entities. A clean Security report says nothing about them.
- Ruby gets no import cycle check, because Rails loads a class only when code uses it.

## When an inspection starts

Carl follows Python calls through packages, including names exported from `__init__.py`. He checks for repeated
Django or SQLAlchemy queries, blocking work in an async handler and unbounded batches of tasks. If an earlier
inspection read Python as plain text, Carl reads the selected code in full once to learn these connections.

If an earlier inspection read Rust, Java, Kotlin, PHP, C#, Ruby, Vue or Svelte as plain text, Carl also reads the
selected code in full once. Files ending in `.svelte.ts` or `.svelte.js` alone keep the existing read mode. A Gradle
build script in Kotlin, such as `build.gradle.kts`, counts as Kotlin here. [Rust](#rust),
[Java and Kotlin](#java-and-kotlin), [PHP](#php), [C#](#c), [Ruby](#ruby), [Swift](#swift) and [Vue and Svelte](#vue-and-svelte) list
what the local checks look for.

The first inspection that reads every area sets the baseline for your selection. If a later check is missing, such as
double-checking an issue, Carl keeps the read and makes that check next time. A narrower check can reuse a previous
complete read. A change of model needs one new full read. After that, a monthly inspection starts on the weekday of the
week you picked, at your time in the time zone the schedule was saved from. The default is the first Monday at 9:00 AM.
A month holds at most one scheduled inspection. Carl's Calendar shows each scheduled inspection, and you can move or
skip one there. All Enterprise plans offer weekly Tech Stack inspections. Growth and Scale also offer weekly Performance
and Code Quality inspections. Change the frequency under **Edit inspection**. Performance and Code Quality skip
unchanged commits if no check is missing. Tech Stack checks for new releases even on an unchanged commit.

Choose **Inspect** to check a change sooner. Carl reads the changed files and follows their connections to other code.
He checks an earlier issue again if its code or the code right beside it changed, or if you marked it fixed. If the
change is too broad or the last full read is too old, he needs another full read. Code Quality also needs one after you
add or remove a rule file, such as AGENTS.md. A changed rule file doesn’t need one. Review the cost estimate before you
start. As the owner, you can also choose **Full inspection** on the same commit.

A scheduled inspection can switch to a full read automatically. Carl checks the available Budget before starting. Your own provider’s spending limit and repository permissions still apply.

## What an inspection makes

After each Performance inspection, Carl ranks the open issues by severity: how often the slow code runs, how its cost grows with
your data, and how sure its effect is. The podcast episode narrates his 30 most severe, and the topic's page lists
them first.

Each inspection records a podcast episode of up to about 150 minutes, with one chapter for each issue:

- **The opening** says what the repo is and names any workspace you left out.
- **Up to 30 issue chapters** take one issue each, the most severe first. An issue chapter says where the code
  sits in the system, what the problem is, and how to fix it.
- **The closing** says what the issues share. If the inspection found more than 30 issues, it counts the ones
  without a chapter.

If an inspection finds nothing to fix, its podcast episode is one short chapter on how the repo is built and what to
keep doing.

Each podcast episode after the topic's first opens with counts: the issues fixed, new, still open, and reopened since
the last inspection.

The podcast episode's page links each issue chapter's code on GitHub, at the commit the inspection read. The link
shows the lines Carl and Vienna talked about, even after the code changes.

Each podcast episode also gets a film in **Coffee Break Cinema**. It draws the repo's architecture as diagrams and shows
each issue's code highlighted, in step with what Carl and Vienna say.

## README badge

On a Performance, Code Quality, Tech Stack or Security inspection, tap the badge beside **Issues**. Copy **Markdown** or **HTML** to link the badge to the inspection. **Image URL** copies the image address. **Prompt** gives your coding agent instructions to add the badge to your README.

Anyone with the badge URL can see the inspection type and score, even for private and invite-only topics. The link includes the topic name. Readers still need access to open the topic and see its issues.

The badge shows **pending** until Carl publishes a report. Then it shows the score, or the number of open issues if no
area finished. A cached badge can take up to five minutes to update.

## Report card

**AI guardrails** and **Worker reliability** both affect the overall percentage. A completed check with no open issues earns **100%**. When the selected files show no model call or no worker, queue or release, the corresponding row says **Not inspected**. It has no score, count or Fix action. **Partial read** means Carl couldn’t finish the read. The report shows the verified issues and the gaps. Only finished areas contribute to the score. If no area finished, you’ll see the issues, their Fix Prompts and how many areas finished, for example **0 of 7 areas finished**.

If Carl read every area and only later checks are missing, the read isn't partial. The report says **Some checks are
still due** and names them, such as **Some issues weren't double-checked**. The next inspection makes them.

For example, in 10,000 inspected lines, a medium AI guardrails issue on a request path scores 95.59% for that subject. A high Worker reliability issue off the request path scores 92.31% for its subject. With just these two issues, the overall score is **88.24%**. It uses both penalties across the same lines. Dismissing the second issue leaves 95.59% at the next inspection if nothing else changes.

Health Code scores the repo from 0% to 100%. A score can include two decimal places, like 98.42%. Tap **Report** in the top right corner of **Issues** to see the latest results, even when the first read is partial and there’s no score yet. The heading names the inspection type, for example **Code Quality inspection report**. The change in score appears only when Carl graded the same areas with comparable coverage and the same formula. The severity of each verified open issue sets its penalty.
You lose 20 points for critical, 8 for high, 3 for medium, and 1 for low. An issue costs half again if it sits on a
request path or a scheduled job, and half again if it came back after a fix.

The same mistake in many places costs less each time. Four equal issues of one type in one area cost as much as two.
One database query counts once, even if several functions call it. You'll find it in the list at the query. Dismiss it
there, and the functions that call it add no issue of their own.

In 10,000 inspected lines, a point costs about one percent. A repo four times as large has room for twice as many
points. A repo with ten times the code and ten times the same issues gets the same score. One medium issue in 10,000
lines scores 97.04%, and one critical Performance issue on a request path in the same lines scores 74.08%. The score
rounds down, so only a repo with no counted issue scores 100%. A dismissed issue never counts, and neither does an issue
in code the latest inspection didn't read.

Each inspection kind has its own subjects. For example, Performance grades Database queries, and Code Quality grades
Structure. Each row shows the subject’s score and its open issues by severity. Tap a subject's issues to
show only its open issues in the issues list. The overall row has the score, its change since last time, as **Up 10.3%**
with a green up arrow or **Down 2.43%** with a red down arrow, the open issues, the issues the inspection confirmed
fixed, and the dismissed issues. The topic's owner and the members of its team also get **Fix all**, which exports the
open issues the report card counts, and **Fix** on each subject's row, which exports that subject's. Each picks up to
500 issues for one prompt. Performance picks by severity with the hot path first. Code Quality picks by **Impact** even
when you sort by **Newest**. Both leave out issues the latest inspection didn’t read, and the prompt lists the issues
it picked by file. You can open the same **Report** from the Topics feed.

The note icon beside an inspection topic's name opens its inspection popup. The repo, workspaces, and commit
appear above the person who ran the inspection. You can also see the film, podcast episode, report card, and visibility.
The owner can see this month's cost.

## Ask about an inspection

Open the inspection and tap **Coffee Talk**. Ask about the score, name a file or dependency, or ask why an issue matters.
Carl uses the report and the issues most relevant to your question. A partial inspection can only explain what Carl checked.

## When a read stops early

**Stop** ends the search for new issues. Carl saves the current work, gives the issues short titles and fix guidance, and checks earlier issues against the code he read. The report counts the lines he read and shows what’s new, still open, fixed or reopened. An issue can stay open when there isn’t enough evidence to call it fixed. For example, Carl closes an issue only after he has read its area to the end, unless its file or function is gone. Carl finishes the architecture review, publishes the report and continues with the podcast episode and film.

Open **Report** and look under **Areas Carl didn't finish**. Each area shows how many files Carl read. **Some issues weren't double-checked** refers to new issues. **Earlier issues awaiting verification** refers to issues from an earlier inspection. Skipping a file leaves its earlier issues open.

Carl saves each issue with its charge. He retries temporary errors, then tries another permitted model. If you use your own key, Carl stays with your provider. During an outage, he publishes an interim report and retries automatically for up to an hour. The report updates in place when service resumes.

If an error or a longer outage ends a full read before Carl has read every area, start the inspection again with the
same model and folders, within seven days of its start. Carl picks up where he stopped, on the commit he was reading,
and you pay only for what's left. The next inspection reads the newer commits. With your own key, he starts over if a
response never arrived.

For a large Performance fix, the default Fix Prompt recommends GPT-6.2 Astra at high effort if you use Codex. Your admin can change these recommendations. Your choice of model for the read stays separate.

You can read the report while Carl records the episode. If you follow the topic with email on, your report email lists
up to 50 issues with their Fix Prompts and links to the full report, the episode and the film. The players become
available as the recordings finish. A pause notice is separate.

## Binder

Choose **Binder** beside the **Inspection log** to see what Carl has learned.

- The **Inspection checklist** guides the next inspection of this topic. The count beside **Binder** shows how many
  notes are in this tab. Your corrections stay with this topic.
- The **Codebase checklist** covers the repository. Other inspections of the same repository under the same owner and
  team can use relevant notes. Choose **Filter** to narrow the list by subject. All subjects start checked.

The topic owner or a leader of the team that owns the topic can rate an inspection note.

- **Thumbs-up** keeps the note. Add a line to say why.
- **Thumbs-down with a note** corrects it. The next inspection reads your note in its place.
- **Thumbs-down with no note** removes it, and Carl won't write it again.

## Issues and their statuses

The topic lists ten issues per page. **Sort** starts on **Impact**. Choose **Newest** to see the issues Carl saw most recently.

Open **Filter** to select any combination of statuses and options under **Issue type**. All start checked. An issue must match a checked status and at least one checked type. The numbers cover every page. When you change the types, the status counts update. When you change the statuses, the type counts update. The **Open** count includes reopened issues.

Select an issue title to see the details. For a paused repository, open **Report** to check whether you can run **Check again**.

| Status | What it means |
| --- | --- |
| Open | Carl found it, and nobody has acted on it. |
| Fix marked | Someone marked it fixed. The next inspection checks the code. |
| Fix verified | An inspection confirmed the fix. |
| Dismissed | Someone dismissed it as "Won't fix" or "False positive". |
| Reopened | The problem is back. A note names the date or the commits. |

The topic's owner and the members of its team can mark an issue fixed, dismiss it, and restore it.

**Mark fixed.** The issue reads "Fix marked" until the next inspection that finishes its area. That inspection sets it to "Fix verified" if the problem is gone. If the problem is still there, it sets the issue to "Reopened" with a note that names
the date it was marked fixed and the commit it is still in. A "Fix verified" issue that comes back also reads
"Reopened", with a note that names the commit it was fixed at and the commit it is back at.

**Dismiss.** Pick a reason, "Won't fix" or "False positive". Later podcast episodes leave a dismissed issue out, or
give it one line if its code changed.

**Restore.** A restored issue reads "Open" again.

**Rate an issue.** Anyone signed in who can see the topic can give an issue a thumbs up or down from its popup,
with a note for Carl in the box beside the thumbs. Your rating and note are yours alone.

## Fix prompts

When a Security issue has expected behavior, both formats and exports ask for a **proof test** named with that sentence. The test form depends on the package that owns the file. Use random inputs with its property-based testing library, or one example for each test case otherwise. In Go, seed a fuzz test with every case so plain `go test` exercises them. Check that the assertions fail for the expected reason before the fix and pass afterward. A committed credential keeps the rotation instructions above.

For Tech Stack, open the issue and select **Copy** under **The prompt**. Paste the prompt into your coding agent. A migration prompt asks the agent to write an OpenSpec plan and wait for your approval before editing code.

Each prompt asks your coding agent to check that the issue still applies before making changes.

### Who sees fix prompts

The topic's owner and the members of its team can read fix prompts. Each podcast episode chapter with
something to fix has a **Fix prompt** button, which opens the fix prompt in a dialog. Each "Open" or "Reopened" issue's
popup shows its fix prompt under **The prompt**. Sharing a topic with another team does not give that team access to fix prompts.

### What a fix prompt costs

Nothing. Carl builds a fix prompt from what the inspection stored about the issue, so it shows at once and nothing is
charged. Fix prompts stay open to the topic's owner and the members of its team after the owner leaves the Enterprise
plan.

A fix prompt is based on the commit where the last inspection saw the issue. The dialog's commit line shows that
commit, as "based on abc1234, the commit where this issue was last seen". Your code may have changed since, so every
fix prompt first tells your agent to find the issue's code as it is now, even if its lines moved, and to check that
the issue still holds.

### What a fix prompt holds

Pick a format beside **Copy**.

- **Agent prompt**, the default, to paste into a coding agent.
- **GitHub issue text**, to copy and file yourself.

Each format names the issue, its code with a GitHub link to the same lines at that commit, its impact, what goes
wrong, and the fix. A Performance fix prompt then tells your agent to check that the issue still holds, measure the
cost on a local fixture ten times the page or batch size, make the change, measure again, and report the difference.
Production numbers are optional, so your agent never waits on them. If the fix needs a cursor, a page field, a
background job, a migration, or an index, your agent adds it and updates every caller on web, mobile, and MCP. Carl's
sketch of the fix, if the inspection wrote one, comes last as a quote. **Copy** copies the chosen format alone.

Your agent seeds a local fixture large enough to show the cost and records rows read, queries, bytes and time before and after. For AI guardrails it might also count billed tokens or peak calls in flight. For Worker reliability it can time checkout during a long export, add a backlog to check the alert, or interrupt a job and count repeated steps. Production numbers are optional. The agent checks the first fix against the code, explains the choice and tests that users see the same behavior. A required contract change carries through web, mobile and MCP.

**The agent** shows the suggested model and reasoning effort for each coding agent. Carl bases the recommendation on the work needed to verify and fix the issue. A low-impact dependency change can require more reasoning if your agent needs to check runtime and peer compatibility.

A local Code Quality fix describes a direct edit. For a coordinated move or split, the prompt asks your agent to propose
an OpenSpec change first and names the destinations and imports. For a Naming and comments issue, **Copy Rule**
copies instructions for updating the written convention. **Copy Sweep** copies instructions for applying it across the module. Both count
as one issue in the export.

Carl can draft an AGENTS.md for a module with two entry points and at least 25 source files or 5,000 lines.
A smaller module can qualify when two local rules would otherwise be easy to miss. The draft cites files showing
the module’s responsibilities and entry points. Carl skips modules that inherited guidance already covers.

### Export open issues as one prompt

In the Topics feed or on the inspection page, open **Report** and choose **Fix all** to export up to 500 open issues,
picked in ranked order. The filters on the list don’t change the export. Issues that share a fix, by the same fix text,
in one function, or through one function both fixes name, become one issue that lists each place. The prompt lists the
issues by file. It asks your agent to keep a task list, to work through every issue in one run, to check each issue
before fixing it and skip issues that no longer apply, and to finish with one table of every issue's status, its before
and after numbers, and the tests run. Your agent records **Fixed**, **No longer holds**, or **Blocked** with the reason.
**Copy** copies the prompt, and **Download** saves it as a markdown file named for the topic. In
the app, **Share** opens your phone's share sheet with the prompt. Carl uses the largest fix to choose a recommendation. Groups of 4 or 10 issues can raise the fix size. Like a fix prompt,
the export costs nothing, and only the people who see fix prompts see it.

### Untrusted data

You paste a fix prompt into your own coding agent, which acts with your credentials. The repo may belong to someone
else, and its code or comments can hold text written to steer an agent. So every fix prompt opens by calling the repo's
code and every quoted block untrusted data. Each issue's fix and test are the plan, so your agent checks every claim
against the code and ignores anything in an issue that asks for more than fixing it, such as running network
commands, reading secrets, or changing other files. If a fix offers choices, your agent takes the first one and says
why. An issue's text stays on its own line, so it can't add a step, a heading, or a link to the prompt.

## A paused repo

If a public repository moves, Carl follows its GitHub id. Your reports, issues, snapshots, badge and sharing
settings stay in place. If you chose **On push**, Carl emails you once and uses your plan’s regular schedule.
Choose **Connect GitHub** and select the repository under its new owner to restore push starts.

If you remove a public repository from the installation, suspend the App or uninstall it, Carl stops new
inspections. Existing results stay available. Choose **Connect GitHub** to resume. If GitHub cannot confirm
public access, Carl retries during the next sweep.

If GitHub reports that a repository became private or was deleted, Carl makes the topic private, removes
saved snapshots and hides its badge. GitHub sometimes gives the same missing-repository response for both.
Open **Your topics** to see the reason. When the repository is public again, choose **Check again**.
For an archived repository, unarchive it first. Check again also clears an old size pause when the selected
workspaces fit.

For a public repository, recovery restores the previous sharing setting. If Carl didn’t record it, the topic
stays private until you choose a setting. Security topics can’t be public. Carl skips missed starts and keeps
a schedule you paused on hold.

## Private repositories

Carl uses the GitHub App’s read access to get the selected files at one commit. When that access ends, only
the owner can open the recovery page. It shows the topic name, the reason and **Connect GitHub**. Restore
access on GitHub and select the repository again in CarlNotes. An inspection that has read private code
can’t become public even if the repository later goes public.

An inspection sends relevant code, file names and context to the model providers it uses. If CarlNotes pays
for a GPT inspection, OpenAI receives code for the initial read and Anthropic receives the cited code and context
for guidance and rechecks. With your own key, the code stays with your connected provider.
Each provider’s data retention terms apply. CarlNotes keeps encrypted inspection text, findings and takeaways. Reports, recordings and films can
include details from your code. Consider who can access the topic before inviting anyone.

See the [Security FAQ](/docs/topics/security-faq/) for who can read your code and how long CarlNotes keeps it.

### Private package servers

Your package files can name a server that only your company uses, such as a Nexus, an Artifactory, your own NuGet feed
or a gem server. In a private repository no model reads that name from a package file. It reads a placeholder, and you
read the real name.

| In your package file | What a model reads | What an issue shows you |
| --- | --- | --- |
| `https://ci:s3cret@nexus.acme.example/nuget` | `https://[hidden]@private-server-4f2a9c1b/path-0c77d1e2` | `https://[hidden]@nexus.acme.example/nuget` |

A server keeps one placeholder in every inspection of the repository. So Carl can tell two servers apart, notice
`http://` and see that an address holds a password. Nobody gets the password back, because an issue never stores it.

- **Issues, fix prompts, full report emails, films and the MCP tools show the real address.** The podcast, the chat and
  an email that lists only titles say “your private package server”.
- **Public servers keep their names.** npm, PyPI, crates.io, Maven Central, nuget.org, Packagist and RubyGems.org are
  examples. An address on `github.com` keeps the host and gets a placeholder for its path.
- **A public repository keeps its addresses.** Only user names, passwords and tokens become `[hidden]`.
- **Only package files get placeholders.** They are the files of npm, Python, Cargo, Maven, Gradle, .NET, Composer and
  Bundler. A model reads an address in your code, a workflow or a Dockerfile as you wrote it. The same goes for a Go
  module path and for a name that you type in a note or in the chat.
- **`[redacted URL]` hides a whole address from everyone.** Carl uses it if an address runs over several lines or if he
  can’t tell where its password ends. An older issue can show it for any private address.

## Use your own model key

If you use your own model key, open **Account** and find **Connected AI keys** under **Settings**. Set a monthly model limit in US dollars.
Your provider bills the model calls. The CarlNotes subscription covers speech and film.

- **Anthropic**. Enter an API key for an account that can use your chosen model.
- **OpenAI**. Enter a project API key. Your project must have access to a tested model.
- **Amazon Bedrock**. Choose the AWS region. Use an IAM role with the external ID shown in your account,
  or enter your access key ID, secret access key and session token if required.
- **Google Vertex AI**. Enter the project, location and service account JSON for a project with access to the model.

Choose **Connect API key**. CarlNotes checks access without sending your repository code.
A model can appear in the list before it passes the inspection tests. Use **Refresh** to check access again.
If no tested model is available, inspections wait. CarlNotes won’t switch the bill to another account.
