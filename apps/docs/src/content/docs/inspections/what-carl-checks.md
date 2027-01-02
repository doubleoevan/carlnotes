---
title: What each inspection checks
description: >-
  The subjects that a Performance, Code Quality, Security and Tech Stack inspection grades, and how each one uses
  Skills.
sidebar:
  order: 1
---

Each kind of inspection grades its own subjects. Look up a subject here to see what Carl read for it and what he leaves
out. [Report card](/docs/inspections/report-card-and-readme-badge/) explains the score.

## Performance

Carl follows a request or a job through your code and the configuration in the workspaces you pick. He skips tests,
fixtures, examples and evals.

| Subject | Where Carl looks |
| --- | --- |
| Database queries | Database and ORM calls, and the code that calls them |
| Hot-path I/O | The whole selection |
| Memory and allocation | The whole selection |
| Frontend rendering and bundle | The frontend and its build configuration |
| Concurrency and jobs | Workers, jobs and operations that start many tasks at once |
| AI guardrails | Model calls, with their callers, client options and limits |
| Worker reliability | Workers, queues, schedules, and deployment and release settings |

A subject with nothing to check gets no grade. Carl ranks the open issues by how often the slow code runs, how its cost
grows with your data and how sure its effect is. One database query counts once, even if several functions call it.

### AI guardrails

Suppose your import sends every row to a model at once. Carl follows the call to the client and the model gateway. If a
shared limiter already bounds those requests, he reports nothing.

For each model call he checks spending and token limits, timeouts, agent turn limits and the calls in flight. He also
checks whether interrupted work repeats steps that you paid for.

### Worker reliability

A long export can make checkout wait even if the two jobs use different queues. Carl checks whether they compete for
the same workers, and what happens to work in progress during a release.

Carl reads Dockerfiles, Procfiles, CI and release workflows, and Northflank, Kubernetes, Fly, Render and Terraform
definitions. He can't see a live dashboard, so include the workspace that owns your release settings.

## Code Quality

Carl reads the whole selection, including tests, fixtures, examples and evals.

| Subject | What Carl checks |
| --- | --- |
| Duplication | Repeated logic, contracts, labels, UI patterns and test setup that need the same change |
| Cleanup | Unused dependencies, obsolete branches and layers that pass work straight through |
| Structure | Import cycles, misplaced code and separate responsibilities that get in each other's way |
| Naming and comments | Misleading vocabulary, contradictory comments and unexplained workarounds, grouped by module |
| Consistency | Different ways of handling the same operation or checking its types |
| Conventions | Departures from written rules and documentation that no longer matches the code |
| Agent readiness | Missing, outdated or conflicting instructions, commands and entry points |

**Your rules win.** Carl reads AGENTS.md, CLAUDE.md, contribution guides, skills, Cursor rules and domain vocabulary. A
local rule takes precedence over general practice, and a local exception counts.

- Two identical calculations for unrelated policies belong apart. Carl checks the rule that each copy implements.
- Length and nesting prompt a closer look. A Structure issue also needs a change that the structure makes harder.
- An accurate comment that restates the code is fine.
- Issues go up to high. Naming and comments stops at medium and Agent readiness at low.

For a move or a split across files, the fix prompt asks your agent to propose an OpenSpec change first. A Naming and
comments issue has **Copy Rule** for the written convention and **Copy Sweep** for the module.

## Security

A Security inspection is a defensive review of your own code. Each issue cites the untrusted input, the call it reaches
and the missing check. If Carl can't tell whether somebody can reach the code, he reports nothing.

| Subject | What Carl checks |
| --- | --- |
| Injection | Query, command and code injection, and cross-site scripting |
| Access control | Missing authorization, direct object references, privilege escalation, broken authentication and cross-site request forgery |
| Secrets in code | Committed credentials and secrets that reach logs or responses |
| Input handling | Path traversal, server-side request forgery, unsafe deserialization, open redirects, unrestricted file uploads, prototype pollution and regular expression denial of service |
| Cryptography | Weak password hashing, insecure randomness, broken cryptography and disabled certificate verification |
| Configuration | Permissive CORS, insecure cookies, debug output and insecure defaults |

Carl never runs your code, scans a live system or writes an attack. He leaves out vulnerable package versions,
infrastructure outside your selection, load-based denial of service and style.

Carl gives each issue the lowest severity that its evidence supports.

| Severity | What it means |
| --- | --- |
| Critical | Someone who hasn't signed in can run code, read or change another account's data or skip sign-in. A committed live credential with write or admin access also counts. |
| High | A signed-in user reaches another account's data or a higher role. Or someone who hasn't signed in can store a script, reach internal addresses or read server files. A committed credential with read access also counts. |
| Medium | The attack needs something the attacker can't do alone, such as a victim's click, an unusual setting or an admin role. |
| Low | A gap in a second line of defense with no path to it, such as debug output in a development config. |

- Configuration and Cryptography issues go up to high. Regular expression denial of service stops at medium and a test
  credential at low.
- A placeholder such as `changeme` is no issue.
- An issue that someone can reach without signing in costs half again in the report card.

### Who sees a Security inspection

A Security topic is never public. You choose **invite**, the default, or **private**, and nobody can make the topic
public later. Its issues, podcast episodes and films never appear on public pages or in podcast feeds.

A secret shows at most its last four characters, as `••••4f2a`. Carl never stores the full value.

### A failing test first

A Security fix prompt asks your coding agent to prove the weakness before fixing it. For a committed key it reads like
this:

```text wrap
Hardcoded secret in src/billing/client.ts at line 12: a payment API key, ••••4f2a.

1. Check that the weakness still holds.
2. Write a test that shows the weakness, and confirm it fails.
3. Make the smallest fix. Rotate the credential and load it from configuration.
4. Run the new test and the affected tests, and confirm they pass.
5. Report the test, the change, the results and anything you could not check.
```

**Expected behavior** names what must hold for every input, such as "only editors can save a document". **Proof test
covers every case** means Carl found an assertion for every test case. He reads your test and never runs it.

**GitHub issue text** asks you to track the issue in a private security advisory, not a public issue.

## Tech Stack

Carl checks your packages for new releases at every inspection, even if your repository hasn't changed. Each package
change is one issue.

![Five issues of a Tech Stack inspection, among them Replace date-kit with calendar-kit, and page-kit 1.0.0 is
deprecated](../../../assets/screenshots/health-code-tech-stack.png)

| Version | What it is |
| --- | --- |
| Installed | The version in your workspace |
| Recommended | The version that supplies the feature and works with your project |
| Latest at inspection | The newest stable version that Carl verified when he read the repository |

Recommended is lower than the latest if the latest needs a newer runtime than your project has.

**What Carl recommends:**

- A feature of a newer release, at the line of your code that can use it.
- A change to review before you upgrade.
- A replacement, if an author retired a package, maintenance stopped or your runtime does the same work.

A version gap alone earns no recommendation. Open deprecations and replacements lower **Stack health**, and optional
features leave the score alone.

**What Carl never does.** He never installs packages, edits your repository or creates, updates or merges pull requests.
You copy the prompt, and you verify the change in your own CI.

For a replacement, a major upgrade or a change across ten or more calls, the prompt asks your agent to write an OpenSpec
plan and wait for your approval. If one check fails, Carl continues with the other packages. **Show incomplete checks**
in **Report** lists what he didn't verify and why.

### Record your own comparison of two packages

If your team compared two npm packages, record the result in the `package.json` of the workspace that declares the
package. Carl then checks the replacement that you measured.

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

- Cover every API of the package that your code calls.
- Use the same workload and environment for both measurements.
- Give `latency` or `cpuTime` in `ms`, and `memory` or `bundleSize` in `bytes`.
- Carl requires a decrease of at least 10%. He takes your measurements as you supply them.
- He also requires an open or reopened Performance issue at the same commit, file and line.

## Skills

A [Skill](/docs/topics/skills/) is a tested list of what changed in one package. Carl checks the direct dependencies of
each workspace against the published Skills, and you install nothing for it. He uses only the entries for the exact
version you have installed.

An entry can show him an issue that he missed, or a better fix. **Report** names the Skills that Carl used, with each
package and its installed version.
