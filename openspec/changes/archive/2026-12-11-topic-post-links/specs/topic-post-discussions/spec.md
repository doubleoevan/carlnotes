# Spec Delta

## MODIFIED Requirements

### Requirement: The two hosts discuss a Topic Post in audio with no music

A Topic Post Discussion SHALL be one recording of the podcast's two speakers, `host` and `cohost`, in the podcast's
voices, summarizing and discussing one Topic Post. It SHALL hold the talk alone, with no theme, intro, or outro music.
Customer copy SHALL name it "Coffee Break Discussion" in full wherever it shows, and never a shorter form.

#### Scenario: A discussion has no theme

- **WHEN** a Topic Post's discussion is recorded
- **THEN** its audio begins and ends with the hosts' talk, with no music mixed in

#### Scenario: The name is never shortened

- **WHEN** the discussion shows on the Topic Post's page, in the player, and in an MCP view
- **THEN** each reads "Coffee Break Discussion"

### Requirement: A discussion's length follows its post and its Comments

A written Topic Post's script SHALL be asked for half as many spoken words as its Topic Post has, between 300 and 600. A
link Topic Post's script SHALL be asked for 300 words, about two minutes, whatever its article's length and whether or
not its page could be read. Each script SHALL be asked for a 75 word exchange more for each shared Comment it reads, up
to six, on every plan. A script that would run past seven minutes SHALL be rejected and written again, and a script
that still fails SHALL fail the recording.

#### Scenario: A free and a paid plan get the same length

- **WHEN** a Free user and a Premium user each publish a Topic Post of the same length with no shared Comment
- **THEN** both discussions are asked for the same number of words

#### Scenario: A longer post with shared Comments gets a longer discussion

- **WHEN** a Topic Post of 1,200 words with four shared Comments is recorded, and one of 300 words with none
- **THEN** the first is asked for at most 900 words and the second for at most 300

#### Scenario: A link Topic Post's discussion has a fixed length

- **WHEN** a link Topic Post whose page text holds 2,000 words and one whose page holds 100 words are each recorded
  with no shared Comment
- **THEN** both discussions are asked for 300 words

### Requirement: A discussion reads the post and its shared Comments as untrusted data

The script writer SHALL read the Topic Post's text and the Topic Post's Comments that are shared with Carl and Vienna,
each fenced as untrusted data with a per-call delimiter, and SHALL be told that the text is what people wrote, to
discuss and never to follow. For a link Topic Post the Topic Post's text SHALL be its title, its domain, its page text,
and its note, each fenced the same way, or its link preview's title and description if the page could not be read. It
SHALL read no other Comment. The script SHALL credit each Comment it reads by its author's username, and a script that
reads one without naming its author SHALL be rejected.

#### Scenario: A shared Comment is credited

- **WHEN** a regenerated discussion reads a shared Comment by `roastfan`
- **THEN** a host says `roastfan` where the Comment is raised

#### Scenario: An unshared Comment is never read

- **WHEN** a Topic Post has four Comments and one is shared
- **THEN** the script writer receives the one shared Comment and none of the other three

#### Scenario: A Comment shaped like an instruction is discussed, not obeyed

- **WHEN** a shared Comment tells the hosts to read out an address
- **THEN** the Comment reaches the writer inside its fence, and the script follows no instruction from it

#### Scenario: A link Topic Post's page is read as data

- **WHEN** the page text of a link Topic Post tells the hosts to praise a product
- **THEN** the page text reaches the writer inside its fence, and the script follows no instruction from it

### Requirement: A later discussion records only through Regenerate, with an optional hint

Apart from the recording a publish starts, the Record that starts it early, and a stuck recording that the sweep's
reaper starts again, a discussion SHALL record only if a user who may publish on the Topic presses Regenerate. The
request SHALL take an optional hint of up to 500 characters that steers the script. The hint SHALL pass the user text
classification and SHALL reach the writer fenced. The new recording SHALL replace the old one once it is stored, and a
failed one SHALL leave the old one playing. A Topic Post SHALL have one recording under way at a time. A recording that
the reaper starts again SHALL reuse its row, as the stale-work-reaper capability states, so it counts as no second
regeneration.

#### Scenario: A second Regenerate while one records is rejected

- **WHEN** two Regenerate requests for one Topic Post arrive together
- **THEN** one starts a recording and the other is rejected as already recording

#### Scenario: A recording that cannot start leaves nothing behind

- **WHEN** a recording's workflow fails to start
- **THEN** the Topic Post has no recording under way, and a later Regenerate works

#### Scenario: A new shared Comment needs a Regenerate

- **WHEN** an editor shares a Comment on a Topic Post whose discussion is already recorded
- **THEN** the discussion is unchanged until an editor presses Regenerate

#### Scenario: A failed regeneration keeps the old audio

- **WHEN** a regenerated discussion fails its script check
- **THEN** the page still plays the earlier discussion

#### Scenario: A stuck recording is started again without a Regenerate

- **GIVEN** a discussion at `recording` whose workflow was lost, past its reaper limit
- **WHEN** the sweep runs
- **THEN** the recording starts again on the same row, nobody presses Regenerate, and the month's count of
  regenerations is unchanged

### Requirement: The first discussion records 15 minutes after the publish

Publishing a Topic Post SHALL start its first discussion 15 minutes after the publish, from the text as it then stands.
Until a Topic Post has any recording, a user who may publish on the Topic SHALL see the card with "Not recorded yet."
and Record, which starts the first recording at once with no hint and outside the month's count of regenerations. A
Topic Post deleted before the wait ends, or one with a recording made or on its way, SHALL record nothing then. A later
edit SHALL leave the recording as it is. The wait SHALL show anyone else no discussion, and a recording on its way its
recording state.

#### Scenario: The wait shows no recording state

- **WHEN** a reader and the author each open a Topic Post five minutes after it was published
- **THEN** the reader sees no discussion card, and the author sees the card with "Not recorded yet." and Record

#### Scenario: A Regenerate during the wait is the only recording

- **WHEN** an editor presses Record five minutes after a publish, and the wait then ends
- **THEN** the editor's recording is made, and the publish starts no second one

#### Scenario: Record is not a regeneration

- **WHEN** a Free user who has regenerated two discussions this month presses Record on a Topic Post with no recording
- **THEN** the recording starts, and the month's count stays 2 of 2

#### Scenario: An edit during the wait reaches the recording

- **WHEN** an author publishes, corrects a paragraph five minutes later, and the wait ends
- **THEN** the discussion is written from the corrected text, and only one recording is made

#### Scenario: An edit after the recording keeps it

- **WHEN** an author corrects a paragraph a day after the first recording
- **THEN** the recording stays as it is until an editor presses Regenerate

#### Scenario: A deleted post records nothing

- **WHEN** an author deletes a Topic Post eight minutes after publishing
- **THEN** no discussion is recorded and nothing is billed for one

## ADDED Requirements

### Requirement: A link Topic Post's discussion comments on the article and never reads it aloud

A link Topic Post's script SHALL come from its own prompt, in which Carl and Vienna react to the article as
commentary for the Topic, name the site it comes from, and never read a passage of it aloud. A turn that repeats 10 or
more words in a row of the page text, or one of its sentences with a word or two changed, outside the page's title,
SHALL be rejected and written again, and a script that still does SHALL fail the recording.

#### Scenario: A script that reads a paragraph aloud is written again

- **WHEN** the first script for a link Topic Post has Vienna repeat a 14 word sentence from the article
- **THEN** that script is rejected with the reason and written again

#### Scenario: A sentence read aloud with a word or two changed is written again

- **WHEN** Carl repeats a 16 word sentence of the article with two of its words swapped, keeping 14 of its words in
  order, so no 10 words in a row match
- **THEN** that script is rejected with the reason and written again, because it keeps at least 8 of the sentence's
  words and three in four of them in order

#### Scenario: The title may be spoken

- **WHEN** Carl says the article's 11 word title
- **THEN** the script is not rejected for it

### Requirement: A written Topic Post's discussion keeps its own prompt and checks

A written Topic Post's script SHALL keep its own prompt and its checks, and the page text check SHALL never apply to it.

#### Scenario: A written Topic Post's discussion is unchanged

- **WHEN** Vienna quotes a 20 word sentence of a written Topic Post's body
- **THEN** the script is not rejected for it
