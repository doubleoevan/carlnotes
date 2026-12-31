## Why

Four new Skills, `ai`, `vite`, `@tanstack/ai` and `@tanstack/react-start`, found 54 changes and no entry. An entry needs
the release that made its change. Each of these Topics has a migration page among its Sources, and the discovery reads
such a page in place of the package's changelog. The pages have 75 sections, and two of them name a release. The four
changelogs have 145 sections, and every one names its release.

## What Changes

- A guide job reads the package's changelog too if no page among the Topic's Sources names its releases. A page names
  its releases if most of its sections do.
- A job sends no request for a section that names no release, because each of its entries would be refused.
- The sweep reopens the four finished guide jobs of these Skills once. Each job gets $10 on top of what it has spent, so
  the four cost $40 at most. No other job reopens.

## Capabilities

### New Capabilities

### Modified Capabilities

- `package-skills` finds a changelog that a migration page hides, and finishes the jobs that ended without it.

## Impact

The collection of a job's sections and the sweep change. The writer, its prompt, its checks and its writer version stay
the same, so no section is paid for twice. A reopened job keeps its receipts and its spend. It gets $10 again, because
its spend went to pages that cannot give an entry. Every other job keeps its first $10.

A job reopens only while it still has its first allowance, so the new allowance rules out a second time. A deploy, a
restart and the next writer version do not change that. A text in the job's gaps marks its changelog as unread, so the
change needs no migration. A reopened job keeps the time of its end until it has read the changelog, because a worker of
the previous release runs only a job without one.
