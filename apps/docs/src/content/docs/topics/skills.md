---
title: Skills
description: Find a package's verified changes and install its agent skill.
sidebar:
  order: 9
---

A Skill Topic follows one public package in one registry. Its news, Journal, podcast and film stay on the Topic. Choose **Skills** in Filters to find one.

When creating or editing a Skill, admins choose **Language** beside **Package**. JavaScript, TypeScript, Vue and Svelte use npm by default. Enter a Go module's full path including its major suffix, or a Maven group and artifact separated by a colon. Search by registry and package together, such as `npm:hono`. Only languages that passed the release checks appear in the form.

Choose **Edit skill** on the Topic or one of its episodes to open the form directly. New Skills start with the highest available Findings limit. You can change it in the Topic form.

The line below the installed skill's title shows how many listed changes have a verified entry. Follow the guide link to check for gaps. A proved difference that fixes a bug does not by itself require changes to your code.

## Read an entry

The **Skill** section appears on the Topic once the first verified entry is published. Match the version in your project against the range on each entry. For example, `>=5.0.0 <6.0.0` covers the stable releases of version 5. **Checked through** gives the newest release the check has tested. Read what to look for, why the code behaves that way, the fix and the original source.

CarlNotes proposes changes from the package publisher's sources. The [public repository](https://github.com/carlnotes/skills) runs each check against real releases. Entries appear here after the check passes and the repository publishes them.

## Install a skill

Choose **Copy install command** on the Topic. Run the command from your project and choose your agent when the [skills CLI](https://github.com/vercel-labs/skills#readme) asks. For example, once the Hono skill is published, its command is `bunx --bun skills add carlnotes/skills --skill hono`.

If an entry needs a correction, [open an issue](https://github.com/carlnotes/skills/issues/new) with the package, version and source link.
