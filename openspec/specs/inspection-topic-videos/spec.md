# inspection-topic-videos Specification

## Purpose
The topic video of an inspection podcast episode shows the repository's architecture as diagrams and each Inspection
Finding's code as highlighted stills. Its pictures follow the narration, and it is drawn with no browser.

## Requirements

### Requirement: An inspection podcast episode gets a topic video through the existing render

After an inspection podcast episode publishes, its topic video SHALL render through the same render workflow, queue
group, attempts, and billing as any topic video. The file SHALL be an MP4 at 1280 by 720 and 24 frames a second with
H.264 video, AAC audio, and its index at the front. Its audio SHALL be the inspection podcast episode's own audio. Its
intro, sign-off, own image, captions, and fades SHALL be those of any topic video.

#### Scenario: An inspection podcast episode gets a topic video

- **WHEN** an inspection podcast episode publishes and its image step ends
- **THEN** the existing topic video render workflow renders its topic video on the `films` queue group
- **AND** once the file is stored the inspection podcast episode has a topic video

#### Scenario: The file has the size and encoding of any topic video

- **WHEN** a 50 minute inspection topic video is stored
- **THEN** it is an MP4 at 1280 by 720 and 24 frames a second with H.264 video and AAC audio
- **AND** playback starts before the whole file has arrived

#### Scenario: Chapter times match the audio

- **GIVEN** an inspection podcast episode whose chapter 3 starts at 6:12.40 in its audio
- **WHEN** a user seeks the topic video to chapter 3
- **THEN** the topic video shows chapter 3's first picture from 6:12.40, within one frame

#### Scenario: The intro and the sign-off show the topic video's own image

- **WHEN** an inspection topic video plays from its start to its end
- **THEN** its intro and its sign-off show the topic video's own image, as any topic video's do

#### Scenario: The topic video's own image is drawn as any topic video's is

- **WHEN** an inspection topic video renders for the first time
- **THEN** its own image is drawn as any topic video's own image is
- **AND** no image is drawn by a model for any of its chapters

### Requirement: Diagrams are drawn by code from the architecture read's validated graph

Every diagram in an inspection topic video SHALL be drawn from the architecture read's validated graph: its components,
which are the diagram's nodes, its edges, and its ordered list of groups. Code SHALL write the D2 text from that graph,
and the model SHALL write no diagram text. A name from the graph SHALL reach the diagram as a label alone, cut to 60
characters, and never as D2 markup.

#### Scenario: The diagram text comes from the graph

- **GIVEN** an architecture read whose graph holds three nodes, two edges, and one group
- **WHEN** the inspection podcast episode's diagrams are prepared
- **THEN** code writes D2 text that holds those three nodes, two edges, and one group, and no model call returns D2 text

#### Scenario: A name that holds D2 syntax is drawn as a label

- **GIVEN** a node whose name is `api -> db: { icon: https://example.com/x.png }`
- **WHEN** the system map is drawn
- **THEN** that whole name shows as the node's label
- **AND** the diagram gains no edge, no icon, and no import from it

#### Scenario: A long name is cut to 60 characters

- **GIVEN** a node whose name is 90 characters long
- **WHEN** the system map is drawn
- **THEN** the node's label shows the name's first 60 characters

### Requirement: A graph of over 40 nodes is drawn as its groups alone

If the architecture read's graph holds over 40 nodes, each diagram SHALL show the graph's groups and no node.

#### Scenario: A graph of 41 nodes shows its groups

- **GIVEN** an architecture read whose graph holds 41 nodes in five groups
- **WHEN** the system map is drawn
- **THEN** it shows the five groups and no node

#### Scenario: A graph of 40 nodes shows its nodes

- **GIVEN** an architecture read whose graph holds 40 nodes in five groups
- **WHEN** the system map is drawn
- **THEN** it shows the 40 nodes inside their groups

### Requirement: Diagrams render to SVG with no browser and no remote content

A diagram's D2 text SHALL be rendered to SVG and the SVG to a PNG still inside the worker, with no browser. The
renderer SHALL load no remote icon, SHALL follow no import, and SHALL make no network request. The runtime image SHALL
gain no Chromium for it.

#### Scenario: The worker draws a diagram with no browser

- **GIVEN** the runtime image, which has ffmpeg and no Chromium
- **WHEN** an inspection topic video renders
- **THEN** each diagram still is drawn from its D2 text through SVG, and no browser process starts

#### Scenario: No request leaves the worker for a diagram

- **WHEN** a diagram's D2 text is rendered
- **THEN** the renderer makes no network request, fetches no icon, and reads no imported file

### Requirement: The architecture chapter shows the system map, and the cold open shows the first finding's slice

The architecture chapter, which only an Inspection with no Inspection Finding to narrate has, SHALL show the system
map, the diagram of the nodes, edges, and groups in the architecture read's graph. Every other inspection topic video
SHALL draw no architecture chapter, and its cold open SHALL show the first finding chapter's first part, the diagram
slice with that finding's highlights lit.

#### Scenario: The opening shows the whole system

- **GIVEN** an architecture read whose graph holds an api, a worker, and a database with the edges between them, and
  an Inspection with no Inspection Finding to narrate
- **WHEN** the last node group of the architecture chapter has appeared
- **THEN** the picture is the system map with the api, the worker, the database, and their edges

#### Scenario: The cold open shows the first finding's slice

- **GIVEN** an inspection podcast episode whose first chapter is a finding chapter whose highlights name the worker
- **WHEN** the cold open plays
- **THEN** the picture is that chapter's diagram slice with the worker highlighted, and no group-by-group system map
  shows

### Requirement: A finding chapter shows its slice of the system with the problem highlighted

A finding chapter SHALL show the diagram slice for its Inspection Finding: the part of the system where the finding
sits, with the chapter's highlights lit. The highlights are the component names and the edges that the segment writer
returned with the chapter and that code checked against the architecture read, as `inspection-podcast-episodes` rules.

#### Scenario: The slice highlights the problem

- **GIVEN** a finding chapter whose highlights name the worker and the edge from the worker to the database
- **WHEN** the chapter's part on where the finding sits plays
- **THEN** the picture is the slice with the worker and that edge highlighted, and no other node or edge is highlighted

### Requirement: A code still shows the Inspection Finding's lines from the snapshot at the pinned commit SHA

A finding chapter's code still SHALL show lines of its Inspection Finding as the snapshot at the Inspection's commit
SHA holds them: the 7 lines before the finding's `focusLine`, that line, and the 7 lines after it. The window SHALL
shift to stay full inside the finding's line range, so a range of 15 lines or more always shows 15. A range of fewer
than 15 lines SHALL show whole.

#### Scenario: The code is the pinned commit's

- **GIVEN** an Inspection at commit `abc1234` and a default branch that has moved since
- **WHEN** the finding chapter's problem part plays
- **THEN** the code still shows the finding's lines as they were at `abc1234`

#### Scenario: A long line range shows 15 lines around the focus line

- **GIVEN** an Inspection Finding whose lines are 120 to 180 and whose `focusLine` is 150
- **WHEN** its code still is drawn
- **THEN** the code still shows the 15 lines 143 to 157

#### Scenario: The shown lines stay inside the finding's range

- **GIVEN** an Inspection Finding whose lines are 120 to 180 and whose `focusLine` is 120
- **WHEN** its code still is drawn
- **THEN** the window shifts to stay full, and the code still shows the 15 lines 120 to 134 and no line before 120

#### Scenario: A focus line near the range's end still shows 15 lines

- **GIVEN** an Inspection Finding whose lines are 120 to 180 and whose `focusLine` is 178
- **WHEN** its code still is drawn
- **THEN** the code still shows the 15 lines 166 to 180 and no line after 180

#### Scenario: A range of 15 lines shows whole

- **GIVEN** an Inspection Finding whose lines are 41 to 55
- **WHEN** its code still is drawn
- **THEN** the code still shows all 15 lines, whichever of them is the `focusLine`

#### Scenario: A short line range shows whole

- **GIVEN** an Inspection Finding whose lines are 41 to 49
- **WHEN** its code still is drawn
- **THEN** the code still shows all 9 lines and no line outside them

### Requirement: A code still is drawn as highlighted text in a bundled monospace font

A code still's lines SHALL be syntax highlighted in a bundled monospace font under the SIL Open Font License. They
SHALL be drawn as text alone. Each line SHALL be cut to 200 characters. If the highlighter throws or takes over 2
seconds, the lines SHALL be drawn as plain text in the same font.

#### Scenario: The code is highlighted in a monospace font

- **WHEN** a code still of TypeScript lines is drawn
- **THEN** its keywords, strings, and comments are colored apart, and every character has the same width

#### Scenario: A long line is cut to 200 characters

- **GIVEN** an Inspection Finding with a line of 600 characters
- **WHEN** its code still is drawn
- **THEN** the line shows its first 200 characters

#### Scenario: A highlighter that fails leaves plain text

- **WHEN** the highlighter throws on a code still's lines
- **THEN** the code still shows those lines in one color in the monospace font, and the render does not fail

#### Scenario: A line that holds markup is drawn as its characters

- **GIVEN** an Inspection Finding with a line that holds `<img src="https://example.com/x.png">`
- **WHEN** its code still is drawn
- **THEN** the line shows those characters, and no image is loaded

### Requirement: An inspection chapter's lower third names what its still shows

A lower third SHALL show while its still is on screen. A code still's lower third SHALL show the file path and the
shown lines, never the Inspection Finding's whole line range. A diagram still's lower third SHALL show the chapter's
title. The lower third of a still of a `fixSketch` SHALL show "Sketch" with the finding's file path.

#### Scenario: The lower third names the file and the lines

- **GIVEN** a code still of lines 41 to 55 of `src/orders/listOrders.ts`
- **WHEN** the code still is on screen
- **THEN** the lower third shows `src/orders/listOrders.ts` and lines 41 to 55

#### Scenario: The lower third names the shown lines of a long range

- **GIVEN** an Inspection Finding whose lines are 120 to 180 and a code still that shows lines 143 to 157
- **WHEN** the code still is on screen
- **THEN** the lower third shows lines 143 to 157 and not lines 120 to 180

#### Scenario: A diagram still shows the chapter's title

- **GIVEN** a finding chapter whose title is "One query for every order"
- **WHEN** its diagram slice is on screen
- **THEN** the lower third shows "One query for every order" and no file path

#### Scenario: The still of the sketch shows "Sketch" with the file path

- **GIVEN** an Inspection Finding in `src/orders/listOrders.ts` that has a `fixSketch`
- **WHEN** the still of its `fixSketch` is on screen
- **THEN** the lower third shows "Sketch" and `src/orders/listOrders.ts`

#### Scenario: The lower third stays for as long as its still does

- **GIVEN** a code still that is on screen for 90 seconds
- **WHEN** those 90 seconds play
- **THEN** its lower third shows for all of them

### Requirement: Each part's picture starts at its speech clip's start

In a finding chapter the picture SHALL change at each part's start: the diagram slice for where the Inspection Finding
sits, the code still for the problem, and the fix's crossfade for the fix. Each start SHALL be the start of that
part's speech clip in the audio. An inspection chapter SHALL NOT use the seeded cuts of a Scan's chapter, and its
cuts SHALL NOT be moved to a caption break.

#### Scenario: Three parts, three pictures

- **GIVEN** a finding chapter that starts at 12:00.0 in the audio and whose three speech clips last 40.5, 89.5, and
  60.0 seconds, so its parts start at 12:00.0, 12:40.5, and 14:10.0
- **WHEN** the topic video plays through the chapter
- **THEN** the diagram slice shows from 12:00.0, the code still from 12:40.5, and the fix's crossfade starts at 14:10.0

#### Scenario: A long part holds its picture

- **GIVEN** a problem part whose speech clip lasts two minutes
- **WHEN** that part plays
- **THEN** the code still stays on screen for the part, and no cut is made on a seeded 5 to 8 second interval

#### Scenario: A part's cut is not moved to a caption break

- **GIVEN** a finding chapter whose problem part's speech clip starts at 12:40.5 in the audio, in the middle of a
  caption
- **WHEN** the topic video plays through the chapter
- **THEN** the code still shows from 12:40.5, and the cut is not moved to the caption's start or end

### Requirement: Motion shows only where the narration describes motion

A picture whose narration describes structure SHALL be one still that does not zoom, pan, or move. Apart from the host
illustration with its steam, an inspection chapter SHALL show motion only for the system map's node groups as they
appear, a request flow, a repeated call, and the fix.

#### Scenario: Structure stays static

- **GIVEN** a finding chapter whose motion is `none`
- **WHEN** its diagram slice shows
- **THEN** the slice is one still with no zoom, no pan, and no moving part

#### Scenario: A code still does not move

- **WHEN** a code still is on screen for 90 seconds
- **THEN** it does not zoom or pan in that time

### Requirement: The system map's node groups appear in the graph's order through the chapter's first clip

The architecture chapter's system map SHALL show as one still for each node group, in the order the graph lists the
groups, which is the order the script is told to name them in. The stills SHALL start at an even split of the
architecture chapter's first speech clip. Each still SHALL add its group's nodes to the ones already shown, and the
stills SHALL be joined by the crossfade that joins any two shots.

#### Scenario: Three node groups appear at an even split

- **GIVEN** a graph that lists three node groups in the order api, workers, data stores
- **AND** an architecture chapter whose first speech clip starts at 0:30.0 in the audio and lasts 90 seconds
- **WHEN** the chapter plays
- **THEN** the first still shows the api group's nodes from 0:30.0, the second adds the workers' from 1:00.0, and the
  third adds the data stores' from 1:30.0
- **AND** each still crossfades into the next

#### Scenario: The order is the graph's

- **GIVEN** a graph that lists the data stores group before the api group
- **WHEN** the architecture chapter plays
- **THEN** the data stores group's nodes show first, whatever the order of the turns in the script

### Requirement: A node in no group appears with the first group and an edge once both its ends have

In the architecture chapter's system map a node that the graph puts in no group SHALL appear with the first node group.
An edge SHALL appear in the first still that shows both of its ends, and never before.

#### Scenario: A node in no group shows from the first still

- **GIVEN** a graph that lists the groups api and data stores, and a queue node in no group
- **WHEN** the architecture chapter's first still shows
- **THEN** it shows the api group's nodes and the queue node

#### Scenario: An edge waits for both of its ends

- **GIVEN** a graph that lists the api group before the data stores group, with an edge from the api to the database
- **WHEN** the architecture chapter plays
- **THEN** the first still shows the api with no edge to the database
- **AND** the second still, which adds the database, shows that edge

#### Scenario: An edge inside one group shows with its group

- **GIVEN** a workers group with an edge between two of its nodes
- **WHEN** the still that adds the workers group shows
- **THEN** it shows that edge

### Requirement: A request flow moves a dot along the edges

If a finding chapter's motion is `flow`, the diagram SHALL show a dot that moves along the chapter's highlighted edges
in their order, on points sampled from each edge's path in the SVG. If an edge's path cannot be read, the highlighted
edges SHALL light in order in place of the dot. The motion is the one the segment writer returned with the chapter, as
`inspection-podcast-episodes` rules.

#### Scenario: A dot follows the request

- **GIVEN** a finding chapter whose motion is `flow` and whose highlighted edges go from the api to the worker and from
  the worker to the database
- **WHEN** the narration describes the request
- **THEN** a dot moves along the edge from the api to the worker and then along the edge from the worker to the database

#### Scenario: An edge with no readable path lights instead

- **GIVEN** a finding chapter whose motion is `flow` and one of whose highlighted edges has no path that can be read
  from the SVG
- **WHEN** the narration describes the request
- **THEN** the highlighted edges light one after another in their order, and no dot shows

### Requirement: A repeated call pulses the chapter's highlights

If a finding chapter's motion is `repeat`, the diagram SHALL pulse the chapter's highlights: the picture SHALL blend
between the plain still and the highlighted still over time, and nothing else in the picture SHALL move.

#### Scenario: One query for each order pulses the edge

- **GIVEN** a finding chapter about a query made once for each order in a loop, whose motion is `repeat` and whose
  highlights name the edge from the worker to the database
- **WHEN** the narration describes the repeated query
- **THEN** the edge from the worker to the database goes from plain to highlighted and back, again and again
- **AND** the nodes and the other edges stay as they are

### Requirement: The fix crossfades from the code still to the sketch

If a finding chapter's Inspection Finding has a `fixSketch`, its fix part SHALL crossfade from the code still to a
still of the `fixSketch`, over the 10 frames that join any two shots. The still of the `fixSketch` SHALL be drawn as a
code still is, as text alone, and SHALL be labelled "Sketch". If the finding has no `fixSketch`, the fix part SHALL
crossfade from the highlighted diagram slice to the plain one.

#### Scenario: The fix part crossfades to the sketch

- **GIVEN** a finding chapter whose Inspection Finding has a `fixSketch` of 9 lines and whose fix part's speech clip
  starts at 14:10.0 in the audio
- **WHEN** the topic video plays from 14:10.0
- **THEN** the code still crossfades over 10 frames to a still of those 9 lines labelled "Sketch"
- **AND** the still of the `fixSketch` does not zoom or pan

#### Scenario: A finding with no sketch goes from the highlighted slice to the plain one

- **GIVEN** a finding chapter whose Inspection Finding has no `fixSketch`
- **WHEN** its fix part plays
- **THEN** the highlighted diagram slice crossfades over 10 frames to the same slice with nothing highlighted
- **AND** no still labelled "Sketch" shows

#### Scenario: The sketch is drawn as its characters

- **GIVEN** a `fixSketch` with a line that holds `<img src="https://example.com/x.png">`
- **WHEN** its still is drawn
- **THEN** the line shows those characters, and no image is loaded

### Requirement: A failed motion step leaves the static still

If any step that draws motion for an inspection chapter fails, the chapter SHALL show the static still for that
picture. A failed motion step SHALL NOT fail the render.

#### Scenario: A failed dot overlay leaves the slice

- **WHEN** the step that moves the dot along a flow's edges fails
- **THEN** the chapter shows its diagram slice as a static still, and the topic video still becomes ready

#### Scenario: A failed blend leaves the slice static

- **WHEN** the step that pulses a repeated call's edge fails
- **THEN** the chapter shows a static still of its slice, and the render goes on to the next chapter

### Requirement: A still that fails to draw is replaced by the host illustration with its steam

If a diagram still or a code still fails to draw, a still of a `fixSketch` among them, the chapter SHALL show the host
illustration with its steam in that picture's place. A still that fails to draw SHALL NOT fail the render.

#### Scenario: A code still fails to draw

- **WHEN** the code still of a finding chapter fails to draw
- **THEN** the chapter's problem part shows the host illustration with its steam rising, and the topic video still
  becomes ready

#### Scenario: A diagram fails to draw

- **WHEN** the renderer returns no SVG for a finding chapter's diagram slice
- **THEN** the part on where the finding sits shows the host illustration with its steam rising, and the render goes
  on to the next part

#### Scenario: The still of a sketch fails to draw

- **WHEN** the still of a finding chapter's `fixSketch` fails to draw
- **THEN** the fix part shows the host illustration with its steam rising, and the render does not fail

### Requirement: The host illustration with its steam ends each chapter

The last 3 seconds of each chapter of an inspection topic video SHALL show the host illustration with its steam
rising, as the host illustration shows in any topic video. A chapter's time runs to the next chapter's first turn with
no theme cue between them, so the steam SHALL show under the chapter's last 3 seconds of speech.

#### Scenario: Steam ends a chapter as the next one starts

- **GIVEN** an inspection topic video whose chapter 2's last turn ends at 15:08.5 in the audio, where chapter 3's first
  turn starts
- **WHEN** the topic video passes from chapter 2 to chapter 3
- **THEN** the host illustration with its steam rising shows from 15:05.5 to 15:08.5, and chapter 3's first picture
  follows

#### Scenario: The last chapter ends on the steam too

- **WHEN** the last finding chapter ends
- **THEN** its last 3 seconds are the host illustration with its steam rising, and the sign-off follows

### Requirement: The opening and closing theme cues play under the intro and the sign-off

The opening theme cue of an inspection podcast episode SHALL play under the topic video's intro and the closing theme
cue under its sign-off. Both SHALL show the topic video's own image, as any topic video's intro and sign-off do.

#### Scenario: The opening cue plays under the intro

- **WHEN** an inspection topic video plays the 6 second opening theme cue
- **THEN** the picture is the topic video's intro with its own image, and no diagram or code still shows

#### Scenario: The closing cue plays under the sign-off

- **WHEN** an inspection topic video plays the 8 second closing theme cue
- **THEN** the picture is the topic video's sign-off with its own image

### Requirement: An inspection chapter fetches no Resource Images and draws no generated image

The render of an inspection chapter SHALL fetch no Resource Images and SHALL draw no generated image. An inspection
chapter SHALL add no image cost to the topic video's cost. The topic video's own image SHALL be drawn as any topic
video's is.

#### Scenario: A long chapter draws nothing

- **GIVEN** a finding chapter of five minutes
- **WHEN** its topic video renders
- **THEN** no generated image is drawn for the chapter, and no image call is billed to the Topic's owner for it

#### Scenario: No Resource Images are fetched

- **WHEN** an inspection topic video renders
- **THEN** no Resource Image is fetched or stored for any of its chapters

### Requirement: The diagram text, the highlights, the code lines, and each sketch are stored at publish

The D2 text of every diagram still, each chapter's highlights, the lines of every code still, and each `fixSketch`
SHALL be stored in `episodes.inspection_visuals`, a jsonb column, when the inspection podcast episode publishes. No
route SHALL return that column. A render, a re-render, and a rebuild SHALL draw the inspection chapters from that
stored text alone. They SHALL make no model call for an inspection chapter and SHALL read no snapshot.

#### Scenario: Publishing stores what the stills are drawn from

- **WHEN** an inspection podcast episode with two finding chapters publishes
- **THEN** its `episodes.inspection_visuals` holds the D2 text of each diagram still, each chapter's highlights, the
  lines of both code stills, and each `fixSketch`

#### Scenario: No route returns the stored text

- **WHEN** any route returns an inspection podcast episode
- **THEN** its response holds no value from `episodes.inspection_visuals`

#### Scenario: A render makes no model call for its chapters

- **WHEN** an inspection topic video's chapters render
- **THEN** no model is called for a diagram, a code still, a motion step, or a picture's place in a chapter

#### Scenario: A rebuild after the snapshot is deleted

- **GIVEN** an inspection topic video whose snapshot was deleted 90 days after it was written
- **WHEN** a rebuild encodes the chapters again
- **THEN** the chapters show the same diagrams and the same code stills, drawn from the stored text

#### Scenario: The sketch is drawn from the lines stored at publish

- **GIVEN** an inspection podcast episode that published with a finding chapter whose `fixSketch` holds 9 lines
- **WHEN** a re-render draws that chapter's fix part
- **THEN** the still labelled "Sketch" shows those 9 lines from `episodes.inspection_visuals`

#### Scenario: A second attempt draws the same pictures

- **GIVEN** a render whose first attempt failed after it drew two chapters
- **WHEN** the second attempt starts
- **THEN** it draws every chapter from the stored D2 text, highlights, code lines, and `fixSketch` lines, and it reads
  no snapshot

### Requirement: Chapter markers are embedded in the inspection topic video's file

An inspection topic video's file SHALL hold one chapter marker for each chapter of its inspection podcast episode, with
the chapter's title and the start and end that the chapter has in the audio. A rebuilt file SHALL hold the same
markers.

#### Scenario: The file lists its chapters

- **GIVEN** an inspection podcast episode with six finding chapters
- **WHEN** `ffprobe -show_chapters` reads its topic video's file
- **THEN** it lists six chapters, each with its title and the start and end that the audio file's markers hold

#### Scenario: A rebuild keeps the markers

- **GIVEN** a ready inspection topic video whose file holds six chapter markers
- **WHEN** a changed image rebuilds its intro and sign-off
- **THEN** the rebuilt file holds the same six markers

### Requirement: An inspection topic video plays on web and mobile like any topic video

An inspection topic video SHALL play in the shared topic video player wherever any topic video plays, on web and
mobile: in the card on its podcast episode page, and from its card in the topic video section of the inspection Topic's
page. It SHALL have the controls, captions, and chapter seeks of any topic video.

#### Scenario: A user plays the topic video on the web

- **WHEN** a user who may view an inspection Topic opens its inspection podcast episode's page and presses play
- **THEN** the topic video plays in the same player as a Scan's topic video, with captions on

#### Scenario: A user plays the topic video in the mobile app

- **WHEN** a user opens the same inspection podcast episode in the mobile app and presses play
- **THEN** the topic video plays in the app's topic video player, and a chapter's button starts it at that chapter

#### Scenario: The inspection Topic's page plays it from its card

- **GIVEN** an inspection Topic with one ready topic video
- **WHEN** a user who may view the Topic presses the play button of its card in the topic video section
- **THEN** the dialog on web, or the sheet on mobile, opens and plays the topic video

### Requirement: No url serves a diagram still or a code still

A diagram still and a code still SHALL show inside the topic video's file alone. A still SHALL never be a link, and no
url SHALL serve a still or a code still's stored lines. On the web the seek bar tooltip of an inspection chapter SHALL
show the podcast card. The topic video's file SHALL be served through the Topic's access check as any topic video's
file is.

#### Scenario: No address serves a still

- **WHEN** a visitor requests a diagram still, a code still, or a code still's stored lines by any address
- **THEN** no route returns them

#### Scenario: The seek bar tooltip shows the podcast card

- **WHEN** a user on the web hovers a finding chapter's segment of an inspection topic video's seek bar
- **THEN** the tooltip shows the chapter's title over the podcast card, and no request is made for a still

#### Scenario: A still is not a link

- **WHEN** a user presses a code still while an inspection topic video plays
- **THEN** the press does what it does on any topic video, and no page on GitHub opens

#### Scenario: A non-member cannot play a private inspection Topic's topic video

- **GIVEN** an inspection Topic that is private
- **WHEN** a non-member requests its topic video's file
- **THEN** the request is refused as it is for any private Topic's topic video

### Requirement: A Scan's topic video is unchanged

The topic video of a Scan's Podcast Episode SHALL render as it did before this capability: its chapters keep their
images, their seeded cuts, and their moves, and its file gains no chapter markers. This capability SHALL add no render
version, so no ready topic video is rendered again because of it.

#### Scenario: A Scan's chapter keeps its montage

- **WHEN** a Scan's Podcast Episode publishes after this capability ships
- **THEN** each chapter of its topic video shows its Resource's images, its generated images, and the podcast card in
  seeded cuts, as before

#### Scenario: The backfill renders no ready topic video again

- **GIVEN** ready topic videos rendered before this capability shipped
- **WHEN** the worker boots after the deploy
- **THEN** the backfill lists none of them for a re-render because of this capability

### Requirement: The topic video pause and the render's failure handling apply to an inspection topic video

While the pause on new topic videos is on, a newly published inspection podcast episode SHALL start no topic video. A
render that stalls, is cancelled, or fails SHALL be tried again and marked failed by the rules of any topic video. A
render that fails for good SHALL leave the inspection podcast episode and its audio unchanged.

#### Scenario: A podcast episode that publishes under the pause starts no topic video

- **GIVEN** the pause on new topic videos is on
- **WHEN** an inspection podcast episode publishes
- **THEN** it plays as audio, and no topic video row or render is started for it
- **AND** its Inspection's status is the one that `repository-inspections` rules

#### Scenario: A render under way finishes

- **GIVEN** an inspection topic video that is rendering
- **WHEN** an admin turns the pause on
- **THEN** that topic video still becomes ready

#### Scenario: A deploy does not use up an attempt

- **WHEN** a worker shutdown cancels an inspection topic video's render attempt
- **THEN** the render is scheduled again, and it still has three attempts

#### Scenario: A failed render leaves the audio

- **WHEN** an inspection topic video's first render fails its third attempt
- **THEN** the topic video is marked failed, and the inspection podcast episode plays as audio with no topic video
  section
- **AND** its chapters, its Inspection Findings, and its transcript show as before

### Requirement: The film uses the same publication rights as its episode

Every published Tech Stack episode SHALL use the existing film workflow and pause rules. Derive diagrams, stills, captions, chapter links and metadata only from evidence cleared for that publication. Replace unsafe visuals with the host illustration.

#### Scenario: A chapter without a publishable source location

- **WHEN** a published chapter has no permitted source location
- **THEN** use the host illustration and omit the location from frames, captions, metadata, links and cached versions
