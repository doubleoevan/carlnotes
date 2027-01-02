---
title: Private repositories
description: >-
  How Carl reads a private repository, which model providers get your code, who sees the results, and what happens if
  Carl loses access.
sidebar:
  order: 6
---

Carl reads a private repository through the GitHub App, with read access to the files you select at one commit. The
results stay with you and the people you invite.

## Connect a private repository

1. In the New inspection form, choose **Connect GitHub**. On the web GitHub opens in the same tab.
2. Select the repositories that Carl can read and authorize CarlNotes.
3. Back in CarlNotes, open **Choose a repository** under **Connect GitHub** and choose one.
4. Choose the visibility: **invite**, the default, shares the topic with the people you name. **private** keeps it to
   you.

An inspection that has read private code never becomes public, even if the repository goes public later.

## Where your code goes

An inspection sends the relevant code, file names and context to the model providers it uses.

| Provider | What it gets | How long it keeps it |
| --- | --- | --- |
| Anthropic and OpenAI | Relevant code, paths and context | Up to 30 days |
| Fireworks AI | Your questions and the issues, for chat outside Security | Up to 24 hours in a prompt cache for our account alone, longer only for abuse or legal reasons |
| Google | Prompts, context and outputs for the episode audio | 55 days, for abuse monitoring |

- These services exclude your content from general model training. Google can train abuse detection systems on it.
- If a GPT inspection runs on CarlNotes' account, OpenAI gets the code for the first read. Anthropic gets the cited code
  for the fix guidance and the rechecks.
- With [your own key](/docs/inspections/costs-models-and-schedule/#use-your-own-key) the code stays with your provider.
- CarlNotes keeps the inspection text, the issues and the takeaways encrypted.
- No inspection reads `auth.json`, `.bundle/config`, `config/master.key` or an encrypted `*.yml.enc` file.

The [Security FAQ](/docs/topics/security-faq/) says who can read your code and how long CarlNotes keeps it.

## Who sees the results

Reports, podcast episodes and films include details from your code. Check who has access to the topic before you invite
anyone.

- Only the owner and the members of the topic's team see
  [fix prompts](/docs/inspections/issues-and-fix-prompts/#fix-prompts).
- Anyone with the URL of the [README badge](/docs/inspections/report-card-and-readme-badge/#readme-badge) sees the kind
  and the score.
- A [Security inspection](/docs/inspections/what-carl-checks/#who-sees-a-security-inspection) is never public, for any
  repository.

## Package names

In a private repository Carl looks up a package on a public registry only if a public source shows that it is public.

| Packages | Carl looks one up if |
| --- | --- |
| Go modules | Its GitHub repository is public, or its path starts with `golang.org/x/` |
| Python packages | He has evidence that the package and its installed version are public |
| Rust crates, Java and Kotlin, PHP and .NET packages | He saw that exact version on the registry while he read a public repository |
| Ruby gems | Its name is on his list of 3,445 public gems, or he saw that exact version in a public repository |
| Swift packages | An independent list of public packages confirms its address |

The name of a gem that only your company has never leaves CarlNotes. Few packages pass the test of the exact version, so
expect most packages of a private Rust, Java, Kotlin, PHP or .NET repository under **Show incomplete checks**.

## Private package servers

Your package files can name a server that only your company uses, such as a Nexus, an Artifactory, your own NuGet feed
or a gem server. In a private repository no model reads that name from a package file. It reads a placeholder, and you
read the real name.

| Where | The address |
| --- | --- |
| Your package file | `https://ci:s3cret@nexus.acme.example/nuget` |
| What a model reads | `https://[hidden]@private-server-4f2a9c1b/path-0c77d1e2` |
| What an issue shows you | `https://[hidden]@nexus.acme.example/nuget` |

A server keeps one placeholder in every inspection of the repository, so Carl can tell two servers apart. An issue never
stores the password.

- **Issues, fix prompts, full report emails, films and the MCP tools show the real address.** The podcast, the chat and
  an email that lists only titles say "your private package server".
- **Public servers keep their names.** npm, PyPI, crates.io, Maven Central, nuget.org, Packagist and RubyGems.org are
  examples.
- **A public repository keeps its addresses.** Only user names, passwords and tokens become `[hidden]`.
- **Only package files get placeholders.** A model reads an address in your code, a workflow or a Dockerfile as you
  wrote it.

`[redacted URL]` hides a whole address from everyone. Carl uses it if he can't tell where the password of an address
ends.

## If Carl loses access

Open **Your topics** to see why an inspection is paused. Only the owner can open the recovery page of a private
repository.

| What happened | What Carl does | What you do |
| --- | --- | --- |
| A public repository moved | Follows it. Your reports, issues, badge and sharing stay in place. **On push** falls back to your plan's schedule, and Carl emails you once | Choose **Connect GitHub** and select the repository under its new owner |
| You removed the repository from the GitHub App, or suspended or uninstalled the App | Stops new inspections. Existing results stay available | Choose **Connect GitHub** |
| A public repository became private or was deleted | Makes the topic private, removes saved snapshots and hides its badge | Once it is public again, choose **Check again** |
| The repository was archived | Pauses the inspection | Unarchive it, then choose **Check again** |
| The selection grew over the size limit | Pauses the inspection | Pick workspaces that fit, then choose **Check again** |

For a public repository **Check again** restores the earlier sharing setting. Carl skips the starts that he missed.
