---
title: Skills
description: Find a package's verified changes and install its agent skill.
sidebar:
  order: 9
---

A Skill Topic follows one public package in one registry. Its news, podcast and film stay on the Topic. Choose **Skills** in Filters to find one.

When creating or editing a Skill, admins choose **Language** beside **Package**. JavaScript, TypeScript, Vue and Svelte use npm by default. Enter a Go module's full path including its major suffix, or a Maven group and artifact separated by a colon. Search by registry and package together, such as `npm:hono`. Only languages that passed the release checks appear in the form.

For Swift, enter `owner/repository` or the public GitHub address in **Package**. A fork has its own Skill. A stable release tag such as `v2.0.0` identifies a version. A branch or commit alone does not. Install Hummingbird as `swift-hummingbird` and Vapor as `swift-vapor-vapor`. Copy the name from the Skill for a long repository name.

The verifier downloads exact Git revisions before it starts Swift. It compiles the examples offline on Linux. A package that needs Xcode, an Apple framework, a simulator or a dependency that the verifier cannot pin gets a coverage note. Only entries with a verified result can appear in the installed Skill.

Choose **Edit skill** on the Topic or one of its episodes to open the form directly. New Skills start with the highest available Findings limit. You can change it in the Topic form.

The line below the installed skill's title shows how many listed changes have a verified entry. Follow the guide link to check for gaps. A proved difference that fixes a bug does not by itself require changes to your code.

## Find your way around

Browse **Skill discoveries** for the items Carl found. Open **Specs** to read what Carl follows and **Configuration** to see the schedule and sources. **Checkpoints** shows the number of updates and notes. Choose **Notebook** to read the **Release notes 💻**. Write your own observations under **Skill notes**.

If you can run a Scan, choose **Update** at the top right to check the Skill now. The button shows a chip icon. While Carl works, the page says **Carl is updating…**. You can stop the update beside that message.

## Read an entry

The **Skill** section appears below **Skill discoveries** once the first verified entry is published. Select **Skill** beside the AI chip icon to hide or reopen the guide. You can still copy the install command when the guide is closed. If the text fades at the bottom, choose **read more** to scroll through the full guide. Choose **read less** to return to the preview. **View on GitHub** beside the package name opens the published folder.

Match the version in your project against the range on each entry. For example, `>=5.0.0 <6.0.0` covers the stable releases of version 5. **Checked through** gives the newest release the check has tested. Read what to look for, why the code behaves that way and how to fix it. Choose **source** beside the checked version to open the original reference.

CarlNotes proposes changes from the package publisher's sources. The [public repository](https://github.com/carlnotes/skills) runs each check against real releases. Entries appear here after the check passes and the repository publishes them.

## See where a Skill applies

An [Inspection](/docs/topics/health-code-inspections/) checks each workspace's installed versions against published entries. You don't need to install the Skill first. Carl checks the files that use the package. Tech Stack also shows the places to change before an upgrade.

For Swift, Carl looks for a release in `Package.resolved` for the same GitHub owner and repository. A version range in `Package.swift` alone won’t select a Skill. Neither will a branch or a commit without a release.

Open the report card on the web or in the app, or ask your agent to read the report card. It lists the Skills Carl used, the packages and the installed versions. Follow a link to the public Skill Topic. A Security report stays inside its Topic.

## Install a skill

Choose **Copy install command** beside **Skill** on the Topic. On a narrow screen, choose **Copy**. When the copy succeeds, the button reads **Copied install command** or **Copied** for 1.5 seconds.

Run the command from your project and choose your agent when the [skills CLI](https://github.com/vercel-labs/skills#readme) asks. For example, the [Hono Skill](https://github.com/carlnotes/skills/tree/main/skills/hono) uses `bunx --bun skills add carlnotes/skills --skill hono`.

If an entry needs a correction, [open an issue](https://github.com/carlnotes/skills/issues/new) with the package, version and source link.
