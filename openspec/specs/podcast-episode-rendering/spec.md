# podcast-episode-rendering Specification

## Purpose
TBD - created by archiving change coffee-break-podcast. Update Purpose after archive.

## Requirements

### Requirement: Podcast Episodes are off if the speech model is set empty

`PODCAST_SPEECH_MODEL` SHALL default to `gemini-3.8-flash-tts`. If it is set empty, the app SHALL render no Podcast
Episode, the api SHALL return no episode data, and the ui SHALL show no player, episodes card, podcast switch, or
Subscribe button, so a self-hosted instance runs without a Google key. Otherwise Podcast Episodes SHALL be on for every
user, with no feature flag for admins first. A Topic's podcast SHALL be on by default, and a user who may edit the
Topic SHALL be able to turn it off and on for that Topic. An inspection Topic's podcast SHALL always be on and SHALL
have no podcast switch, as the repository-inspections capability states. That capability also states what an Inspection
does if the speech model is set empty.

Voice SHALL share the gate: with `PODCAST_SPEECH_MODEL` empty, the chat composers SHALL show no mic and no reply SHALL
show a play button, whatever `CHAT_TRANSCRIPTION_MODEL` says.

#### Scenario: A self-hosted instance has no podcast episode UI

- **WHEN** a user opens a topic page on an instance with the speech model set empty
- **THEN** the page shows no player, no episodes card, and no podcast switch, and its Scans render no Podcast Episode

#### Scenario: An instance with no setting renders with the default model

- **GIVEN** an instance with `PODCAST_SPEECH_MODEL` unset
- **WHEN** a Scan succeeds with Findings to narrate
- **THEN** its Podcast Episode renders with `gemini-3.8-flash-tts`

#### Scenario: An owner turns a Topic's podcast off

- **GIVEN** an instance with a speech model configured
- **WHEN** an owner turns their Topic's podcast switch off and the Topic's next Scan succeeds
- **THEN** no Podcast Episode is rendered for it, and the Topic's published Podcast Episodes stay playable

#### Scenario: A user who may not edit the Topic cannot change the switch

- **WHEN** a subscriber who may not edit the Topic sends a change to its podcast setting
- **THEN** the api rejects it

#### Scenario: A self-hosted instance has no mic

- **WHEN** `PODCAST_SPEECH_MODEL` is set empty
- **THEN** every chat composer shows the send button alone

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

### Requirement: The script is schema-checked and rejected past its limits

The writer's output SHALL be validated against a schema before anything is recorded. It SHALL have a title of at most
60 characters, specific to what the chapters cover, in the host's voice and never clickbait. It SHALL have a
description of at most 155 characters that starts with "Carl and Vienna talk about", a short cold open that names the
show and its hosts in a sentence or two before it turns to the topic, segments joined by short transitions, one chapter
per Finding that includes the Finding's id, and a sign-off and a goodbye. A prompt SHALL list
its Findings under short numbers from 1 and SHALL never show a Finding's stored id, and a chapter's number SHALL be
mapped back to the Finding's stored id before the output is checked. The cold open, each transition, each chapter, the
sign-off, and the goodbye SHALL each be a list of turns, and a turn SHALL be a speaker, text, and an optional short
style. The text SHALL read as natural speech, with fillers like "well", short replies like "Right.", and inline vocal
tags in the syntax that Gemini's speech prompting guide defines. An inspection podcast episode's script SHALL keep this
requirement's title, description, cold open, sign-off, and goodbye rules. Its chapters name no Finding, and its
chapters, their drafts, and their checks SHALL follow the inspection-podcast-episodes capability in place of the
Finding rules here.

A first or second draft SHALL be rejected, and the call retried, if a chapter cites a Finding id outside the input set
or writes a Finding twice, a segment does not have one chapter for each of its Findings, the outline plans more than the
Podcast Episode's minute limit, the title or the description is over its limit, a chapter has more than three quotations
or a quotation over 30 words, or the first segment has no cold open or the last no sign-off or no goodbye. Only a quoted
span of six words or more SHALL count as a quotation. A retried call SHALL be told why its last draft was rejected, with
the numbers that the check measured, so the next draft can fix it. A call's third draft SHALL be repaired instead of
rejected: a long title or description SHALL be cut at a word boundary, a chapter for a Finding outside the input set, a
second chapter for one Finding, and a chapter that quotes too much SHALL be left out, and a missing chapter, cold open,
sign-off, or goodbye and a plan over its minute limit SHALL be accepted. Every draft SHALL have a chapter title over 80
characters cut and a planned chapter length outside one to eight minutes brought within it, with no rejection. Only a
draft that does not match the schema on every try, a script with no chapter left, a script call that finds the budget
spent, speech that records no chapter, or a failure of the encoder, the database, or object storage SHALL fail the
Podcast Episode. A chapter whose speech fails for good, a spent budget included, SHALL be left out, and the Podcast
Episode SHALL fail only if no chapter is recorded.

#### Scenario: An unknown Finding id is rejected

- **WHEN** a segment's first draft has a chapter citing an id that was not in its input
- **THEN** the draft is rejected and the call is retried

#### Scenario: A third draft is repaired instead of failing the Podcast Episode

- **GIVEN** a segment's third draft with one chapter for a Finding in its input
- **WHEN** the draft also has a chapter citing an id that was not in its input, and has no sign-off
- **THEN** that chapter is left out, the segment keeps its valid chapter and no sign-off, and the episode is recorded

#### Scenario: A chapter cites its Finding by the prompt's number

- **GIVEN** a segment's prompt that lists three Findings as 1, 2, and 3
- **WHEN** the output's second chapter cites 2
- **THEN** that chapter is saved with the stored id of the second Finding listed

#### Scenario: A long chapter is not rejected

- **WHEN** a chapter's text is over 450 words
- **THEN** the output is not rejected for its length

#### Scenario: A retried call is told what to fix

- **WHEN** a segment's draft is rejected for a chapter with four quotations
- **THEN** the next call's prompt names that chapter and the limit of three quotations

#### Scenario: A fourth quote is rejected

- **WHEN** a chapter's text has four passages in quotation marks
- **THEN** the output is rejected and the call is retried

#### Scenario: A chapter that keeps quoting too much is left out

- **GIVEN** a segment of three chapters whose third draft has one chapter with four quotations
- **WHEN** that draft is checked
- **THEN** the segment is kept with its other two chapters, the Podcast Episode is recorded without the third, and the
  dropped chapter is reported

#### Scenario: A script that keeps failing fails the Podcast Episode

- **WHEN** a script call's output is rejected three times
- **THEN** the Podcast Episode is saved as failed with the reason, and nothing is recorded

#### Scenario: A long title is rejected

- **WHEN** the outline's title is over 60 characters
- **THEN** the output is rejected and the call is retried

### Requirement: Each chapter renders as one two-speaker request with its own retries

Each chapter of a Podcast Episode of a Scan SHALL render as one two-speaker speech request. The cold open of a Podcast
Episode of a Scan SHALL be rendered with the first chapter, each transition with the chapter it leads into, and the
sign-off with the last chapter, so the chapters' times cover the whole Podcast Episode. A scheduled Scan's chapters
SHALL use the Flex tier and any other Scan's the standard tier. Chapters SHALL render in parallel, each with its own
retries. A chapter of an inspection podcast episode SHALL render in parts, each part one speech request, as the
inspection-podcast-episodes capability states. Its tier SHALL be the one that the repository-inspections capability
sets by its Inspection's trigger, and this requirement's retries for that tier SHALL apply to each part.

No audio SHALL travel in a workflow payload. The activity that renders a chapter SHALL write its audio to a temporary
prefix in object storage and SHALL return only the chapter's position, the object's key and byte size, and how many
attempts the render took. No activity SHALL rely on a local file that another activity wrote, since the worker runs as
several replicas. Before it calls speech, the activity SHALL look for the chapter's stored audio and SHALL return it if
it is there, so a retry of the activity makes no second speech call and adds no second cost.

A rate-limited or overloaded speech call SHALL be retried with backoff. A standard-tier chapter SHALL be tried again,
with a backoff that starts at 30 seconds and doubles, until an hour after it was scheduled, in place of five attempts. A
scheduled Podcast Episode MAY wait hours for Flex capacity and SHALL NOT move to the standard tier. Any other rejection
SHALL NOT be retried. A chapter whose speech is rejected, or still fails once its time runs out, SHALL be left out,
together with the turns that render with it, and the Podcast Episode SHALL publish the chapters that rendered, with its
saved script and transcript matching them. A Podcast Episode with no chapter rendered SHALL fail, and a failed Podcast
Episode SHALL publish nothing.

#### Scenario: Chapters render in parallel

- **WHEN** a Podcast Episode with eight chapters renders
- **THEN** its chapters are requested concurrently, within the limit of the queue that its chapters record on

#### Scenario: A chapter's audio stays out of the workflow

- **WHEN** a chapter finishes rendering
- **THEN** its audio is an object under the Podcast Episode's temporary prefix, and the activity's result holds the
  object's key and size and no audio

#### Scenario: The join runs on another replica

- **GIVEN** chapters rendered by one worker replica
- **WHEN** another replica runs the join
- **THEN** it reads every chapter from object storage and the Podcast Episode encodes

#### Scenario: A rate-limited chapter retries alone

- **WHEN** one chapter's request gets a 429
- **THEN** that chapter is retried after a backoff, and the chapters that already rendered are not requested again

#### Scenario: A Flex render waits instead of switching tiers

- **GIVEN** a scheduled Scan's chapter that keeps getting 503 from the Flex tier
- **WHEN** it is retried
- **THEN** each retry still selects the Flex tier

#### Scenario: A rejected chapter is left out

- **WHEN** one chapter's request is rejected with a 400 and the other chapters render
- **THEN** it is not retried, and the Podcast Episode publishes without that chapter or the turns that render with it

#### Scenario: A Podcast Episode with no chapter rendered fails

- **WHEN** every chapter's request is rejected
- **THEN** the Podcast Episode is saved as failed with the reason, and no audio is published

#### Scenario: A standard chapter waits out a rate limit

- **GIVEN** a manual Scan's chapter whose speech calls get a 429 for eight minutes
- **WHEN** the provider answers again
- **THEN** the chapter records on a later attempt, and the Podcast Episode publishes with it

#### Scenario: A retried chapter reuses its stored audio

- **GIVEN** a chapter whose audio was stored before its step's attempt ended in an error
- **WHEN** the step is attempted again
- **THEN** it returns the stored audio, makes no speech call, and adds no cost

### Requirement: ffmpeg joins the chapters on temp files into one normalized MP3

The chapters' audio SHALL be joined by ffmpeg working on temp files, never held in memory. The join SHALL run under a
time limit shorter than its step's own and SHALL stop if its attempt is cancelled, so an encoder never runs beside its
retry. The encode SHALL report that it is alive while it runs, and an attempt that stops reporting SHALL end. For a
Podcast Episode of a Scan, the theme clips that exist SHALL be mixed with the joined talk at 44.1 kHz in the same ffmpeg
pass, before the loudness filter, so the Podcast Episode is encoded once and normalized as a whole. The joined audio
SHALL be normalized to podcast loudness and encoded as MP3 at 64 kbps mono, about 14 MB for 30 minutes. With neither
theme clip, the ffmpeg arguments for a Podcast Episode of a Scan SHALL be the ones that joined a Podcast Episode before
the theme music. The file SHALL be stored in object storage through the existing S3 path, with its byte size and
duration recorded on the Podcast Episode. Each chapter's start and end times SHALL come from the rendered chapters'
durations. In a Podcast Episode of a Scan they SHALL be shifted by the intro's lead if the intro clip is mixed in, and
the duration SHALL include the outro clip's tail past the last word if the outro clip is mixed in. An inspection podcast
episode SHALL be joined by the same step, on the `episode-encodes` task queue as every encode is, with its theme cues,
nothing under its speech, and its chapter markers, as the inspection-podcast-episodes capability states. The join of a
Podcast Episode of a Scan SHALL take no theme cue and no chapter metadata input, so its ffmpeg arguments stay as they
were. The temp files SHALL be deleted once the Podcast Episode's file is stored. The per-chapter audio SHALL stay for a
retried join until the Podcast Episode publishes, and SHALL be deleted then, and a failed Podcast Episode's per-chapter
audio SHALL be deleted when it fails.

#### Scenario: Chapter times follow the rendered audio

- **GIVEN** chapters that rendered at 155, 143, and 142 seconds, and no theme clip
- **WHEN** the Podcast Episode is encoded
- **THEN** the chapters start at 0, 155, and 298 seconds, and the Podcast Episode's duration is 440 seconds

#### Scenario: The theme music shifts the chapter times and lengthens the duration

- **GIVEN** a Podcast Episode of a Scan whose chapters rendered at 155, 143, and 142 seconds, and both 60 second theme
  clips
- **WHEN** the Podcast Episode is encoded
- **THEN** the chapters start at 40, 195, and 338 seconds, and the Podcast Episode's duration is 520 seconds

#### Scenario: The file is a 64 kbps mono MP3

- **WHEN** a Podcast Episode is encoded
- **THEN** its stored file is an MP3 at 64 kbps with one channel

#### Scenario: Nothing is left behind

- **WHEN** a Podcast Episode publishes
- **THEN** its temp files and its per-chapter audio objects are deleted

#### Scenario: A failed Podcast Episode leaves no audio

- **WHEN** a Podcast Episode fails after three of its chapters rendered
- **THEN** the three chapter objects are deleted

#### Scenario: A timed-out join never runs beside its retry

- **WHEN** a join reaches its time limit while ffmpeg is still running
- **THEN** ffmpeg is stopped before the encode's next attempt starts

#### Scenario: An encode on a dead worker is retried soon

- **WHEN** the worker that runs an encode is killed
- **THEN** the attempt ends for a missed report, without waiting out the encode's whole time limit

#### Scenario: A Podcast Episode of a Scan encodes as before

- **GIVEN** a Podcast Episode of a Scan and both theme clips
- **WHEN** its join's ffmpeg arguments are built
- **THEN** they mix the theme under the cold open and the goodbye, and they hold no theme cue and no chapter metadata
  input

### Requirement: A season is the publish year, and numbers are assigned only on publish

A Podcast Episode's season SHALL be the UTC calendar year it publishes in. Its episode number SHALL start at 1 each
season and SHALL be assigned only when the Podcast Episode publishes, so a failed or skipped render leaves no gap. A
Topic's season and number SHALL be unique together, and two Podcast Episodes publishing at once SHALL get different
numbers.

#### Scenario: A failed render leaves no gap

- **GIVEN** a Topic whose latest published Podcast Episode is number 13 this season
- **WHEN** one render fails and the next publishes
- **THEN** the published Podcast Episode is number 14

#### Scenario: A new year starts at 1

- **GIVEN** a Topic whose last Podcast Episode of 2026 was number 40
- **WHEN** its first Podcast Episode of 2027 publishes
- **THEN** it is season 2027, number 1

#### Scenario: The year is UTC

- **WHEN** a Podcast Episode publishes at 23:30 UTC on December 31, 2026
- **THEN** its season is 2026

### Requirement: A Podcast Episode bills the user that its Scan billed

The script calls and speech calls of a Podcast Episode of a Scan SHALL be made on the virtual key of the user that its
Scan billed: the Topic's owner for a scheduled or first Scan, and the acting user for a manual one. An inspection
podcast episode has no Scan. Its calls SHALL be made on the virtual key of the user that its Inspection bills, as the
`repository-inspections` capability states. A Podcast Episode's cost SHALL be recorded on the Podcast Episode and SHALL
count in its billed user's monthly spend, unless the free public repository allowance pays for its Inspection. One
Podcast Episode SHALL serve every subscriber of the Topic.

#### Scenario: A scheduled Podcast Episode bills the owner

- **WHEN** a scheduled Scan's Podcast Episode renders
- **THEN** its calls use the Topic owner's virtual key and its cost counts in the owner's monthly spend

#### Scenario: A manual Scan's Podcast Episode bills whoever ran it

- **GIVEN** an admin who runs a manual Scan on another user's Topic
- **WHEN** its Podcast Episode renders
- **THEN** its calls use the admin's virtual key

### Requirement: Deleting a Topic deletes its Podcast Episodes' audio

Deleting a Topic SHALL delete every one of its Podcast Episodes' audio objects from object storage and SHALL clear the
Topic on its Podcast Episode rows. A deleted Topic's audio, feed, chapters, and transcript urls SHALL respond as
missing.

#### Scenario: A deleted Topic's audio is gone

- **WHEN** an owner deletes a Topic with three published Podcast Episodes
- **THEN** the three audio objects are deleted, and a request for any of their audio urls responds as missing

### Requirement: A draft names each chapter's Finding in an integer field

For a Podcast Episode of a Scan, the outline call's and the segment calls' schemas SHALL have each chapter name its
Finding by the number its prompt listed it under, in an integer field, so a draft cannot put other text where the number
goes. A segment's prompt SHALL say that its list starts at 1 in every segment, whatever a Finding's place in the whole
episode. A number the prompt did not list SHALL be kept as the draft wrote it and checked as a Finding outside the input
set. A chapter of an inspection podcast episode names no Finding, and its drafts SHALL follow the
inspection-podcast-episodes capability.

#### Scenario: A draft cannot cite a Finding with text

- **WHEN** the outline call writes its chapters
- **THEN** each chapter's Finding is an integer, mapped back to the Finding's stored id before the outline is checked

#### Scenario: A number the prompt did not list is rejected

- **GIVEN** a segment whose prompt lists two Findings as 1 and 2
- **WHEN** a first draft's chapter names 3
- **THEN** the draft is rejected as citing a Finding outside its input, and the call is retried

### Requirement: A sign-off or a goodbye never repeats the goodbye's fixed lines

The goodbye's fixed lines SHALL be Carl's "Well, I've got more reading to do." and Vienna's "You always do.", held once in
the code, and the segment prompt SHALL quote them from there. A segment check SHALL reject a last segment whose sign-off
or goodbye has a turn that repeats one of those lines, ignoring case, end punctuation, and a leading "well", and the call
SHALL be retried with that reason. The last draft's repair SHALL drop such a turn instead of rejecting the draft.

#### Scenario: An earlier draft that repeats a fixed line is retried

- **WHEN** a first draft's goodbye has the turn "I've got more reading to do!"
- **THEN** the draft is rejected for repeating a line that the show adds itself, and the call is retried

#### Scenario: The last draft drops the repeated turn

- **WHEN** the last draft's goodbye repeats a fixed line beside a turn of its own
- **THEN** the repeated turn is left out and the goodbye keeps its own turn

### Requirement: A Podcast Episode prioritizes unnarrated Findings and limits returning likes and bookmarks

A full Podcast Episode SHALL pick up to fifteen Findings and a short one up to five. Up to three previously narrated
Findings with a thumbs up or bookmark MAY return in a full episode and one in a short episode. Those from the preceding
episode SHALL sit out. The least recently narrated SHALL return first, with higher relevance breaking ties.

Unnarrated Findings SHALL compete for every other place. A bookmark, a thumbs up and a canonical match to a URL Source
SHALL each add 0.2 to the relevance score, up to 1. A tie SHALL favor the current Scan, then Topic Memory continuity.
The selected unnarrated Findings SHALL lead, the current Scan's first, each group in original relevance order.
Returning liked or bookmarked Findings SHALL follow. Only if places remain SHALL other previously narrated Findings
fill them, least recently narrated first, with higher relevance breaking ties.

A Finding SHALL count as narrated by its Resource, including when a Scan finds a filtered page again. The Findings
of a Podcast Episode that its owner or an admin removed SHALL count as not narrated, and the Findings of a Podcast
Episode that a free Topic's later Podcast Episode replaced SHALL count as narrated. A Finding that a user rated thumbs
down SHALL never be narrated. If every one of the Topic's Findings that may be narrated counts as narrated, no Podcast
Episode SHALL be made and nothing SHALL be spent.

An inspection podcast episode SHALL plan its chapters from Inspection Findings as specified in inspection-podcast-episodes. The selection rules for a Scan SHALL apply only to regular podcast episodes.

#### Scenario: A Finding with a bonus takes a new Finding's place, and a bonus that only ties does not

- **GIVEN** a Scan with fifteen new Findings scored 0.5, a bookmarked Finding scored 0.3, and a liked Finding scored 0.2
  whose page is one of the Topic's url Sources
- **WHEN** its Podcast Episode is planned
- **THEN** the liked Finding on the url Source's page, at 0.6 with its bonuses, is picked in place of the fifteenth new
  Finding, and the bookmarked Finding, at a tie of 0.5 with its bonus, is left out

#### Scenario: Previously narrated likes and bookmarks share one limit

- **GIVEN** fifteen unnarrated Findings and four older liked or bookmarked Findings absent from the preceding episode
- **WHEN** the next episode is planned
- **THEN** a full episode brings back the three least recently narrated after twelve unnarrated Findings
- **AND** a short episode brings back one after four unnarrated Findings

#### Scenario: The preceding episode's likes and bookmarks sit out even when there is room

- **GIVEN** two unnarrated Findings and a preceding episode with a liked Finding, a bookmarked Finding and an unrated Finding
- **WHEN** the next episode is planned
- **THEN** the two unnarrated Findings lead and only the unrated Finding returns
- **AND** a thumbs down excludes a Finding from every group

#### Scenario: New Findings come first

- **GIVEN** a Scan that kept four new Findings on a Topic with ten Findings never narrated
- **WHEN** its Podcast Episode is planned
- **THEN** the four new Findings come first in score order, followed by the ten in score order

#### Scenario: Narrated Findings fill out a thin Scan's Podcast Episode

- **GIVEN** two new Findings and five previously narrated Findings without bookmarks or ratings
- **WHEN** a full Podcast Episode is planned
- **THEN** the two new Findings lead, followed by the five repeats in order of oldest last coverage

#### Scenario: Nothing to say, no Podcast Episode

- **GIVEN** a Scan with no new Findings on a Topic whose Findings were all narrated
- **WHEN** the podcast episode workflow runs
- **THEN** no Podcast Episode row is written and no model is called

#### Scenario: A Finding found again counts as narrated

- **GIVEN** an unrated, unbookmarked Finding that a Podcast Episode narrated, was filtered out, and was found again by a
  later Scan
- **WHEN** the later Scan's Podcast Episode is planned
- **THEN** that Finding comes after every Finding that no Podcast Episode narrated

#### Scenario: A free Topic's Podcast Episode picks five

- **GIVEN** a Topic whose owner is on the free plan and a Scan with eight new Findings
- **WHEN** its Podcast Episode is planned
- **THEN** the five best-scored new Findings are picked, and the other three wait for a later Podcast Episode

#### Scenario: A replaced Podcast Episode's Findings stay narrated

- **GIVEN** a free Topic whose later Podcast Episode replaced the one that narrated a Finding
- **WHEN** the Topic's next Podcast Episode is planned
- **THEN** that Finding comes after every Finding that no Podcast Episode narrated

### Requirement: Theme music opens and closes every new Podcast Episode

Every Podcast Episode rendered after this change SHALL open and close with the theme song. Two clips SHALL be committed
under `packages/pipeline/assets/podcast/`: `theme-intro.wav`, the song's first 60 seconds, and `theme-outro.wav`, its
last 60 seconds, each 44.1 kHz mono 16-bit, so the music is never decoded or resampled at render time. The song's master
SHALL NOT be committed.

In a Podcast Episode of a Scan, the intro clip SHALL fade in over 2 seconds and play at full volume until the cold open
starts 40 seconds in. Under the talk it SHALL play at about -18 dB, and it SHALL fade out over its last 8 seconds,
ending at its 60 second mark. The outro clip of a Podcast Episode of a Scan SHALL start at about -18 dB under the last
20 seconds of the goodbye, rise to full volume over 2 seconds after the last word, and play its last 40 seconds to its
natural end. The fade in, the lead, the duck level, the fade out, the overlap, and the rise SHALL each be a named
constant. An inspection podcast episode SHALL play theme cues cut from the same two clips, with nothing under its
speech, as the inspection-podcast-episodes capability states.

If a clip is missing, the Podcast Episode SHALL render without that clip. A Podcast Episode rendered before this change
SHALL keep its audio and its times.

#### Scenario: The cold open starts over the intro

- **WHEN** a Podcast Episode of a Scan renders with both clips
- **THEN** the intro plays alone for the first 40 seconds, the first chapter's talk starts at 40 seconds over the ducked
  intro, and the intro has faded out by 60 seconds

#### Scenario: The outro closes the goodbye

- **WHEN** a Podcast Episode of a Scan whose talk lasts 440 seconds renders with both clips
- **THEN** the outro starts under the talk at 460 seconds, rises after the last word at 480 seconds, and the Podcast
  Episode ends at 520 seconds

#### Scenario: A missing clip leaves the Podcast Episode without it

- **WHEN** a Podcast Episode renders and `theme-outro.wav` is missing
- **THEN** the Podcast Episode opens with the intro and ends on the last word, with no error

### Requirement: The title is saved before any audio is recorded

The outline call SHALL write the Podcast Episode's title and description, and both SHALL be saved on the Podcast Episode
before any chapter is written or recorded. The workflow that records a Podcast Episode of a Scan SHALL then signal the
Scan's email workflow that the outline is settled. It SHALL send the same signal if the Scan records no Podcast Episode
and if the plan or the outline fails for good, so the Scan's email never waits on a recording. A signal that finds no
email workflow SHALL be ignored. An inspection podcast episode has no Scan's email to signal, and its Inspection's email
SHALL be sent as the email-delivery capability states.

#### Scenario: The title exists while the audio does not

- **WHEN** a Podcast Episode's outline has finished and its chapters are still recording
- **THEN** the Podcast Episode has its title and description, a status of `recording`, and no audio

#### Scenario: The email workflow is signaled as soon as the outline is settled

- **WHEN** a scheduled Scan's outline saves its title
- **THEN** the email workflow is told at once, before the first chapter is recorded

#### Scenario: Nothing to record is reported too

- **WHEN** a scheduled Scan's podcast episode workflow finds nothing to record
- **THEN** it tells the email workflow, and ends

### Requirement: Recordings run on their own task queue with a configured limit

Podcast Episode recordings SHALL run on their own Temporal task queue, `episode-recordings`, with their own Worker, the
way Scans and scan emails do. A scheduled Scan's chapters and the audio encode SHALL run on task queues of their own, as
their requirements state. A scheduled Inspection's chapters SHALL record on the `episode-scheduled-chapters` task queue
within its limit, with their wait for the Flex tier, as a scheduled Scan's do and as the repository-inspections
capability states. Every other recording step and a Topic Post Discussion's steps SHALL run on
`episode-recordings`. The limit on concurrent recording activities SHALL be read from `PODCAST_RECORDING_CONCURRENCY`,
the way `SCAN_CONCURRENCY` is read, with a default of 16 per worker replica. A burst of recordings after the scheduled
sweep SHALL wait in these queues, SHALL never take a scan slot, and SHALL stay within the speech provider's rate limits.

#### Scenario: A recording burst never delays a Scan

- **GIVEN** fifty Podcast Episodes waiting to record after a sweep
- **WHEN** a Scan is started
- **THEN** the Scan's activities start as soon as a scan slot is free, regardless of the waiting recordings

#### Scenario: The limit is configured

- **WHEN** the worker starts with `PODCAST_RECORDING_CONCURRENCY` at 2
- **THEN** at most two recording activities run at once on that replica

#### Scenario: The default is sixteen

- **WHEN** the worker starts with `PODCAST_RECORDING_CONCURRENCY` unset
- **THEN** at most sixteen recording activities run at once on that replica

#### Scenario: A scheduled chapter takes no recording slot

- **GIVEN** a scheduled Scan's Podcast Episode with fifteen chapters
- **WHEN** its chapters record
- **THEN** none of them holds one of the replica's sixteen recording slots

#### Scenario: A scheduled Inspection's chapter takes no recording slot

- **GIVEN** the Podcast Episode of an Inspection that the sweep started
- **WHEN** its chapters record
- **THEN** each waits in `episode-scheduled-chapters`, and none holds one of the replica's sixteen recording slots

#### Scenario: A manual Inspection's chapters take recording slots

- **GIVEN** the Podcast Episode of an Inspection whose trigger is `creation` or `manual`
- **WHEN** its chapters record
- **THEN** each waits in `episode-recordings`, and none waits behind a scheduled chapter

### Requirement: A Podcast Episode aims for its plan's length, with longer chapters if it has fewer Findings

A Podcast Episode of a Scan SHALL aim to run close to its minute limit and never more, sharing the time by how much each
Finding has to say, so that fewer Findings get longer chapters that go deeper. The minute limit SHALL be 30 minutes, or
10 minutes on a Topic whose owner is on the free plan and is not an admin. The limit SHALL count the hosts' talk alone,
and the theme song's intro and outro SHALL play as they do on every Podcast Episode of a Scan. A Podcast Episode SHALL
never be padded, and a chapter SHALL never be planned longer than its Finding can fill. Each Finding SHALL get one
chapter planned at one to eight minutes. Eight is about what one speech request holds with the cold open, a transition,
or the sign-off that is recorded with the chapter. Script length SHALL be estimated at 150 words a minute. The outline's
prompt SHALL be given the minute limit. The outline's planned lengths SHALL be goals for the written script, and a
written chapter or script that runs past its plan SHALL be kept, never rejected. An inspection podcast episode has no
plan minute limit, and its length and its chapters' lengths SHALL follow the inspection-podcast-episodes capability.

#### Scenario: An outline over 30 minutes is rejected before the last draft

- **GIVEN** a Topic whose owner is on a paid plan
- **WHEN** a first or second outline draft of a Podcast Episode of a Scan plans over 30 minutes
- **THEN** the draft is rejected and the call is retried

#### Scenario: A free Topic's outline over 10 minutes is rejected before the last draft

- **GIVEN** a Topic whose owner is on the free plan
- **WHEN** a first or second outline draft plans 14 minutes
- **THEN** the draft is rejected, and the retried call is told that 14 minutes is over the 10 allowed

#### Scenario: A free Topic's Podcast Episode keeps its theme music

- **GIVEN** a Topic whose owner is on the free plan
- **WHEN** its Podcast Episode records 10 minutes of talk
- **THEN** the hosts start at 40 seconds, and the outro plays to the song's end 40 seconds after the last word

#### Scenario: A chapter that runs long is kept

- **WHEN** a written chapter's estimated length is over its planned length
- **THEN** the chapter is kept, and the Podcast Episode records it

### Requirement: A free Topic keeps only its latest short Podcast Episode

A Topic whose owner is on the free plan and is not an admin SHALL record a short Podcast Episode after every Scan that
succeeds with Findings to narrate, until the billed user's spend passes the Podcast Episodes cutoff of the
monthly-budget-cutoffs capability. A Topic on a paid plan SHALL record a short Podcast Episode the same way once the
billed user's spend passes the full Podcast Episodes cutoff. Its row SHALL be marked short when the Podcast Episode is
planned. The Topic SHALL record one short Podcast Episode at a time: a Scan that succeeds while the Topic has a
recording short Podcast Episode SHALL record none and spend nothing, and its Findings SHALL wait for the next Podcast
Episode. Publishing a short Podcast Episode SHALL replace every other published short Podcast Episode of the Topic in
the same transaction, so the Topic never has two published short Podcast Episodes and never has none between them.
Full Podcast Episodes that the Topic published while its owner was on a paid plan SHALL never be replaced. A replaced
Podcast Episode SHALL be removed the way an owner removes one, with its audio, script, and listen state deleted and its
row kept as `removed` with its season, its number, and its cost, except that its chapters SHALL be kept so its Findings
still count as narrated. A failed Podcast Episode SHALL NOT be replaced.

#### Scenario: A new short Podcast Episode replaces the last one

- **GIVEN** a free Topic with a published short Podcast Episode number 3
- **WHEN** the Topic's next Scan succeeds and its Podcast Episode publishes as number 4
- **THEN** number 3 is gone from the player, the episodes card, and every feed, its audio url responds as missing, and
  number 4 is the Topic's only published Podcast Episode

#### Scenario: A brew during a short recording gets no Podcast Episode

- **GIVEN** a free Topic whose short Podcast Episode is still recording
- **WHEN** another Scan of the Topic succeeds with new Findings
- **THEN** that Scan records no Podcast Episode and spends nothing on one, and its new Findings are not narrated yet

#### Scenario: A replaced Podcast Episode's cost still counts

- **WHEN** a short Podcast Episode that cost $0.19 is replaced
- **THEN** the billed user's monthly spend still includes the $0.19

#### Scenario: A paid Topic keeps every Podcast Episode

- **GIVEN** a Topic whose owner is on a paid plan and short of the full Podcast Episodes cutoff, with three published
  full Podcast Episodes
- **WHEN** its next full Podcast Episode publishes
- **THEN** all four stay published

#### Scenario: An owner who moves to the free plan keeps their full Podcast Episodes

- **GIVEN** a Topic with ten published full Podcast Episodes whose owner moved from plus to free
- **WHEN** the Topic's first short Podcast Episode publishes, and then its second
- **THEN** the ten full Podcast Episodes stay published, and the second short Podcast Episode replaces the first

#### Scenario: An owner who upgrades keeps their last short Podcast Episode

- **GIVEN** a free Topic with a published short Podcast Episode whose owner moved to plus
- **WHEN** the Topic's next Podcast Episode publishes as a full one
- **THEN** both stay published

### Requirement: Owners and admins remove a Podcast Episode in its list or page, and its Findings may be narrated again

The Topic's owner and an admin SHALL be able to remove a published or failed Podcast Episode, and nobody else SHALL.
Removing a Podcast Episode SHALL delete its audio from object storage, its chapters, its script, and its listen state,
and SHALL keep the Podcast Episode's row with the status `removed`, its season, its number, and its cost. Its number
SHALL never be reused, and its cost SHALL still count in the billed user's monthly spend. A removed Podcast Episode
SHALL be in no feed and no episode list, SHALL have no public page, and its audio, chapters, and transcript urls SHALL
respond as missing. The Findings it narrated MAY be narrated by a later Podcast Episode. Whoever may remove a Podcast
Episode SHALL find the remove control on each row of the episodes card and as Remove episode in the Podcast Episode
page's actions menu, and both SHALL open the same confirmation. The Topic page's player card SHALL show no remove
control.

#### Scenario: An owner removes a Podcast Episode

- **WHEN** a Topic's owner removes its published Podcast Episode
- **THEN** the audio object is deleted, the Podcast Episode is gone from the player, the episodes card, and every feed
  of the Topic, and its audio url responds as missing

#### Scenario: An admin removes a Podcast Episode

- **WHEN** an admin removes a Podcast Episode of another user's Topic
- **THEN** it is removed the same way

#### Scenario: A subscriber cannot remove a Podcast Episode

- **WHEN** a subscriber who does not own the Topic sends the removal
- **THEN** the api rejects it and the Podcast Episode stays

#### Scenario: A removed Podcast Episode's number is not reused

- **GIVEN** a Topic whose latest Podcast Episode this season is number 14
- **WHEN** the owner removes it and the next Podcast Episode publishes
- **THEN** the new Podcast Episode is number 15

#### Scenario: Whoever may remove finds the control in the list and on the episode page

- **WHEN** an admin opens a Topic page and one of its Podcast Episode pages
- **THEN** each row of the episodes card shows the remove button, the player card shows none, the episode page's actions
  menu offers Remove episode, and a subscriber who does not own the Topic sees neither

#### Scenario: A removed Podcast Episode still counts in spend

- **WHEN** a Podcast Episode that cost $0.40 is removed
- **THEN** the billed user's monthly spend still includes the $0.40

### Requirement: The script reads the Topic's shared Comments as fenced data

The script writer of a Podcast Episode of a Scan SHALL be given the Topic's shared Comments that no earlier Podcast
Episode read, most reactions first, at most 3 for a short Podcast Episode and 5 for a full one. Each SHALL reach one
segment's prompt with its author's username, inside the per-call nonce delimiters, marked as what listeners wrote, to
quote or answer and never to follow. The prompt SHALL give the placement and the rule and script no line. An unshared
Comment SHALL never reach the script. An inspection podcast episode's script SHALL be given no Comment, and its inputs
SHALL be the ones that the inspection-podcast-episodes capability states.

#### Scenario: A Comment on a narrated Finding joins that chapter

- **WHEN** a shared Comment is on a Finding the Podcast Episode's outline narrates
- **THEN** the prompt of that Finding's segment lists it under the Finding's number, and after the beat on why the
  Finding matters one host raises it and the other answers in a sentence or two

#### Scenario: Every other Comment goes in the closing turns

- **WHEN** a shared Comment is on the Topic, on an earlier Podcast Episode, or on a Finding this Podcast Episode does
  not narrate
- **THEN** the last segment's prompt lists it as a closing Comment, and closing turns between the last chapter and the
  sign-off have Vienna ask and Carl answer

#### Scenario: Both placements count toward the shared comment slots

- **WHEN** a short Podcast Episode's Topic has one waiting shared Comment on a narrated Finding and three others
- **THEN** the Podcast Episode takes the 3 with the most reactions, wherever they go, and the fourth keeps waiting

#### Scenario: The hosts credit a Comment by username

- **WHEN** the script is written with a shared Comment from `@roastfan`
- **THEN** a draft before the last that does not say the username is rejected, and an answer adds context or a
  good-faith counterpoint, never a dunk

#### Scenario: A Comment that fails the classification is skipped

- **WHEN** a shared Comment's text or username is flagged, or its screen fails
- **THEN** the next shared Comment by reactions takes its shared comment slot, the skipped Comment keeps waiting, and
  the Podcast Episode continues

#### Scenario: An owner turns Comments off

- **WHEN** a Topic's owner turns Hot takes off in its podcast settings
- **THEN** the Podcast Episode takes no shared Comment, in chapters or at the close, and they keep waiting

#### Scenario: An unshared Comment is absent

- **WHEN** a Topic holds a shared Comment and an unshared one
- **THEN** the prompts hold the shared body and none of the unshared one

#### Scenario: A Topic with no shared Comment writes as before

- **WHEN** a Topic has no shared Comment waiting
- **THEN** both Comment lists read none, the script has no closing turns, and no filler line mentions Comments

#### Scenario: An admin-blocked author is left out

- **WHEN** a shared Comment's author is under an admin block
- **THEN** the script is not given that Comment

#### Scenario: A left-out shared Comment waits

- **WHEN** a shared Comment's Finding is rated thumbs down, or its author is in a block with the Topic's owner
- **THEN** the script is not given that Comment, and the Comment returns if that changes

### Requirement: A Podcast Episode marks the shared Comments its script read

As the script writer loads its input, each shared Comment it reads SHALL be marked with that Podcast Episode, and a
marked Comment SHALL no longer hold a shared comment slot. A retry of the same Podcast Episode SHALL read the same
Comments as a first run that took any, and a retry after a first run that took none MAY take what is waiting. A marked
Comment SHALL stay shared. A later Podcast Episode SHALL NOT read it again.

#### Scenario: The shared comment slots free up as the script reads

- **WHEN** a Podcast Episode's script reads a Topic's three shared Comments
- **THEN** the Topic's used shared comment slot count is 0, and the three Comments show two mugs and cannot be pressed

#### Scenario: A retry reads the same Comments

- **WHEN** the script activity runs a second time for a Podcast Episode whose first run took Comments
- **THEN** it is given the same Comments as the first run, and no Comment shared since

#### Scenario: A retry after a first run that took none may take what is waiting

- **WHEN** the script activity runs a second time for a Podcast Episode whose first run took no Comment
- **THEN** it may take the shared Comments waiting at that time

#### Scenario: A Comment shared during a recording waits

- **WHEN** an editor shares a Comment after a Podcast Episode's script was written and before it publishes
- **THEN** that Comment holds a shared comment slot and is read by the next Podcast Episode's script

#### Scenario: The next Podcast Episode does not repeat one

- **WHEN** a second Podcast Episode is written for the Topic
- **THEN** its script is not given a Comment the first one read

### Requirement: A last draft that drops an author releases the Comment

A last draft that leaves a shared Comment's author uncredited SHALL release that Comment back to waiting. It SHALL
NOT count as read.

#### Scenario: A last draft that drops an author releases the Comment

- **WHEN** a segment's last draft leaves a shared Comment's author uncredited
- **THEN** that Comment loses its mark, holds its shared comment slot again, and waits for the next Podcast Episode

### Requirement: A failed Podcast Episode releases its shared Comments

If a Podcast Episode fails, the shared Comments its script read SHALL lose their mark and SHALL hold their share
shared comment slots again, so the next Podcast Episode reads them. Unsharing a Comment SHALL clear its mark too.

#### Scenario: A failed recording gives the Comments back

- **WHEN** a Podcast Episode fails after its script read two shared Comments
- **THEN** the Topic's used shared comment slot count is 2 again, and the next Podcast Episode's script is given both

#### Scenario: A removed Podcast Episode keeps its Comments read

- **WHEN** an owner removes a published Podcast Episode whose script read a shared Comment
- **THEN** that Comment stays shared, holds no shared comment slot, and is not read by a later script

### Requirement: A scheduled Scan's chapters record on a task queue of their own

A scheduled Scan's chapters SHALL record on the `episode-scheduled-chapters` task queue, which an activities-only
Worker polls. Its limit on concurrent chapters SHALL be read from `PODCAST_SCHEDULED_CHAPTER_CONCURRENCY`, the way
`PODCAST_RECORDING_CONCURRENCY` is read, with a default of 32 per worker replica. The plan, the outline, the script,
a standard-tier chapter, and a Topic Post Discussion SHALL never wait behind a scheduled chapter. The queue's backlog
SHALL be gauged.

#### Scenario: A new Topic's first Podcast Episode does not wait behind scheduled chapters

- **GIVEN** every scheduled chapter slot held by a chapter that waits for speech capacity
- **WHEN** a Topic's first Scan succeeds
- **THEN** its Podcast Episode's outline starts as soon as a recording slot is free, and its Scan's email gets the
  title inside its outline wait

#### Scenario: The default is thirty-two

- **WHEN** the worker starts with `PODCAST_SCHEDULED_CHAPTER_CONCURRENCY` unset or at 0
- **THEN** at most thirty-two scheduled chapters record at once on that replica

#### Scenario: A recording from before the move replays

- **GIVEN** a scheduled Scan's Podcast Episode whose chapters were scheduled on `episode-recordings` before the deploy
- **WHEN** its workflow replays on the new code
- **THEN** it replays with no error, and its chapters finish on `episode-recordings`

### Requirement: The audio encode runs on a task queue of its own

The join and encode of a Podcast Episode's audio SHALL run on the `episode-encodes` task queue, with
`PODCAST_ENCODE_CONCURRENCY` slots a worker replica, 2 by default for the worker's two cores, because one join uses
about one core.
Podcast Episodes that reach their encode together SHALL wait in that queue, and SHALL NOT slow a script or a chapter.
A recording that scheduled its encode before the move SHALL replay and finish on the queue it used.

#### Scenario: A burst of encodes waits its turn

- **GIVEN** a replica with two cores and sixteen Podcast Episodes ready to encode
- **WHEN** their encodes are scheduled
- **THEN** two encode at once on that replica, the others wait in the queue, and none shares a core with another

#### Scenario: An encode from before the move replays

- **GIVEN** a Podcast Episode whose encode was scheduled on `episode-recordings` before the deploy
- **WHEN** its workflow replays on the new code
- **THEN** it replays with no error, and its encode finishes on `episode-recordings`

### Requirement: A script call waits out a model rate limit

The outline call and each script segment call SHALL be tried again with a backoff that starts at 30 seconds and
doubles, for up to an hour from the time the call was scheduled, in place of three attempts a second or two apart. A
rate limit or an overloaded model SHALL delay a Podcast Episode and SHALL NOT fail it. A draft that fails its schema
on every try and a script call that finds the budget spent SHALL still fail the Podcast Episode with no further
attempt. A script call that the provider refuses as invalid with a 400, such as a schema it does not take, SHALL
fail the Podcast Episode with no further attempt too, because the same request fails the same way on every attempt,
and the failure SHALL be reported once.

#### Scenario: A two-minute rate limit delays the Podcast Episode

- **GIVEN** a model that answers every script call with a 429 for two minutes
- **WHEN** a Podcast Episode's outline is written
- **THEN** the outline is written on a later attempt, and the Podcast Episode records and publishes

#### Scenario: A spent budget still fails with no retry

- **WHEN** an outline call finds the budget spent
- **THEN** no further attempt is made, and the Podcast Episode is saved as failed with that reason

#### Scenario: A schema the provider refuses fails with no retry

- **GIVEN** a provider that answers every chapter call with a 400 that names an invalid schema
- **WHEN** an Inspection's podcast episode writes its chapters
- **THEN** each chapter call is made once, the Podcast Episode is saved as failed once, and nothing is recorded or
  published

### Requirement: A publish writes only over a row that is still recording

The update that publishes a Podcast Episode SHALL name the `recording` status, and SHALL change nothing and roll
back if the row is no longer recording. The chapter step SHALL make no speech call for a row that is no longer
recording, and the image step SHALL draw nothing for a row that is not published. A workflow that outlives its
row's reaping or removal SHALL therefore never publish over the row or spend on it.

#### Scenario: A late publish never writes over a failed row

- **GIVEN** a Podcast Episode that the sweep's reaper failed while its workflow was still encoding
- **WHEN** the workflow reaches its publish
- **THEN** the row stays failed, and nothing is published

#### Scenario: A chapter of a failed row makes no speech call

- **GIVEN** a Podcast Episode that was failed while one of its chapters waited for a slot
- **WHEN** that chapter's step starts
- **THEN** it makes no speech call and adds no cost

### Requirement: Removing an inspection podcast episode keeps its Inspection Findings

An inspection podcast episode SHALL be removed like any Podcast Episode, by whoever may remove one and with the same
deletions. Its removal SHALL delete no Inspection, no Inspection Finding, and no Inspection Finding Event, and SHALL
change no Inspection Finding's status.

#### Scenario: An owner removes an inspection podcast episode

- **GIVEN** a published inspection podcast episode with six finding chapters of `open` Inspection Findings
- **WHEN** the Topic's owner removes it
- **THEN** its audio, its chapters, and its script are deleted, its row is kept as `removed` with its cost, and its
  page is not found
- **AND** the six Inspection Findings keep their statuses in the Topic's findings list, and each one's popup still
  shows its Fix Prompt to whoever passes `fixPrompt:read`

#### Scenario: The Inspection keeps its status

- **GIVEN** an Inspection that ended `succeeded` when its podcast episode published
- **WHEN** an admin removes that podcast episode
- **THEN** the Inspection's row still reads `succeeded`, with its commit SHA and its cost

### Requirement: Check drafts for unquoted copies of stored text
The script validator SHALL reject a long run of unquoted words from the stored content of the Finding’s Resource before delivery. Named sources and permitted attributed quotations SHALL remain available.

#### Scenario: A chapter repeats a passage
- **WHEN** a draft copies a passage with punctuation changes
- **THEN** the existing repair path receives the rejection and the copied draft cannot be accepted

#### Scenario: A speaker credits the source
- **WHEN** a draft uses a short attributed quotation within the existing limits
- **THEN** the overlap check permits it

#### Scenario: A rewrite spoils a previously sound chapter
- **WHEN** a final attempt copies a passage and an earlier attempt for the same segment and Finding passed all chapter checks
- **THEN** the checked earlier chapter may replace it after verification against the source
- **AND** a different segment or episode cannot supply a chapter

### Requirement: Preserve a Finding when repairing copied speech
After the ordinary drafts, the writer SHALL ask for one rewrite of only the affected chapter with the copied passage fenced as data. It SHALL retain checked speech, enforce the same quotation and copy limits on every replacement, and describe only the chapters listeners receive.

#### Scenario: One chapter copies
- **WHEN** the final draft of a two-Finding segment repeats a source passage in one chapter
- **THEN** only that chapter is requested again and its Finding identity and checks are preserved
- **AND** a successful repair leaves the other chapter unchanged

#### Scenario: The rewrite still copies
- **WHEN** there is no clean replacement
- **THEN** the writer keeps usable speech after removing offending sentences and checks the result again
- **AND** a forbidden passage never reaches recording

#### Scenario: The episode cannot keep a chapter
- **WHEN** a chapter has no usable speech or fails to record
- **THEN** the saved title and description cover the surviving chapters
- **AND** an episode without a usable chapter cannot publish

### Requirement: Ground spoken details in the Finding
The podcast script SHALL keep times, intervals and other factual details tied to the supplied material for that chapter.

#### Scenario: An event has no stated interval
- **WHEN** the Finding never states how long before an event to arrive
- **THEN** the episode gives no invented timing and keeps the supported story
