# customer-trust Specification

## Purpose
Help customers understand who can read a repository, where its data goes and how long CarlNotes keeps it before they connect GitHub.

## Requirements

### Requirement: Trust is public and indexable

The site SHALL serve `/trust` without sign-in. It SHALL display the “Trust page (customer copy)” callout from
[CarlNotes Trust](https://app.notion.com/p/43662400378d81528c23d7a61368ea19) verbatim, including its tables and links.
Trust and Privacy SHALL have separate page components and share typography, table treatment, symmetric padding and consistent section spacing.

#### Scenario: A crawler requests Trust

- **WHEN** a crawler requests `/trust` without cookies or JavaScript
- **THEN** the response is HTTP 200 with “Trust at CarlNotes” as the main heading and the complete copy in the HTML
- **AND** it has a distinct title, description, preview and canonical URL of `https://carlnotes.com/trust`
- **AND** neither the headers nor the page exclude indexing, and robots rules allow the path

#### Scenario: A customer compares the page with the approved copy

- **WHEN** a customer opens Trust signed in or signed out
- **THEN** the words, punctuation, section order, lists, table cells and email destinations match the customer callout
- **AND** a separate Security FAQ link opens the public FAQ
- **AND** the page includes no internal Notion notes or work instructions

#### Scenario: Narrow and wide layouts

- **WHEN** the page renders at 375 pixels or desktop width in light or dark mode
- **THEN** opposing page insets match on each axis and equivalent sections have equal gaps
- **AND** all columns remain readable by scrolling inside a table when needed, without horizontal page overflow

### Requirement: Customers can reach Trust from both apps

Both apps SHALL link Trust beside Privacy in the footer and on each Health Code Inspections plan card.
Mobile SHALL also offer Trust wherever it links Privacy. Trust SHALL remain informational and independent of consent and purchase.

#### Scenario: A customer compares plans

- **WHEN** a visitor or signed-in customer compares monthly or yearly plans on web or mobile
- **THEN** Enterprise, Enterprise Growth and Enterprise Scale each link to Trust even without a purchase action
- **AND** the link leaves prices, benefits, support links and available actions intact
- **AND** the other plan cards remain unchanged

#### Scenario: A customer follows a legal link

- **WHEN** a visitor or signed-in customer selects Trust next to Privacy in either footer
- **THEN** the link opens the hosted Trust page

#### Scenario: A mobile customer reviews terms

- **WHEN** mobile shows Privacy during sign-in, sign-up, renewal, Terms acceptance or elsewhere
- **THEN** a separately labeled Trust link opens the hosted page in the in-app browser
- **AND** closing it restores the underlying screen without accepting terms, changing the form or initiating a purchase

### Requirement: Trust and Privacy identify the same subprocessors

Trust SHALL show the complete ordered Subprocessors table from the customer callout.
Privacy's provider table SHALL name every listed provider and retain its additional service-specific disclosures.

#### Scenario: A reader compares providers

- **WHEN** the reader compares the two tables
- **THEN** Trust has all 16 approved provider and purpose rows in order, including the combined Exa and Firecrawl row
- **AND** Privacy identifies each named provider, including both members of that row
- **AND** Privacy retains the disclosures for sign-in, installation checks, video playback, mobile stores and push delivery

### Requirement: Privacy describes GitHub access

Privacy SHALL explain how Health Code Inspections read selected private repositories and public repositories.
No passage SHALL restrict inspections to public repositories.

#### Scenario: A customer connects GitHub

- **WHEN** a customer reads about the CarlNotes GitHub App
- **THEN** Privacy describes repository selection, read-only contents and metadata, and push events for default branch changes
- **AND** it says the short-lived installation tokens are never stored
- **AND** it explains that CarlNotes uses its own token for public repositories without requiring a connection

### Requirement: Privacy identifies inspection providers and customer credentials

Privacy SHALL identify the recipients and purposes of code, chat, episode audio, inspection email and public lookups.
It SHALL distinguish CarlNotes' model access from customer credentials and the terms that apply to each. Privacy, Trust’s AI providers and subprocessors, the security FAQ and the inspection guide SHALL agree on released code recipients, purposes, retention and training terms.

#### Scenario: CarlNotes supplies the model access

- **WHEN** a customer reads the provider disclosures
- **THEN** they identify Anthropic for every inspection kind, with up to 30 days of retention and no model training
- **AND** they identify OpenAI when a GPT model is selected, preserving its image moderation disclosure
- **AND** they identify Claude Opus through Anthropic for platform-paid Security chat and Fireworks AI for other
  platform-paid inspection chat
- **AND** they identify Google for inspection episode audio
- **AND** they explain that Anthropic receives cited evidence for platform guidance and rechecks even when another provider finds issues

#### Scenario: A customer supplies credentials

- **WHEN** a customer reads how their Anthropic, OpenAI, AWS Bedrock or Google Vertex credentials apply
- **THEN** Privacy says every model call on their code, including chat, uses their account under their terms
- **AND** episode audio remains distinct from calls that read code

#### Scenario: Email and public lookups

- **WHEN** a customer checks what leaves CarlNotes
- **THEN** Privacy names Resend for inspection emails and lists the finding titles, Topic link and podcast episode
  cover, title and link for private repositories
- **AND** it names Exa for public README links and package names in public chat searches, and the npm registry and the
  Go module proxy for version checks of public package and module names

#### Scenario: The owner selects a platform reader

- **WHEN** the owner chooses Claude or GPT
- **THEN** identify Anthropic or OpenAI as the reader and explain that Claude can still review evidence when GPT reads
- **AND** add no consent step, notice or dialog

#### Scenario: A reader compares retention

- **WHEN** a reader compares Privacy and Trust
- **THEN** disclose Google’s 55 days for paid API abuse monitoring and Fireworks’ account-only prompt cache of up to 24 hours
- **AND** explain applicable legal and abuse exceptions and distinguish general model training from abuse detection

#### Scenario: A release includes only some candidates

- **WHEN** a proposed provider lacks a passing result
- **THEN** exclude its proposed use from the provider and subprocessor lists
- **AND** retain existing Google and Fireworks purposes and refresh visible revision dates on changed pages

#### Scenario: The owner deletes a Topic

- **WHEN** the owner reads the deletion answer in the FAQ
- **THEN** separate CarlNotes deletion and backup periods from each provider’s retention and remove any blanket 30-day claim that conflicts with a longer period

### Requirement: Privacy explains inspection retention and staff access

Privacy SHALL state the snapshot and finding lifetimes under Retention. Security SHALL use the staff access wording
from Trust's “Who can see it” section.

#### Scenario: A customer considers deleting an inspection

- **WHEN** the customer reads Retention
- **THEN** it says encrypted snapshots expire within 90 days of writing
- **AND** deleting an inspection removes its private repository snapshots while shared public snapshots keep their expiry
- **AND** findings last until the inspection is deleted

#### Scenario: A customer checks production access

- **WHEN** the customer reads Security
- **THEN** it says “Production access is limited to the CarlNotes founder and used only to keep the service running or when you ask us for help.”
- **AND** it says “CarlNotes admin tools can't open private inspections.”
