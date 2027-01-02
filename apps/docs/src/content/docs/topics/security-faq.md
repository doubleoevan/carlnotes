---
title: Security FAQ
description: What Carl reads, who can see your code and how long CarlNotes keeps it.
sidebar:
  order: 11
---

## Does Carl run my code?

No. Inspections read your files as text. Nothing from your repository is installed, built or executed, and install scripts never run.

## Do AI providers train on my code?

Our providers exclude your code from general model training. When CarlNotes pays, Anthropic reviews cited code
even if you choose OpenAI’s GPT to read the repository, and Fireworks AI handles chat outside Security.
With your own key, your verified provider handles both code and chat. Google turns scripts into audio and may
use abuse monitoring data to train enforcement systems.

## How long do AI providers keep it?

Anthropic and OpenAI keep it up to 30 days for safety and abuse checks. Fireworks AI discards ordinary
inference content after responding. Its account-only prompt cache can last up to 24 hours, with exceptions for
abuse or legal obligations. Google keeps paid API prompts, context and outputs for 55 days for abuse monitoring.

## Can I use my own model key?

Yes. Your account owner adds an Anthropic, OpenAI, AWS Bedrock or Google Vertex key. Every AI call that reads your code, Carl's chat included, then runs and bills on your account.

## Does a model see the names of my private package servers?

Not from your package files. In a private repository a model reads a placeholder there, such as
`private-server-4f2a9c1b`, and you read the real name. [Private package
servers](/docs/inspections/private-repositories/#private-package-servers) lists what the placeholders cover.

## What does the GitHub App ask for?

Read-only access to code and metadata for the repositories you pick, plus push events. It can't write to your repository.

## Is my code encrypted?

Yes, twice. Our database and file storage encrypt everything at rest, and CarlNotes encrypts your code, findings and chats with its own keys before storing them. Everything travels over TLS.

## Who at CarlNotes can see my code?

Only the founder has production access, used only to keep the service running or when you ask for help. CarlNotes admin tools can't open private inspections.

## Can a private repository's inspection become public?

No. It stays private or invite only, and it never appears in search, public pages, feeds or Specials. If a public repository goes private, its inspection becomes private too.

## What happens when I remove the GitHub App?

Inspections of that repository pause right away and nothing new is read. Reconnect to resume.

## What happens when I delete an inspection or close my account?

Its snapshots, findings, codebase facts, episodes and films are deleted. Provider copies follow the periods above. CarlNotes backups expire within 90 days.

## Where is my data stored?

In the United States, on Neon, Cloudflare R2 and Northflank.

## Do you have SOC 2?

Our infrastructure and AI providers do. Ours is on the roadmap. Meanwhile we share our security questionnaire answers and sign DPAs.

## Will you sign a DPA?

Yes. Email [security@carlnotes.com](mailto:security@carlnotes.com).

## Are Personal sources private too?

Yes. What you send Carl is encrypted and visible only to you, even on shared Topics, until you delete it.

## How do I report a vulnerability?

Email [security@carlnotes.com](mailto:security@carlnotes.com) or use GitHub's private vulnerability reporting on the CarlNotes repository.
