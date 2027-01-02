---
title: Skills
description: What a CarlNotes Skill is, how each entry is tested, and how to install one for your coding agent.
sidebar:
  order: 9
---

A Skill is a tested list of what changed in one package, written for your coding agent to read. Install the Skill of a
package you use, and your agent writes code for the version you have installed.

## Why your agent needs one

A coding agent learned a package from the code that was public when its model was trained. It has never seen a version
that came out later, so it writes the code of an older one. Where the new version changed, that code breaks.

[Hono](https://github.com/honojs/hono), a web framework, is an example. In version 4 `c.json(undefined)` returns a
response with the status 200. In version 5 the same line throws an error. The
[Hono Skill](https://github.com/carlnotes/skills/tree/main/skills/hono) has an entry for this change:

- **Applies to** `>=5.0.0 <6.0.0`, which is every stable release of version 5.
- **Look for** `c.json` called with `undefined`.
- **Why** `c.json` throws a `TypeError` when passed `undefined`.
- **Fix** Pass `null` to `c.json`.
- **Source** Hono's own migration guide.

## How each entry is tested

1. Carl reads what the package's maker says about a release: the upgrade guide, the changelog or the release notes. He
   proposes entries for the changes he finds there.
2. Every entry comes with a check. Most checks are two small programs. The first uses the old code, and its result has
   to change at the version that the entry names. The second uses the fix, and it has to work.
3. A verifier on GitHub runs each program on the exact releases, in a new container without a network connection.
4. An entry that fails its check is not published.

An installed Skill says how many of the listed changes it covers, such as 68 of 89, and links the official guide. The
list also counts changes that have no entry:

- A change that no check can test, such as one that shows only against a running database.
- A fix after which a call gives you another result.

A change that a check disproved leaves the list.

Every Skill is public in [carlnotes/skills](https://github.com/carlnotes/skills/tree/main/skills), with its entries and
their checks. If an entry is wrong, [open an issue](https://github.com/carlnotes/skills/issues/new) with the package,
the version and a link to an official source.

## Install and update a Skill

1. Choose **Skills** in Filters and open the Skill of your package.
2. Choose **Copy install command**. On a phone the button reads **Copy**.
3. Run the command in your project. This one installs the Hono Skill:

```bash
bunx --bun skills add carlnotes/skills --skill hono
```

The [skills CLI](https://github.com/vercel-labs/skills#readme) asks which coding agent you use and puts the Skill where
that agent looks for it. For Claude Code that is `.claude/skills/hono`.

The Skill tells your agent to open it when it writes, reviews or upgrades code that imports the package. The agent then
finds your installed version in the lockfile and uses only the entries for that version. For an upgrade it uses the
entries for the version you are moving to.

Carl adds entries as new releases come out. To get them, run this in the same project:

```bash
bunx --bun skills update hono
```

## How Inspections use Skills

An [Inspection](/docs/topics/health-code-inspections/) uses the Skills too, and you don't have to install them for it.
Carl reads which version of each package your repository uses and takes the published entries for that version. He then
checks the files that use the package against those entries. An entry can show him an issue that he missed, or a better
fix. A Tech Stack inspection also lists the lines to change before an upgrade.

The report card names the Skills that Carl used, with each package and its installed version. If your repository doesn't
show the exact version of a package, Carl uses no entry for it.

## Where the next Skills come from

[Open Source Releases](/search?q=Open+Source+Releases&kinds=releases) lists new major versions of widely used packages
every week. A CarlNotes admin turns a package on that list into a Skill with one tap.

The list of Swift packages comes from the [Swift Package Index](https://swiftpackageindex.com) under the Apache 2.0
license.
