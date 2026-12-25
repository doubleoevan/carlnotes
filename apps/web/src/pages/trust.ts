// The customer copy from CarlNotes Trust. Navigation follows the copy.
import { TRUST_SUBPROCESSORS } from "./subprocessors"

// explain repository access, retention and who can see inspection data
export const TRUST_BODY = `Carl reads your code and your sources so he can tell you what matters. Here is what he keeps, where it lives, and who can see it.

## The short version

- Carl never runs your code. He reads it as text.
- CarlNotes encrypts your code with its own keys before storing it, on top of our providers' encryption.
- Our AI providers exclude your content from general model training.
- A private repository's inspection is never public. Only the people you invite can open it.
- Deleting an inspection removes its private snapshots and findings from CarlNotes. Provider retention periods are listed below.
- Bring your own model key and every AI call that reads your code runs on your account.

## Connecting GitHub

You pick the repositories. The CarlNotes GitHub App asks for read-only access to code and metadata, plus push events so scheduled inspections know when your default branch moves. Each inspection uses a short-lived token that is never stored. Remove the app or a repository and its inspections pause right away.

Public repositories need no connection. CarlNotes reads them with its own token.

## What we keep

| What | How long |
| --- | --- |
| A snapshot of the files an inspection reads, encrypted | 90 days, or until you delete a private repository's inspection |
| Findings, fixes and notes, encrypted | Until you delete the inspection |
| What Carl learns about your codebase, encrypted | Until you delete the inspection. Never shared with another account or team |
| Podcast episodes and films | Until you delete the inspection |
| Fix prompts | Never stored. Built when you open one |
| Personal sources, encrypted | Until you delete them |
| Backups | Rolled off within 90 days |

## Encryption

Everything travels over TLS. Our database and file storage encrypt everything at rest with AES-256. On top of that, CarlNotes encrypts your code, findings, chats and Personal sources with its own AES-256-GCM keys before they are stored, so a copy of the database or a backup reveals none of it. Our keys live in a secrets manager and can be rotated at any time.

## Who can see it

- Your team. Inspections follow your Topic's visibility. A private repository's inspection is private or invite only, and it never appears in search, public pages, feeds or Specials.
- CarlNotes. Production access is limited to the CarlNotes founder and used only to keep the service running or when you ask us for help. CarlNotes admin tools can't open private inspections.
- AI providers. They process your code to write findings and episodes, under the terms below.

## AI providers

When CarlNotes pays, these providers handle code and chat. With your own key, your verified provider handles both.

| Provider | What it does | Your data |
| --- | --- | --- |
| Anthropic (Claude) | Reads code, writes episodes and reviews cited evidence even when you choose GPT | Not used for training. Kept up to 30 days for safety review |
| OpenAI (GPT) | Reads relevant code, paths and repository context when you pick GPT | Not used for training. Kept up to 30 days for abuse checks |
| Fireworks AI | Questions and relevant findings for chat outside Security | No general model training. Ordinary inference content is discarded after the response. Account-only prompt cache up to 24 hours, with legal and abuse exceptions |
| Google | Turns scripts into audio and handles spoken questions, read-aloud replies and images | Prompts, context and outputs kept for 55 days for abuse monitoring. No general model training. Google may train abuse detection systems |

To use your own retention terms, bring your own Anthropic, OpenAI, AWS Bedrock or Google Vertex key. Every AI call that reads your code, chat included, then runs on your account under your own terms.

## Where your data lives

CarlNotes stores your data in the United States, on Neon, Cloudflare R2 and Northflank.

## Subprocessors

| Provider | Purpose |
| --- | --- |
${TRUST_SUBPROCESSORS.map(([providerName, processingPurpose]) => `| ${providerName} | ${processingPurpose} |`).join("\n")}

## Compliance

CarlNotes runs on providers with SOC 2 Type II reports, including Neon, Cloudflare, Northflank, Anthropic and Fireworks AI. Our own SOC 2 audit is on our roadmap. We sign DPAs and answer security questionnaires: email [security@carlnotes.com](mailto:security@carlnotes.com).

## Report a vulnerability

Email [security@carlnotes.com](mailto:security@carlnotes.com) or use GitHub's private vulnerability reporting on the CarlNotes repository. We acknowledge within three days.

[Security FAQ](/docs/topics/security-faq/)`
