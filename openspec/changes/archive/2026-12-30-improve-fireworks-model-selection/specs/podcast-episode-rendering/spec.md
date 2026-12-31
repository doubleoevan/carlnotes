# Spec Delta

## MODIFIED Requirements

### Requirement: The script is written from each Finding's summary, relevance, and stored content

The verified Scan episode script writer, through LiteLLM on the billed user's virtual key, SHALL write a Podcast Episode of a
Scan from the picked Findings and the Topic's name and prompt. It SHALL never be given context derived from the Topic's
attachments. An attachment stays its owner's alone, and a Podcast Episode reaches every subscriber and, on a public
Topic, the open web through its feed and its transcript. For each Finding it SHALL be given the title, the summary, the
relevance explanation, and the Finding's stored Resource content. Each chapter SHALL be built on the summary and the
relevance explanation, and the stored content SHALL supply the specifics, such as names, numbers, and quotes. The
content SHALL be read from storage the way the chat's retrieval reads it, and nothing SHALL be fetched from the web at
render time. Each Finding's content SHALL be limited to about 1,500 words. The writer SHALL paraphrase what a source
says. It MAY quote a source directly at most three times per Finding, each in one short sentence, and SHALL name the
source if it does. Its prompts SHALL live as markdown under `packages/models/prompts/`, and every untrusted value, the
stored content included, SHALL reach the model inside the per-call nonce delimiters. The writer SHALL work from one
outline. A first call groups the Findings into a few themed segments, orders them, and gives each chapter a length, and
then one call per segment writes that segment's turns against the outline. An inspection podcast episode narrates no
Finding. Its script, its prompts, and its hosts' roles SHALL follow the inspection-podcast-episodes capability, and it
SHALL keep the sign-off, the two fixed lines, and the goodbye that this requirement gives every Podcast Episode.

For a Podcast Episode of a Scan, both hosts SHALL be described in one prompt fragment, `podcast-episode-hosts.md`, that
both of its prompt templates splice. The fragment SHALL tell them that they host Coffee Break, the carlnotes.com
podcast, and that they may name the show or the site now and then, never as a pitch. It SHALL give them Carl's backstory
from the homepage hero, which may color a line or a joke now and then while each episode stays on the topic. The hosts
SHALL call the person each episode is for the topic follower, never the reader:

- **Carl**, the host: confident, specific, a little too informed, never smug or salesy, delighted you asked. Short
  declaratives, rhythm over adjectives. He reports findings like a friend who can't help himself, not a dashboard. He
  never guilt-trips, never says "you missed", and never asks you to come back.
- **Vienna**, Carl's co-host: very curious, warm, quick, and easy to delight. She asks what the listener would and
  always wants the next detail. She wants things clear, and asks Carl to say a vague point plainly. She is opinionated
  but not negative, and she can disagree with Carl and say why. She is not a skeptic: she takes a finding in good faith
  and never waves one off. Short questions, real follow-ups, and she won't let a chapter end until it lands on why it
  matters.

Every chapter of a Podcast Episode of a Scan SHALL therefore end on its Finding's relevance explanation. Now and then
one host SHALL call the other by name, once or twice in a segment at most. The writer's sign-off SHALL close on what the
episode added up to. Every Podcast Episode SHALL then have Carl say he has more reading to do and Vienna say he always
does, two lines added after the sign-off with each given to its host, and SHALL end on a short goodbye that the writer
adds after them in the hosts' own words, unscripted and different every episode. The writer SHALL never write the two
fixed lines itself. The hosts' names SHALL appear in copy only: the prompts, the UI, the feeds, and the
transcript. They SHALL never appear in the schema or in identifiers.

#### Scenario: The writer gets the stored content

- **WHEN** the script prompts are built for a Podcast Episode of a Scan
- **THEN** their inputs include each Finding's title, summary, relevance explanation, and stored content, and the
  Topic's name and prompt

#### Scenario: Attachment context never reaches the writer

- **GIVEN** a Topic whose owner uploaded an attachment that Scans read as context
- **WHEN** the script prompts are built for one of its Podcast Episodes
- **THEN** no text from the attachment or from its summarized context is in either prompt

#### Scenario: Nothing is fetched at render time

- **WHEN** a Podcast Episode's script is written
- **THEN** each Finding's content comes from storage, and no request is made to the Finding's source

#### Scenario: Long content is limited

- **WHEN** a Finding's stored content runs to 6,000 words
- **THEN** about its first 1,500 words reach the prompt

#### Scenario: A Finding with no stored content still gets a chapter

- **WHEN** a Finding's Resource has no stored content
- **THEN** its chapter is written from its summary, which is the Resource's snippet, and its relevance explanation

#### Scenario: A source is paraphrased, with three short quotes at most

- **WHEN** a chapter is written for a Finding whose stored content has several quotable passages
- **THEN** the chapter says what the source says in the hosts' own words, quotes at most three sentences of it, and
  names the source of each

#### Scenario: Untrusted values are fenced

- **WHEN** a script prompt is built
- **THEN** every Finding's text, its stored content included, and the Topic's name and prompt sit inside that call's
  nonce delimiters, and the task is restated after them

#### Scenario: One outline, then one call per segment

- **WHEN** a Podcast Episode with three segments is written
- **THEN** one outline call is made, then three segment calls, each given the outline

#### Scenario: A chapter ends on why the Finding matters

- **WHEN** a chapter is written for a Finding
- **THEN** its last turns state the Finding's relevance to the topic follower

#### Scenario: Both hosts are described in the prompts

- **WHEN** the script prompt templates of a Podcast Episode of a Scan are read
- **THEN** each splices the prompt fragment that describes Carl and Vienna in full, and neither refers to a page outside
  the repo

#### Scenario: The Podcast Episode ends on the hosts' goodbye

- **WHEN** a Podcast Episode's script is built from its segments
- **THEN** it ends on the last segment's sign-off, then Carl's and Vienna's two fixed lines, each said by its own host,
  then the last segment's own goodbye

#### Scenario: A scoring deployment changes

- **WHEN** a different deployment wins Resource scoring
- **THEN** the script writer changes only if it independently qualifies on complete scripts, including repaired chapters, coverage, natural dialogue and support for factual claims
- **AND** the same ranked inputs keep their existing selection order and neither speech nor video generation changes
