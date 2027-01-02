# topic-video-rendering Specification

## Purpose
A published Podcast Episode also renders as a film from its own audio, chapters, transcript, and images, with an image
of its own for its intro, sign-off, and poster, stored in parts so a changed image rebuilds only the intro and the
sign-off.

## Requirements

### Requirement: A newly published Podcast Episode renders a film after its image

After a Podcast Episode publishes and its image step ends, drawn or not, the worker SHALL render its film. The render
SHALL make no model call but the draws of the film's own image and of its chapters' imagined images. Of the Podcast
Episodes published before this capability shipped, only each Topic's latest SHALL get a film, through the backfill.
The recording SHALL NOT wait for the film. A Podcast Episode SHALL show a film only once its render has finished.

#### Scenario: A new Podcast Episode gets a film

- **WHEN** a Podcast Episode publishes and its image is drawn
- **THEN** its film renders, and once it is stored the Podcast Episode has a film

#### Scenario: An older Podcast Episode gets none

- **GIVEN** a Topic with two Podcast Episodes published before films shipped
- **WHEN** the backfill has run and any user opens the Topic or the older Podcast Episode's page
- **THEN** the older Podcast Episode has no film, and no render is started for it

#### Scenario: The recording ends before the film

- **WHEN** a Podcast Episode publishes
- **THEN** the recording finishes without waiting for the film's render

### Requirement: The backfill gives each Topic's latest Podcast Episode a film

One backfill workflow under a fixed id SHALL render a film for each Topic's latest published Podcast Episode that has no
film row. It SHALL also render once more each first render that failed and was never started again, and SHALL give no
other Podcast Episode its first film. It SHALL include ready films due solely for animation only when an operator has
enabled the upgrade and selected those films. A second start SHALL join the one running. It SHALL list public Topics
first, then private and team Topics, a page at a time. A worker that hosts the film Workers SHALL start it on boot in
every environment, unless the backfill concurrency is 0, and `bun run films:backfill` SHALL start or join it by hand.
Each backfill render SHALL run as a child workflow under the film's own workflow id, so Temporal rejects a second render
of a film whose render is queued or running, and the backfill SHALL count a rejected render as skipped. A backfill that
was running before this rule shipped SHALL finish its page as it began.

#### Scenario: Starting the backfill

- **WHEN** the backfill starts automatically or by hand
- **THEN** it lists public Topics first, then private and team Topics, a page at a time

#### Scenario: Only the latest Podcast Episode is backfilled

- **GIVEN** a Topic whose two Podcast Episodes were published before films shipped, neither with a film
- **WHEN** the worker boots
- **THEN** the backfill renders a film for the later Podcast Episode only

#### Scenario: A second boot finds nothing

- **GIVEN** a backfill that ended with every Topic's latest Podcast Episode rendered or skipped, every failed first
  render already rendered once more, and every film at the current render version
- **WHEN** the worker boots again
- **THEN** the backfill lists no Podcast Episode and ends with zero counts

#### Scenario: A second start joins the running backfill

- **GIVEN** the backfill running after a boot
- **WHEN** an operator runs `bun run films:backfill`
- **THEN** the script waits for the running backfill and prints its counts

#### Scenario: A film whose render is already queued is not rendered twice

- **GIVEN** a Podcast Episode whose film's workflow is queued or running
- **WHEN** the backfill starts a render for the same film
- **THEN** Temporal rejects the start, the backfill counts the film as skipped, and one render writes the film's files

### Requirement: The backfill runs apart, bills nobody, and never loops

The backfill SHALL run on its own task queue at a concurrency of 1 by default, raised by a setting, so it never takes
slots from scans, recordings, or new films. A concurrency of 0 SHALL be accepted: the worker then starts no backfill and
hosts no backfill Worker, and a backfill already running waits on its queue until a Worker polls it again. Before each
render the backfill SHALL wait while the new films' queue has a backlog. A Podcast Episode it cannot render SHALL be
skipped and logged, and one whose render fails SHALL be marked failed. A skipped one SHALL NOT be listed again. A first
render that failed SHALL be listed once more, by a row that is failed and was never started again, and never after that.
A backfilled film SHALL count against no user's plan, and the platform's cost of it SHALL be recorded in the `spends`
table. The backfill SHALL log its counts so far, the films left across every Topic, and its estimated cost of the films
left, at its start and after each batch of renders. It SHALL return and log its counts at its end.

#### Scenario: An unrenderable Podcast Episode is skipped once

- **GIVEN** a Topic's latest Podcast Episode with no chapters
- **WHEN** the backfill reaches it
- **THEN** it is counted as skipped, a warning names it, it has no film, and the next run does not list it

#### Scenario: The backfill reports what it did

- **WHEN** the backfill ends
- **THEN** it returns and logs how many films it rendered, skipped, and failed, how many generated images it drew, the
  total render time, and the stored bytes

#### Scenario: A backfilled film bills nobody

- **WHEN** the backfill renders a film for an owner past the podcast episode spend cutoff
- **THEN** the film renders, its row's cost is zero, and the platform's cost of the render is recorded in `spends` rows
  with no user

#### Scenario: The backfill logs its progress

- **GIVEN** a backfill with 78 films to re-render
- **WHEN** it finishes its twelfth
- **THEN** the worker's log has a line with the counts so far, the 66 films left, and the estimated cost of the 66

#### Scenario: A concurrency of 0 starts no backfill

- **WHEN** a worker boots with the backfill concurrency at 0
- **THEN** no backfill starts, no Worker polls the backfill's queue, and a new Podcast Episode's film still renders

#### Scenario: The films left count every Topic

- **GIVEN** 250 Topics whose latest Podcast Episode has no film, and 40 ready films below the current render version
- **WHEN** the backfill logs its progress after its first batch
- **THEN** the films left are counted across all 250 Topics and the 40 films, not across the current page of 100

#### Scenario: A failed first render is listed once more

- **GIVEN** a first render that failed its third attempt and was never started again
- **WHEN** the backfill next lists its work
- **THEN** the film is listed and rendered once more, and a second failure leaves it out of every later run

### Requirement: The film is 720p H.264 with the Podcast Episode's own audio

The film SHALL be an MP4 at 1280 by 720 and 24 frames a second, H.264 video and AAC audio, with its index at the front
of the file so playback starts before the download ends. Its audio SHALL be the Podcast Episode's audio, so every
chapter starts at the same second in the film as in the audio, to within one frame.

#### Scenario: Chapter times match the audio

- **GIVEN** a Podcast Episode whose chapter 3 starts at 6:12.40 in its audio
- **WHEN** a viewer seeks the film to chapter 3
- **THEN** the film shows chapter 3's image from 6:12.40, within one frame

#### Scenario: The film plays before it fully loads

- **WHEN** a viewer starts a 30-minute film on a slow connection
- **THEN** playback begins before the whole file has arrived

### Requirement: The intro and the sign-off show the film's image

The film's intro SHALL run from its start to the first chapter's start. It SHALL open on the film's own image, or the
image that the Podcast Episode shows if the film has none, cut through the first image of each chapter in chapter
order, each image once, and return to the film's image for its last shot if it has three shots or more.

#### Scenario: The film reaches its final chapter boundary

- **WHEN** the final chapter ends
- **THEN** the sign-off SHALL run from the last chapter's end to the film's end, cut through the same chapter images, and end on the film's
image. Their shots SHALL be cut as a chapter's montage is. If fewer than two chapter images remain, the podcast card
SHALL take turns with them, unless the film's image is the podcast card. An intro or a sign-off with no chapter image
SHALL show the film's image in every shot. The intro's lower third SHALL show the Podcast Episode's title and details
line, and the sign-off's SHALL show "Coffee Break podcast with Carl and Vienna" and "Carl and Vienna are AI hosts".
Each SHALL fade in and stay until its part ends.

#### Scenario: The intro names the Podcast Episode

- **WHEN** a viewer plays a film from the start
- **THEN** the film's image shows with the Podcast Episode's title, which stays on screen until the first chapter
  starts

#### Scenario: The sign-off says the voices are AI

- **WHEN** the film passes the last chapter's end
- **THEN** "Carl and Vienna are AI hosts" shows until the film ends, and the film's image is the last shot

#### Scenario: The intro cuts through the chapters

- **GIVEN** a film of four chapters whose first images are a photo, a chart, the photo again, and a generated image
- **WHEN** its 30-second intro plays
- **THEN** it opens on the film's image, cuts to the photo, the chart, and the generated image in that order, and
  returns to the film's image

#### Scenario: A film with no chapter image stays on its image

- **GIVEN** a film that shows the podcast card as its image, and whose chapters have no image but the podcast card
- **WHEN** its intro plays
- **THEN** every shot shows the podcast card

### Requirement: Each film gets its own cinematic image

The first time a film renders, before its intro and sign-off, the worker SHALL draw the film's own image: 16:9 at 2752
by 1536, full frame with no paper edge or border, in film lighting and the app's palette, painted to every edge with no
dark band along the bottom. The lower third's espresso plate SHALL keep the title readable over any image.

#### Scenario: The worker prepares the poster

- **WHEN** the worker draws the film image
- **THEN** the topic image's scene writer SHALL write its scene, and an image model that draws at that size SHALL draw it from a film house
style prompt. It SHALL be stored under the film's folder as that original and as a 1280 by 720 copy, which the poster
shows, and in the `page`, `list`, and `thumbnail` sizes, which a smaller frame loads in its place. Its cost SHALL add
to the film's cost.

#### Scenario: A new film opens on its own image

- **WHEN** a Podcast Episode's film renders for the first time
- **THEN** a wide image is drawn from the Podcast Episode's title, description, and chapter titles, and the intro, the
  sign-off, and the poster show it

#### Scenario: The image fills the frame

- **WHEN** the film's image is drawn
- **THEN** its original is 2752 by 1536, its poster copy is 1280 by 720, neither has a border, and the house style asks
  for a scene painted to the bottom edge with no dark band, curtain, or empty shadow along it

#### Scenario: A second attempt draws no second image

- **GIVEN** a render whose first attempt drew the film's image and then failed
- **WHEN** the render's second attempt runs
- **THEN** it reuses the stored image and makes no image call

#### Scenario: An existing film keeps its image

- **GIVEN** a film whose own image was stored at 1280 by 720 before this size shipped
- **WHEN** the film re-renders
- **THEN** its intro and sign-off show that image, and no image is drawn

### Requirement: A failed image draw never fails the film

Until the film's own image is drawn, and if the draw fails, the film's intro, sign-off, and poster SHALL show the image
that the Podcast Episode shows, its own or its Topic's. A failed draw SHALL be reported and SHALL NOT fail the film's
render. A film left without its own image SHALL get one from an editor's regeneration or upload.

#### Scenario: A rejected draw leaves the podcast episode image

- **WHEN** the image model rejects the film's image
- **THEN** the film renders with the podcast episode image in its intro and sign-off, and the failure is reported

#### Scenario: A spent budget still renders the film

- **GIVEN** an owner whose model budget is spent
- **WHEN** their Podcast Episode's film renders
- **THEN** the film renders with the podcast episode image, and no image cost is added

### Requirement: An editor regenerates or uploads a film's image

A user who may edit a Podcast Episode's image, and an admin, SHALL be able to regenerate its film's image from an
optional image prompt, and to upload a jpeg, png, or webp up to the image upload limit, center-cropped to 16:9 at the
film's frame size, with the origin `uploaded`. A regeneration SHALL count against the user's monthly image regeneration
limit, the one the Topic, Podcast Episode, and Topic Post images share. An upload SHALL NOT count.

#### Scenario: A regeneration counts against the shared limit

- **GIVEN** an editor on a plan of 15 regenerations who has used 14 on Topic images
- **WHEN** they regenerate a film's image
- **THEN** the render starts, the count reads 15 of 15, and a further regeneration of any image is rejected

#### Scenario: An upload is cropped to the frame

- **WHEN** an editor uploads a tall PNG as a film's image
- **THEN** its center is stored at 1280 by 720 with the origin `uploaded`, its three sizes are derived from it, and the
  month's count does not change

#### Scenario: Someone who may not edit is turned away

- **WHEN** a follower who may not edit the Topic sends a regeneration or an upload for one of its films
- **THEN** the api responds 404, and nothing is drawn or stored

#### Scenario: A Podcast Episode with no film has no film image

- **WHEN** an editor sends a regeneration for a Podcast Episode whose film is not ready
- **THEN** the api responds 404

### Requirement: A film's image keeps the film frame after an image prompt

A film's image drawn from an editor's image prompt SHALL still be drawn in the film house style: the image prompt is
the scene, and the film house style follows it. The image of a Topic, a Podcast Episode, and a Topic Post is drawn
from an image prompt alone.

#### Scenario: An image prompt still fills the frame

- **WHEN** an editor regenerates a film's image with the image prompt "a foggy morning over a bridge"
- **THEN** the image model is sent that scene followed by the film house style, and the image has no paper edge and no
  dark band along the bottom

### Requirement: Each chapter shows its Finding's image with a lower third

Each chapter that narrates a Scan's Finding SHALL show a montage of its images: its Resource's images, then its
generated images, then the Carl and Vienna podcast card. A chapter with an unsafe Resource SHALL never show the
Resource's images. Each shot SHALL move through its time on screen. An image that is small or not 16:9 SHALL sit over a
blurred fill of itself. A lower third SHALL show the chapter's title and its source's domain for the chapter's first 8
seconds, across whatever cuts those seconds hold. A chapter of an inspection podcast episode has no Resource and SHALL
follow `inspection-topic-videos` instead, for its pictures and for its lower third.

#### Scenario: A Finding's image fills its chapter

- **WHEN** the film reaches a chapter whose Resource has a 16:9 image at least 1280 pixels wide
- **THEN** that image covers the frame and moves in each of its shots, and the chapter's other images show between
  them

#### Scenario: A square image sits over its blur

- **WHEN** a chapter's Resource has a square image
- **THEN** in each of its shots the image is centered whole over a blurred fill of itself

#### Scenario: An unsafe Resource shows the podcast card

- **WHEN** a chapter narrates a Finding whose Resource is unsafe
- **THEN** the chapter shows the Carl and Vienna podcast card and the film's own image in turn, and never the
  Resource's image

#### Scenario: The lower third names the source

- **WHEN** a chapter about an article on example.com starts
- **THEN** a lower third shows the chapter's title and "example.com", keeps its place through the chapter's first cut,
  and fades by the chapter's eighth second

#### Scenario: An inspection chapter shows no montage

- **WHEN** a topic video reaches a chapter of an inspection podcast episode
- **THEN** the chapter shows the pictures and the lower third that `inspection-topic-videos` names
- **AND** no Resource Image is fetched for it

### Requirement: An imagined image is drawn from the Finding's public words alone

An imagined image SHALL be drawn by the film image's scene writer, house style prompt, and image model, at the film's
frame size. Its scene SHALL be written from the Finding's title and public relevance explanation alone, fenced as
untrusted text, and never from a private annotation, a Personal sources item or summary, a Note, or a Comment. A drawn
image SHALL pass the image moderation that an uploaded image passes before it is stored under the key that the api
serves, or shown. Before the check, the image SHALL be stored under a key that the api never serves, so a retry checks
the stored image and draws nothing. A rejection SHALL be remembered, so no later attempt or render in the same film
house style draws that image again.

#### Scenario: Only public words reach the scene writer

- **GIVEN** a Finding with a private annotation from a sender's Personal sources
- **WHEN** an imagined image is drawn for its chapter
- **THEN** the scene writer is sent the Finding's title and public relevance explanation, and nothing else of the Topic

#### Scenario: A flagged image is never shown

- **WHEN** the image moderation flags a drawn image, cannot read it, or fails
- **THEN** the image is never stored under the key that the api serves, and the chapter shows the podcast card

#### Scenario: A skipped check lets the image through

- **GIVEN** an environment with no moderation key
- **WHEN** an imagined image is drawn
- **THEN** the image is stored and shown, as an uploaded image is there

#### Scenario: A rejected image is drawn once

- **GIVEN** a chapter's generated image that the image moderation flagged in a film's first render attempt
- **WHEN** the render's next attempt and a later re-render in the same style reach that image
- **THEN** neither draws it again, and the chapter shows the podcast card

#### Scenario: An image whose check could not run is checked again

- **GIVEN** a drawn image whose moderation call failed
- **WHEN** the render's next attempt reaches it
- **THEN** the stored image is checked again with no new draw, and it is shown once it passes

### Requirement: An imagined image bills like the film and never blocks it

A draw SHALL bill the Topic owner's key and add its cost to the film's cost, and the backfill's draws SHALL bill the
platform. A draw SHALL NOT check the owner's spend cutoff. If the owner's budget is spent, a draw fails, or a drawn
image does not pass the image moderation, the chapter SHALL go on with the images it has, and the render SHALL go on.

#### Scenario: The render is interrupted or retried

- **WHEN** a render is stopped or attempted again
- **THEN** a render that is stopped SHALL start no further draw. A generated image SHALL be stored in the film's folder. A render's
second attempt and a re-render SHALL reuse a stored image drawn in the current film house style, and it SHALL be
deleted with the film. A re-render SHALL draw again the images a chapter has in an older style, and once the film is
saved it SHALL delete them. Until then the api SHALL serve a chapter's image in the older style.

#### Scenario: A draw is billed to the owner

- **WHEN** a film renders for a Topic owner's Podcast Episode and draws two generated images
- **THEN** both draws run on the owner's key, and the film's cost includes both

#### Scenario: A spent budget leaves the podcast card

- **GIVEN** an owner whose model budget is spent
- **WHEN** their Podcast Episode's film renders
- **THEN** each chapter with no Resource Image shows the podcast card and the image the intro shows in turn, and the
  film renders

#### Scenario: A failed draw never fails the film

- **WHEN** the image model rejects one of a chapter's generated images
- **THEN** that chapter shows its other images, the failure is reported, and the film renders

#### Scenario: A second attempt reuses the stored image

- **GIVEN** a render whose first attempt drew and stored a chapter's generated image and then failed
- **WHEN** the render's second attempt runs
- **THEN** it shows the stored image and makes no image call for that chapter

#### Scenario: The backfill bills the platform

- **WHEN** the backfill renders a film with a long chapter that lacks images
- **THEN** the generated images are drawn on the platform's key, and the film's cost does not rise

#### Scenario: An owner past the spend cutoff gets every generated image

- **GIVEN** an owner who passed the podcast episode spend cutoff while their Podcast Episode recorded
- **WHEN** its film renders with chapters that lack images
- **THEN** every generated image the chapters need is drawn on the owner's key, and the film's cost includes them

#### Scenario: A re-render draws again the images of an older style

- **GIVEN** a ready film whose chapter has two generated images drawn in an older film house style
- **WHEN** the film renders again
- **THEN** the chapter's images are drawn again in the current style, and once the film is saved the two older images
  are deleted

### Requirement: The film fades through espresso between parts and chapters

Each chapter, the intro, and the sign-off SHALL fade in from espresso over their first 0.3 seconds and fade out to
espresso over their last 0.3 seconds. A segment shorter than both fades SHALL split its length between them. The audio
SHALL NOT fade at these points.

#### Scenario: A chapter change dips to espresso

- **WHEN** the film passes from chapter 2 to chapter 3
- **THEN** the picture dips to espresso and back in a little over half a second while the hosts keep talking without
  a break

### Requirement: A render that stalls or is cancelled stops and is tried again

A render SHALL get three attempts of at most four hours each before its film is marked failed, or before a re-render is
recorded as failed at its render version. An attempt that a worker shutdown cancelled SHALL NOT count as one of the
three. A running render SHALL report that it is alive every 30 seconds, and an attempt that reports nothing for two
minutes SHALL end. An attempt that is cancelled or times out SHALL stop its encoder, upload no part of the film, and
remove its work folder. The shots that it already stored SHALL stay for the next attempt.

#### Scenario: A long chapter on a one-core worker keeps rendering

- **WHEN** a chapter of six minutes takes eighteen minutes to encode
- **THEN** the render keeps reporting that it is alive, and the attempt goes on

#### Scenario: A timed-out attempt never renders beside its retry

- **WHEN** an attempt ends at its time limit while its encoder is running
- **THEN** the encoder stops before the next attempt starts, and the attempt's work folder is removed

#### Scenario: Three failed attempts mark the film failed

- **WHEN** a first render fails its third attempt
- **THEN** the film is marked failed, and the backfill lists it once more and never after that

#### Scenario: A deploy does not use up an attempt

- **WHEN** a worker shutdown cancels a render's attempt
- **THEN** the render is scheduled again, and it still has three attempts

#### Scenario: A killed replica's render is retried within minutes

- **WHEN** a replica is killed while it renders a film
- **THEN** the attempt ends two minutes after its last report, and the next attempt skips the shots already stored

### Requirement: The film shows the podcast card while the hosts answer hot takes

From the turn where the hosts turn to a chapter's hot takes, or to the closing hot takes after the last chapter, to
the end of that chapter's recording, the film SHALL cut between the podcast card and the film's own image, opening on
the podcast card, with a "Hot takes" lower third. That segment SHALL fade in from espresso and out to it. A chapter
whose Finding or whose hot takes would show for under 4 seconds SHALL keep its own montage throughout.

#### Scenario: The closing hot takes show the podcast card

- **GIVEN** a Podcast Episode whose script reads a hot take from hotcup after its last chapter
- **WHEN** the film reaches the turn that hands off to the hot takes
- **THEN** the last chapter's montage fades to espresso, the podcast card fades in with a "Hot takes" lower third, and
  the podcast card and the film's own image take turns through the goodbye until the sign-off

#### Scenario: A chapter's hot take shows the podcast card

- **GIVEN** a chapter of 70 seconds whose hosts name the writer of a hot take on its Finding 50 seconds in
- **WHEN** the film plays that chapter
- **THEN** the chapter's montage shows for 50 seconds, and the last 20 open on the podcast card

#### Scenario: A film with no hot takes has no such segment

- **WHEN** a film renders for a Podcast Episode whose script reads no hot take
- **THEN** every chapter shows its own montage to its end

#### Scenario: A hot take at the very end keeps the chapter's image

- **WHEN** the hosts turn to a hot take 2 seconds before the chapter's recording ends
- **THEN** the chapter shows its own montage throughout

#### Scenario: Captions sit above the hot takes' lower third

- **WHEN** a caption shows while the "Hot takes" lower third does
- **THEN** the caption sits above the lower third, as it does at a chapter's start

### Requirement: The intro zooms in and the sign-off zooms out

The intro's first shot SHALL zoom in on the film's image, and the sign-off's last shot SHALL zoom out from it to the
full frame as the film fades out. Their other shots SHALL move as a chapter's shots do, and no shot SHALL make the move
of the shot before it. The Carl and Vienna podcast card SHALL cover the frame as a 16:9 band of its illustration, with
no blurred fill.

#### Scenario: The film opens moving in and closes moving out

- **WHEN** a film with an intro and a sign-off of 40 seconds each plays from its start to its end
- **THEN** the intro's first shot comes toward the film's image at 8 percent a second
- **AND** the sign-off's last shot pulls back from the film's image to its full frame as it fades out

#### Scenario: A chapter with no image fills the frame

- **WHEN** a chapter's Resource has no image
- **THEN** the chapter's podcast card shots show both hosts' mugs and the microphone across the whole frame

#### Scenario: A short intro is the push alone

- **WHEN** a film's intro runs 5 seconds
- **THEN** it is one shot that zooms in on the film's image at 8 percent a second

### Requirement: The film carries captions from the transcript, on by default

The film SHALL carry captions written from the Podcast Episode's transcript, served as a captions file and inside the
film. A cue SHALL hold at most two lines of 42 characters and last at most 7 seconds. The cue that starts a host's
turn SHALL begin with that host's name. Captions SHALL be on by default.

#### Scenario: A turn's first cue names the host

- **WHEN** Vienna's turn begins in the film
- **THEN** the caption reads "Vienna:" followed by the start of her line

#### Scenario: Captions show without a setting

- **WHEN** a viewer plays a film for the first time
- **THEN** captions show

### Requirement: The film is stored as three parts and a joined film

The film SHALL be stored in R2 as an intro, the chapters, and a sign-off, each encoded with the same settings. The
joined film SHALL be built from the three parts by stream copy, without encoding them again. A rebuilt film SHALL be
stored under a new address, so a url already handed out keeps serving the film it named.

#### Scenario: The join copies the parts

- **WHEN** a film's three parts are joined
- **THEN** the film's frames are the parts' frames, byte for byte, and no part is encoded twice

#### Scenario: A rebuild never breaks an open url

- **GIVEN** a viewer who started the film's old url a minute before a rebuild finished
- **WHEN** the viewer seeks
- **THEN** the old film keeps playing until its url expires

### Requirement: A changed image rebuilds only the intro and the sign-off

If the image a film shows, its own or else its Podcast Episode's, differs from the image the film was drawn from, the
next play SHALL start a rebuild and play the current film at once. The rebuild SHALL render only the intro and the
sign-off and join them with the stored chapters. A film nobody plays SHALL never be rebuilt for a changed podcast
episode image. The replaced parts SHALL be deleted after a grace.

#### Scenario: A regenerated image rebuilds on the next play

- **GIVEN** a film with no image of its own, and an editor regenerates its Podcast Episode's image
- **WHEN** a viewer plays its film
- **THEN** the film plays at once with its old intro, and the intro and sign-off render again with the new image
- **AND** the next play shows the new image in the intro

#### Scenario: The chapters are never rendered again

- **WHEN** a film rebuilds
- **THEN** the stored chapters part is reused unchanged

#### Scenario: An unplayed film costs nothing

- **GIVEN** a Topic image regenerated on a Topic whose Podcast Episodes have no image of their own
- **WHEN** nobody plays their films
- **THEN** no film is rebuilt

#### Scenario: A stale film is checked at most once a minute

- **GIVEN** a film drawn from an image it no longer shows
- **WHEN** viewers play it several times within a minute
- **THEN** the spend check and the rebuild start run at most once for that Podcast Episode, and every play returns the
  current film at once

### Requirement: A film's own image decides its rebuild

A regenerated or uploaded film image SHALL start the rebuild at once, and SHALL replace the poster as soon as it is
stored. The rebuild SHALL render the intro and the sign-off alone. Once a film has its own image, a changed Podcast
Episode image or Topic image SHALL NOT rebuild it. The replaced image SHALL be deleted after a grace.

#### Scenario: A new film image rebuilds the intro, the sign-off, and the poster

- **WHEN** an editor uploads a new image for a film
- **THEN** the poster shows the upload at once, the intro and the sign-off render again from it, and the chapters part
  is reused unchanged

#### Scenario: A film with its own image ignores a new podcast episode image

- **GIVEN** a film drawn from its own image
- **WHEN** an editor regenerates its Podcast Episode's image and a viewer plays the film
- **THEN** no rebuild starts, and the film keeps its own image

### Requirement: A failed render never touches the Podcast Episode

A first render that fails for good SHALL leave the Podcast Episode, its audio, and its feed item unchanged. That
Podcast Episode SHALL have no film section, no play button over a film, no Video button on its Brews News row, no film
card, and no item in the film feed. Its uploaded parts SHALL be deleted, and the failure
SHALL be reported.

#### Scenario: A failed film leaves the audio

- **WHEN** a Podcast Episode's first film render fails
- **THEN** the Podcast Episode plays as audio as before, and no film control or film card shows for it

### Requirement: Removing a Podcast Episode or its Topic deletes its film

Removing a Podcast Episode SHALL delete its film's parts, joined film, captions, own image, and imagined images. A
short Podcast Episode replaced by a newer one SHALL do the same, and so SHALL deleting its Topic.

#### Scenario: A removed Podcast Episode's film goes

- **WHEN** a Topic's owner removes a Podcast Episode that has a film
- **THEN** its film's stored objects are deleted, and its film url no longer serves

#### Scenario: A replaced short Podcast Episode's film goes

- **WHEN** a free Topic's new short Podcast Episode replaces the earlier one
- **THEN** the earlier one's film is deleted with its audio

### Requirement: A chapter's shots follow a fixed order of images

The shots of a chapter that narrates a Scan's Finding SHALL show its images in this order: its Resource's images in
their stored order, then its generated images, then the podcast card, then again from the first. The same image SHALL
NOT show in two shots in a row. A chapter left with the podcast card alone SHALL take turns between it and the film's
own image. The order, the cuts, and the moves SHALL be the same on every render of the same film. A chapter of an
inspection podcast episode SHALL follow `inspection-topic-videos` instead, where its pictures follow the chapter's
parts in their order.

#### Scenario: The order loops until the chapter ends

- **GIVEN** a chapter of 120 seconds whose Resource has two images, so the chapter gets one generated image
- **WHEN** its film renders
- **THEN** its shots show the first Resource Image, the second, the generated image, the podcast card, and then the
  first Resource Image again, until the chapter ends

#### Scenario: A chapter with only a generated image and the podcast card

- **GIVEN** a chapter of 45 seconds whose Resource has no image and which has one generated image
- **WHEN** its film renders
- **THEN** its shots take turns between the generated image and the podcast card, and neither shows twice in a row

#### Scenario: A chapter with the podcast card alone borrows the film's image

- **GIVEN** a chapter of 30 seconds whose Resource is unsafe
- **WHEN** its film renders
- **THEN** its shots take turns between the podcast card and the film's own image

#### Scenario: A second attempt cuts the same film

- **GIVEN** a render whose first attempt planned a chapter's shots and then failed
- **WHEN** the render's second attempt runs
- **THEN** that chapter has the same shots: the same images, the same cuts, and the same moves

#### Scenario: An inspection chapter keeps the order of its parts

- **WHEN** a topic video renders a finding chapter of an inspection podcast episode
- **THEN** its shots show its parts' pictures in the parts' order, as `inspection-topic-videos` rules
- **AND** a second render of the same topic video cuts the same shots

### Requirement: No image stays on screen longer than 8 seconds

A shot SHALL be on screen for at most 8 seconds, counted from its first frame to the end of its crossfade into the
next shot. Shots SHALL run 5 to 8 seconds and vary in length, averaging about 6 seconds across a chapter. A chapter of
8 seconds or less SHALL be one shot. If a chapter's length leaves less than 5 seconds for its last shot, the last two
shots SHALL share their time. These lengths SHALL hold wherever a montage is cut, as one is for a chapter that
narrates a Scan's Finding. A chapter of an inspection podcast episode has no montage and SHALL follow
`inspection-topic-videos` instead, where a picture starts with its part's speech clip and may stay longer than 8
seconds.

#### Scenario: A three minute chapter cuts about thirty times

- **WHEN** a film renders a chapter of 180 seconds
- **THEN** no shot is on screen longer than 8 seconds, the shots differ in length, and their mean is between 5.5 and
  6.5 seconds

#### Scenario: A short chapter is one shot

- **WHEN** a film renders a chapter of 6 seconds
- **THEN** the chapter is one shot

#### Scenario: A remainder is shared

- **WHEN** a film renders a chapter of 9 seconds
- **THEN** the chapter is two shots of about 4.5 seconds each, and neither is on screen longer than 8 seconds

#### Scenario: An inspection chapter's picture outlasts 8 seconds

- **GIVEN** a finding chapter of an inspection podcast episode whose first part's speech clip runs 40 seconds
- **WHEN** its topic video renders
- **THEN** the first part's picture starts with the clip and is not cut into shots of 5 to 8 seconds

### Requirement: A cut lands on a caption break

A cut between two shots SHALL move to the nearest caption break within one second of where it was planned, if both
shots stay within 5 to 8 seconds. A cut with no such caption break SHALL stay where it was planned. These rules SHALL
hold wherever a montage is cut, as one is for a chapter that narrates a Scan's Finding. A chapter of an inspection
podcast episode has no montage: its cuts SHALL follow its parts' times, as `inspection-topic-videos` rules, and SHALL
NOT move to a caption break.

#### Scenario: A cut moves to a caption break

- **GIVEN** a cut planned 6.2 seconds into a chapter, and a caption that ends 6.6 seconds into it
- **WHEN** the chapter's shots are planned
- **THEN** the cut falls at 6.6 seconds

#### Scenario: A cut with no caption break near it stays

- **GIVEN** a cut planned 6.2 seconds into a chapter, and no caption break between 5.2 and 7.2 seconds
- **WHEN** the chapter's shots are planned
- **THEN** the cut falls at 6.2 seconds

#### Scenario: A caption break that would hold a shot too long is passed over

- **GIVEN** a cut planned 7 seconds into a shot, and a single caption break 7.9 seconds into it
- **WHEN** the chapter's shots are planned
- **THEN** the cut falls at 7 seconds, and the shot is on screen no longer than 8 seconds

#### Scenario: An inspection chapter's cut stays at its part's start

- **GIVEN** a finding chapter of an inspection podcast episode whose second part's speech clip starts 41.3 seconds
  into the chapter, and a caption that ends 41.8 seconds into it
- **WHEN** the chapter's shots are planned
- **THEN** the cut to the second part's picture falls at 41.3 seconds

#### Scenario: A system map's cuts keep their even split

- **GIVEN** the architecture chapter of an inspection podcast episode with no Inspection Finding to narrate, whose
  first speech clip runs 60 seconds and whose graph lists four node groups, and a caption that ends 15.4 seconds into
  the chapter
- **WHEN** the chapter's shots are planned
- **THEN** the cuts between the node groups' stills fall at 15, 30, and 45 seconds

### Requirement: Each shot moves, as fast as its image allows

Each shot SHALL zoom in, zoom out, pan left, or pan right for its whole time on screen, and SHALL NOT use the move of
the shot before it. A zoom SHALL run at 8 percent a second, compounding, so its speed looks constant. An image's zoom
SHALL NOT pass the size its stored pixels hold, 2 times for a 2560 by 1440 image, with 1.25 times allowed for any
image. A zoom that would pass its limit SHALL run slower instead of stopping. These moves SHALL hold wherever a montage
is cut, as one is for a chapter that narrates a Scan's Finding. A chapter of an inspection podcast episode SHALL follow
`inspection-topic-videos` instead, where a still does not zoom or pan and motion shows only where the narration
describes motion.

#### Scenario: A large image zooms at full speed

- **WHEN** a 2560 by 1440 Resource Image zooms in through a shot of 6 seconds
- **THEN** it grows 8 percent each second and ends at about 1.59 times

#### Scenario: A small image moves slowly for its whole shot

- **WHEN** a 1200 by 630 link preview image zooms in through a shot of 6 seconds
- **THEN** it ends at 1.25 times, and it moves from the shot's first frame to its last

#### Scenario: No move repeats

- **WHEN** a chapter of ten shots renders
- **THEN** no shot uses the move of the shot before it

#### Scenario: A pan crosses the image

- **WHEN** a shot pans left
- **THEN** the image is shown zoomed in, and the frame travels across it at an even speed for the whole shot

#### Scenario: A still of structure in an inspection chapter does not move

- **WHEN** a topic video renders two shots in a row of an inspection chapter that each show a still of structure
- **THEN** neither shot zooms or pans

### Requirement: Shots crossfade

Two shots in a row SHALL crossfade over 10 frames, about 0.4 seconds, and both SHALL keep moving through the
crossfade. A crossfade SHALL NOT dip to espresso. A still that `inspection-topic-videos` holds static in a chapter of
an inspection podcast episode SHALL NOT move through its crossfade.

#### Scenario: A cut is a crossfade

- **WHEN** a chapter passes from one shot to the next
- **THEN** the first image fades into the second over 10 frames, about 0.4 seconds, while both keep moving

#### Scenario: Two static stills crossfade without moving

- **GIVEN** a finding chapter of an inspection podcast episode whose diagram slice and code still are both static
- **WHEN** its topic video passes from the diagram slice to the code still
- **THEN** the slice fades into the code still with no dip to espresso, and neither zooms or pans

#### Scenario: The fix crossfades from the code still to the sketch

- **GIVEN** a finding chapter of an inspection podcast episode whose Inspection Finding has a `fixSketch`
- **WHEN** its topic video reaches the chapter's fix part
- **THEN** the code still fades into the still labelled "Sketch" over the same 10 frames, with no dip to espresso

#### Scenario: A fix with no sketch crossfades from the highlighted slice to the plain one

- **GIVEN** a finding chapter of an inspection podcast episode whose Inspection Finding has no `fixSketch`
- **WHEN** its topic video reaches the chapter's fix part
- **THEN** the highlighted diagram slice fades into the plain one over the same 10 frames, with no dip to espresso

### Requirement: A chapter has a distinct image for every 30 seconds

A chapter that narrates a Scan's Finding SHALL show at least one distinct image for every 30 seconds of its length,
rounded up, and at least two if it runs longer than 8 seconds. Its Resource's images and the podcast card SHALL count
first. Generated images, drawn as the film renders, SHALL make up the difference. A chapter whose Resource is unsafe
SHALL never get a generated image. A chapter of an inspection podcast episode SHALL follow `inspection-topic-videos`
instead and SHALL never get a generated image, however long it runs. No model SHALL be called for an inspection
chapter, at a render or a rebuild: no image model, no vision request, and no video model. An inspection topic video's
own image SHALL be drawn as any topic video's is.

#### Scenario: A chapter with enough images draws none

- **GIVEN** a chapter of 120 seconds whose Resource has three images
- **WHEN** its film renders
- **THEN** the chapter shows the three images and the podcast card, and no image is drawn for it

#### Scenario: A long chapter with one image draws the difference

- **GIVEN** a chapter of 180 seconds whose Resource has one image
- **WHEN** its film renders
- **THEN** four generated images are drawn for it, and it shows six distinct images

#### Scenario: A chapter with no Resource Image draws one

- **GIVEN** a chapter of 45 seconds whose Resource has no image
- **WHEN** its film renders
- **THEN** one generated image is drawn for it

#### Scenario: An unsafe Resource is never imagined

- **WHEN** a film renders a chapter of 5 minutes that narrates a Finding whose Resource is unsafe
- **THEN** no image is drawn for it

#### Scenario: An inspection chapter draws no image

- **WHEN** a topic video renders a chapter of 5 minutes of an inspection podcast episode
- **THEN** no generated image is drawn for it, and no model is called for it

#### Scenario: A rebuild calls no model for an inspection chapter

- **GIVEN** a ready inspection topic video whose diagram stills match no reviewed animation
- **WHEN** an editor regenerates the topic video's image and the rebuild starts
- **THEN** no vision request and no video model request is made for any of its chapters

#### Scenario: An inspection topic video still draws its own image

- **WHEN** an inspection topic video renders for the first time
- **THEN** the worker draws the topic video's own image as it does for any topic video
- **AND** no generated image is drawn for any of its chapters

### Requirement: A film's generated images are limited and differ from one another

A film SHALL draw at most 40 generated images, and a chapter at most 12. The 40 SHALL be a setting, and zero SHALL turn
generated images off. If a film needs more than its limit, every chapter SHALL get its first missing image before any
chapter gets its second, and a chapter left short SHALL loop the images it has. A chapter's generated images SHALL each
be framed differently, from the same public words.

#### Scenario: A limit of zero draws none

- **GIVEN** the generated image limit set to 0
- **WHEN** a film renders
- **THEN** no image is drawn for any chapter, and each chapter shows the images it has

#### Scenario: A film past its limit spreads its images

- **GIVEN** the generated image limit set to 3, and a film with three chapters that each lack two images
- **WHEN** the film renders
- **THEN** each of the three chapters gets one generated image

#### Scenario: Two generated images of one chapter differ

- **WHEN** a chapter draws two generated images
- **THEN** the second scene is written in a different framing from the first, from the same title and public
  relevance explanation

### Requirement: A film records the render version it was rendered at

The renderer SHALL have a current render version, and a film row SHALL record the version its stored film was
rendered at. A film rendered before versions existed SHALL read as version 1. A first render SHALL store its film at
the current version. A render asked for a ready film at the current version SHALL do nothing.

#### Scenario: A new film is current

- **WHEN** a Podcast Episode publishes after this capability ships
- **THEN** its film is stored at the current render version, and the backfill never lists it

#### Scenario: An existing film is below the current version

- **GIVEN** a film rendered before this capability shipped
- **WHEN** the backfill lists the films to re-render
- **THEN** the film reads as version 1 and is listed

#### Scenario: A second render of a current film does nothing

- **WHEN** a render is asked for a ready film at the current render version
- **THEN** nothing is rendered, drawn, or uploaded

### Requirement: The backfill re-renders every film below the current render version

An explicitly enabled animation upgrade SHALL use the existing backfill to re-render selected ready films below the
current render version on the platform's bill, including a film the backfill rendered itself. Operators can extend the
selection to all eligible films after a canary. An animation-only upgrade SHALL read the stored chapter images and SHALL
make no source-fetch, image-generation, or speech calls. A Podcast Episode with no film SHALL get none from the
re-render. A second run SHALL list no film that is already current. A backfill that is cancelled SHALL mark a first
render in progress failed, and SHALL leave a re-render's ready row as it is with no failed render version, so the next
backfill lists that film again.

#### Scenario: A selected film cannot be upgraded

- **WHEN** the backfill checks a selected film's eligibility
- **THEN** a film whose historical inputs cannot be reconstructed at the required quality is deferred, and its ready
  film stays playable

#### Scenario: Every existing film is re-rendered

- **GIVEN** 78 ready films at version 1 selected for an enabled upgrade with their complete assets
- **WHEN** the backfill runs
- **THEN** each of the 78 is re-rendered with animated chapters and stored at the current render version

#### Scenario: A film the backfill rendered is re-rendered too

- **GIVEN** a film that the backfill rendered for a Topic's latest Podcast Episode before this capability shipped,
  selected for an enabled upgrade
- **WHEN** the backfill runs
- **THEN** that film is re-rendered

#### Scenario: A second run does nothing

- **GIVEN** a backfill that ended with every film at the current render version
- **WHEN** the backfill runs again
- **THEN** it lists no film and renders nothing

#### Scenario: A Podcast Episode with no film stays without one

- **GIVEN** a Topic's older Podcast Episode that has no film
- **WHEN** the backfill runs
- **THEN** that Podcast Episode still has no film

#### Scenario: A re-render bills nobody

- **WHEN** the backfill re-renders a film using six stored generated images
- **THEN** the upgrade incurs zero image draws and leaves the owner's spend unchanged
- **AND** the render's minutes and each paid call the platform's key made for it are recorded as the platform's spend

#### Scenario: A cancelled backfill leaves a re-render for the next run

- **GIVEN** a backfill cancelled while it re-renders a ready film
- **WHEN** the next backfill lists its work
- **THEN** the film is listed again, its row holds no failed render version, and its old film played throughout

#### Scenario: A cancelled backfill fails a first render in progress

- **GIVEN** a backfill cancelled while it renders a Topic's first film
- **WHEN** the cancellation is handled
- **THEN** that film's row is marked failed, and is not left at `rendering`

### Requirement: A re-render never takes the playing film away

While a film re-renders, its stored film SHALL keep playing. The new film SHALL be stored under new keys, and SHALL
replace the old one in one step once every file is stored. The replaced files SHALL be deleted after a grace period. A
re-render that fails SHALL leave the old film in place and delete what it uploaded. A re-render that fails its last
attempt SHALL NOT be listed again at that render version. An attempt that a worker shutdown cancelled, and a re-render
that its backfill's cancellation ended, SHALL NOT count as such a failure.

#### Scenario: The old film plays during the re-render

- **GIVEN** a film whose re-render is half encoded
- **WHEN** a visitor opens the Podcast Episode
- **THEN** the film section shows, and the old film plays

#### Scenario: The new film replaces the old in one step

- **GIVEN** a visitor who started the old film's url a minute before its re-render finished
- **WHEN** the re-render stores its last file
- **THEN** the next play gets the new film, and the visitor's old url keeps playing until it expires

#### Scenario: A failed re-render leaves the old film

- **WHEN** a re-render fails while it encodes
- **THEN** the old film still plays, its row is unchanged, and nothing the re-render uploaded is left

#### Scenario: A film that cannot be re-rendered is tried once a version

- **GIVEN** a film whose re-render failed its third attempt
- **WHEN** the worker boots and the backfill runs again
- **THEN** the film is not listed, and its old film still plays

#### Scenario: A deploy during a re-render records no failed version

- **GIVEN** a re-render whose attempt a worker shutdown cancelled
- **WHEN** the render is scheduled again and finishes
- **THEN** the film is stored at the current render version, and no failed render version was recorded

### Requirement: A recorded Podcast Episode's film renders in full and bills its owner

A film's first render SHALL start for every Podcast Episode that publishes, whatever its owner's monthly spend. The
Podcast Episodes cutoff is checked when a Scan's Podcast Episode is planned. An inspection podcast episode reads no
podcast cutoff, because its Inspection's reservation holds 1,500 cents for the podcast episode and the topic video from
its start, as `spend-reservations` rules. The render and each rebuild SHALL add their cost to the monthly spend of the
user that the Podcast Episode bills, or of the Topic's owner if somebody took the Topic over after the episode. A
rebuild for a new image SHALL NOT start once that user has passed the spend cutoff that stops new Podcast Episodes, and
the film that plays now SHALL stay.

#### Scenario: A film renders past the spend cutoff

- **GIVEN** an owner whose Podcast Episode's own cost took them past the podcast episode spend cutoff
- **WHEN** the Podcast Episode publishes
- **THEN** its film renders in full, and the render's cost counts in that owner's monthly spend

#### Scenario: A rebuild past the spend cutoff keeps the film

- **GIVEN** a ready film and an owner past the podcast episode spend cutoff
- **WHEN** an editor regenerates the film's image
- **THEN** no rebuild starts, and the film that plays now stays

#### Scenario: An inspection's topic video renders past the spend cutoff

- **GIVEN** an owner past the podcast episode spend cutoff whose Inspection started, so its reservation holds 300
  cents for its podcast episode and topic video
- **WHEN** the Inspection's podcast episode publishes
- **THEN** its topic video renders in full, and the render's cost counts in that owner's monthly spend

#### Scenario: A teammate's Inspection

- **GIVEN** an Inspection that a teammate started on the platform's models
- **WHEN** the film of its podcast episode renders or is built again
- **THEN** the cost counts in the teammate's monthly spend, and the teammate's cutoff decides about the rebuild

#### Scenario: A film after a takeover

- **WHEN** a film of an episode from before a takeover is built again
- **THEN** the cost and the cutoff are those of the Topic's new owner

### Requirement: An unchecked film image stores its file and rebuilds nothing until it passes

A film image upload that is saved as unchecked, because its image moderation could not run on an invite or public Topic,
SHALL store its file alone: the film's poster, intro, and sign-off SHALL stay as they were for everyone else, and no
rebuild SHALL start. Once the sweep's check passes, the upload SHALL become the film's image and SHALL start the rebuild
an upload starts. An unchecked upload the check rejects SHALL be deleted, and no rebuild SHALL start for it.

#### Scenario: An unchecked film image starts no rebuild

- **WHEN** an editor uploads a film's image on a public Topic and the image moderation times out
- **THEN** the upload is saved as unchecked, the poster and the playing film are unchanged, and no rebuild starts

#### Scenario: The uploader sees the unchecked film image

- **WHEN** that editor opens the film's image editor
- **THEN** it shows the unchecked upload with "Only you can see this image until Carl finishes checking it."

#### Scenario: A passed check rebuilds the intro and the sign-off

- **GIVEN** an unchecked film image
- **WHEN** a sweep's check finds it clean
- **THEN** the poster shows the upload, the intro and the sign-off render again from it, and the chapters part is
  reused unchanged

#### Scenario: A rejected unchecked film image leaves the film alone

- **WHEN** a sweep's check flags an unchecked film image
- **THEN** the unchecked file is deleted, and the film keeps its poster, intro, and sign-off

### Requirement: A flagged film image that was published unchecked is removed with no new image

If the sweep's check flags a film image that was published unchecked on a private Topic and is still the film's
image, the upload SHALL be removed and no image SHALL be drawn in its place: the poster SHALL show the Podcast
Episode's image, and the film's next play SHALL start the rebuild of its intro and sign-off from that image.

#### Scenario: A flagged private film image is removed

- **GIVEN** a private Topic's film whose uploaded image was published with its check still to run
- **WHEN** a later sweep's check flags the image
- **THEN** the film's image is removed, its poster shows the Podcast Episode's image, and no image render starts

#### Scenario: The film's next play rebuilds its intro and sign-off

- **GIVEN** that film
- **WHEN** the film is played next
- **THEN** a rebuild of the intro and the sign-off starts from the Podcast Episode's image

### Requirement: A film stops showing an unchecked image once its Topic turns invite or public

If a private Topic turns invite or public while a film's uploaded image is published with its check still to run,
the image SHALL go back to its uploader alone, the poster SHALL show the Podcast Episode's image, and the rebuild of
the film's intro and sign-off SHALL start at once. The same rebuild SHALL start for each film that shows a Podcast
Episode's image or a Topic's image that went back to its uploader in that change.

#### Scenario: A film's own unchecked image leaves the film

- **GIVEN** a private Topic's film whose uploaded image was published with its check still to run
- **WHEN** the Topic turns public
- **THEN** the poster shows the Podcast Episode's image for everyone but the uploader, and one rebuild of the intro
  and the sign-off starts

#### Scenario: A film that shows the Topic's unchecked image is rebuilt

- **GIVEN** a private Topic with an unchecked image, and a film with no image of its own or of its Podcast Episode
- **WHEN** the Topic turns public
- **THEN** the film's rebuild starts, and its intro and sign-off stop showing the Topic's unchecked image

#### Scenario: The film's image comes back once its check passes

- **GIVEN** a film image that went back to its uploader
- **WHEN** a sweep's check finds it clean
- **THEN** the upload becomes the film's image again, and the intro and the sign-off rebuild from it

### Requirement: Finding pictures can move within the original montage

The film SHALL retain the approved chapter pictures, their order, crop, zoom, pan, shot timing, crossfades, attribution and captions. A reviewed silent animation MAY add animation inside an exact matching picture. The camera SHALL act on the complete picture. The renderer SHALL keep the original shot whenever safe animation is unavailable.

#### Scenario: Steam rises above both mugs in the host illustration

- **WHEN** an animated film shows the reviewed host illustration in a Finding chapter, hot take, opening or sign-off
- **THEN** a shimmer travels up the steam above both mugs. Both hosts, their hands, the mugs and the microphone stay fixed relative to the desk
- **AND** the complete picture follows its normal camera move and dissolve

#### Scenario: The chapter uses an unfamiliar image

- **WHEN** an eligible public chapter picture has no reviewed animation matching its bytes
- **THEN** one bounded vision request per chapter MAY confirm a numbered close-up and its predefined effect
- **AND** the renderer SHALL validate the picture, origin and region before applying that effect beneath the original camera move
- **AND** a skipped picture or failed selection SHALL keep the original shot

### Requirement: A chapter has a reusable validated video scene plan

Each Finding chapter SHALL persist an episode-owned plan with its approved inventory, reviewed animation file hashes,
selected regions and effects, camera moves and frame intervals. Data from an article SHALL NOT supply executable content
or file paths. A retry SHALL reuse the original plan if the chapter's approved inventory has not changed. If it has, the
retry SHALL plan the chapter again from the currently approved inventory, SHALL save that plan in place of the original
and SHALL NOT make a second vision request. A removed asset SHALL prevent publication of its prior animation.

#### Scenario: A retry encounters a missing picture or animation

- **WHEN** the persisted plan requires an approved picture or animation clip which is no longer available, such as a
  picture of a Finding that a Scan deleted during the render
- **THEN** the retry plans that chapter again from the pictures approved now, and the film finishes
- **AND** the chapter shows neither the missing picture nor its animation
- **AND** an existing ready film remains available until the replacement is published

### Requirement: Animation occupies only the Finding chapter's assigned frames

Each animated chapter SHALL return video only, at 1280 by 720 and 24 frames per second. Its frame count SHALL equal the difference between the rounded absolute narration endpoints. The joined film SHALL preserve the audio, chapter seeks, caption timing, intro, sign-off, and designated Comment segments.

#### Scenario: Fractional boundaries do not accumulate drift

- **WHEN** a film contains adjacent fractional-second starts, a chapter with a Comment segment, and a sign-off
- **THEN** decoded frame counts match every timeline interval, the joined chapters play in order, and seeking on web, mobile or MCP lands at the same narrated chapter as before

### Requirement: A bounded render preserves the published episode and film

The worker SHALL limit concurrent capture and encoding, memory, temporary disk, and elapsed time. On cancellation or exhaustion it SHALL stop the entire render process tree, release its resources, and preserve the existing publication. A retry SHALL keep the target quality and complete duration.

#### Scenario: Capture stalls or the encoder dies

- **WHEN** the film activity times out, is cancelled, or fails after a partial encode or upload
- **THEN** its children exit, temporary files are reclaimed and no partial film becomes ready
- **AND** a published Podcast Episode and any previously ready film remain playable

#### Scenario: An owner crosses a spend cutoff after recording

- **WHEN** a recorded Podcast Episode needs animation and its owner's spend has since crossed a cutoff
- **THEN** the film completes in full at the published standard through the existing owner billing path

#### Scenario: An optional upgrade competes with a first render

- **WHEN** new films are waiting or the worker lacks capacity for an optional upgrade
- **THEN** it defers admission of the upgrade and gives new films the available render capacity
- **AND** after a complete replacement passes validation, a single guarded publication swaps all ready file references

### Requirement: A new film can animate one generated illustration with the video model

A new animated film SHALL send at most one displayed generated illustration selected for a public Finding to the video model. The platform SHALL fund one distinct shot per Free account per UTC calendar month. Non-admin Plus and Premium owners SHALL fund up to three and seven respectively per month. Admin owners MAY fund extra shots from their model budget. Each film MAY also use up to eight distinct local picture effects and the reusable host steam.

#### Scenario: A paid generation succeeds

- **WHEN** the provider returns a five-second video, the worker SHALL remove provider audio and verify the silent video’s dimensions, rate and frame count
- **THEN** matching shots SHALL use the saved video with the original montage and narration

#### Scenario: A request fails or its activity retries

- **WHEN** a competing or retried render encounters a prior reservation for the episode
- **THEN** it SHALL reuse a completed animation for the same approved picture, or retain its local effect after failure, without another provider request

#### Scenario: The account has used its monthly allowance

- **WHEN** another film requests an eligible picture in the same UTC month
- **THEN** an existing animation of that exact picture for the account may be reused without a charge
- **AND** a new picture receives no paid generation once a non-admin owner reaches the plan limit

#### Scenario: The film has used its local effects

- **WHEN** eight distinct local pictures have been assigned animation
- **THEN** later chapters SHALL make no new picture planning requests
- **AND** the host steam and the generated video SHALL use none of these eight slots

#### Scenario: An admin owner has used the plan allowance

- **WHEN** an admin-owned episode requests an eligible new picture after the monthly plan allowance
- **THEN** the worker SHALL reserve it under the episode owner and bill the owner’s model key
- **AND** retries and reuse SHALL follow the existing reservation rules

#### Scenario: An included reservation fails before submission

- **WHEN** a Free admin releases the included reservation after another film reserves an owner-funded extra
- **THEN** the next eligible film SHALL be able to reserve the platform-funded shot

### Requirement: A film's row is written as soon as its render is queued

The film workflow's first step SHALL write the film's `rendering` row on a short-write task queue, before the render
waits for a film slot. A queued film SHALL therefore show its filming card, be read by the sweep's reaper, and
never be listed by the backfill as a Podcast Episode with no film. The step SHALL write no row for a Podcast Episode
that is not published. A render that started before this step existed SHALL replay as it began.

#### Scenario: A queued film has its row before a slot is free

- **GIVEN** every film slot busy
- **WHEN** a Podcast Episode publishes and its film is queued
- **THEN** the film's row reads `rendering` at once, and the podcast episode page shows the filming card while the
  film waits

#### Scenario: A removed Podcast Episode gets no row

- **GIVEN** a Podcast Episode removed before its film's first step runs
- **WHEN** the step runs
- **THEN** no film row is written, and the render is skipped

#### Scenario: The backfill never lists a queued film

- **GIVEN** a Topic whose latest Podcast Episode's film waits for a slot
- **WHEN** the backfill lists the Podcast Episodes with no film
- **THEN** that Podcast Episode is not listed

### Requirement: A new Podcast Episode's film renders ahead of the backfill

A new Podcast Episode's film and the backfill's renders SHALL keep their two task queues. Before each batch of renders
the backfill SHALL read the new films' queue and SHALL wait while that queue has a backlog, reading it again each
minute, so the backfill starts no render while a person's film waits for a film Worker. A backfill render that is
already running SHALL finish. A read that fails SHALL let the backfill go on.

#### Scenario: A burst of new films goes first

- **GIVEN** a backfill with 60 films left and twenty Podcast Episodes that publish together
- **WHEN** the backfill finishes its running render
- **THEN** it starts no further render until the new films' queue has no backlog

#### Scenario: The backfill goes on once the queue is clear

- **GIVEN** a backfill that waits behind a backlog of new films
- **WHEN** the last of them has a slot
- **THEN** the backfill starts its next render

### Requirement: A new film takes a render slot ahead of a backfill render

A new film that waits for a render slot SHALL take the next free slot ahead of every backfill render waiting for one,
including a backfill render that started waiting first. A backfill render that holds a slot SHALL keep it.

#### Scenario: A new film takes a slot ahead of a waiting backfill render

- **GIVEN** a replica whose render slots are full, with a backfill render waiting for one before a new film
- **WHEN** a slot frees
- **THEN** the new film takes it, and the backfill render waits for the next

### Requirement: A retry resumes from the shots it stored

A render SHALL store each encoded shot under its render version, keyed by a hash of the shot's ffmpeg arguments with
the content hash of each input file in place of the file's path. A retry SHALL list the stored shots once and SHALL
encode only the shots that are not stored, a version 4 chapter's among them. A stored shot that fails to download SHALL
count as not stored.

#### Scenario: A second attempt encodes only what is missing

- **GIVEN** a render interrupted after it stored 180 of its 300 shots
- **WHEN** its next attempt runs
- **THEN** it encodes the other 120 shots and joins all 300

#### Scenario: A changed still is encoded again

- **GIVEN** a stored shot whose still was drawn again with different content
- **WHEN** the next attempt plans that shot
- **THEN** the shot's key differs from the stored one, and the shot is encoded again

#### Scenario: A rebuild stores no shot

- **WHEN** a film's intro and sign-off are rebuilt for a new image
- **THEN** their shots are encoded and none is stored

### Requirement: A render's stored shots are deleted once no attempt can use them

A render's stored shots SHALL be deleted once the film is saved, once the render fails for good, and once its Podcast
Episode is removed. Each stored shot SHALL have a deletion date two days after it is stored, which the sweep deletes it
at if nothing deleted it first. A first render that a cancellation ended SHALL keep its shots until that date, for the
render that the backfill starts once more.

#### Scenario: A saved film leaves no shots

- **WHEN** a film is saved as ready
- **THEN** no stored shot of that render is left

#### Scenario: A render that never ends leaves no shots

- **GIVEN** a render whose worker was lost for good after it stored 40 shots
- **WHEN** two days have passed
- **THEN** the sweep deletes the 40 shots

### Requirement: An attempt that a worker shutdown cancelled is not counted

An attempt that a worker shutdown cancelled SHALL report its own failure type, and the workflow SHALL schedule the
render again without counting that attempt toward its three. The attempts that failed before the shutdown SHALL still
count. A render that started before this rule shipped SHALL replay as it began.

#### Scenario: Three deploys do not fail a film

- **GIVEN** a first render whose attempts were cancelled by three worker shutdowns
- **WHEN** a worker is up again
- **THEN** the render runs again from its stored shots, and the film is not marked failed

#### Scenario: A failure before a deploy still counts

- **GIVEN** a render whose first attempt failed and whose second attempt a worker shutdown cancelled
- **WHEN** the render is scheduled again
- **THEN** it has two attempts left

### Requirement: A render that no worker can finish still fails

An attempt that ends for a missed heartbeat or at its time limit SHALL count as one of the render's three, so a film
that kills its replica every time fails. A render whose attempts worker shutdowns cancelled twenty times SHALL fail at
the next one, so a worker that cannot stay up never renders one film forever.

#### Scenario: A killed replica still counts

- **WHEN** a render's replica is killed and the attempt ends for a missed heartbeat
- **THEN** the attempt counts as one of the render's three

#### Scenario: The twenty-first shutdown fails the film

- **GIVEN** a render that worker shutdowns cancelled twenty times
- **WHEN** a shutdown cancels its next attempt
- **THEN** the film is marked failed

### Requirement: A render stops if its Podcast Episode is removed

A running render SHALL check, on its 30-second heartbeat timer, whether its Podcast Episode is still published. If it
is not, the render SHALL stop its encoder, upload nothing further, delete its stored shots, and end as skipped, not
failed.

#### Scenario: A removal mid-render ends the render

- **GIVEN** a film half encoded
- **WHEN** its Topic's owner removes the Podcast Episode
- **THEN** within about 30 seconds the render stops, ends as skipped, and leaves no stored shot

### Requirement: A replica renders two films at once, and a render holds its slot only while it encodes

A film replica SHALL render as many films at once as its film concurrency setting says, two in production, in slots
that a new film's render and a backfill's render wait for in one line, oldest first. A render SHALL give its slot back
while it waits on a provider for an image, a chapter's plan, or a clip, and SHALL take a slot again before it goes on.
A render's time limit inside its slot SHALL start once it holds the slot, so a wait costs it no render time.

#### Scenario: Two films render side by side

- **GIVEN** a film replica with two render slots and three films queued
- **WHEN** the replica takes the films
- **THEN** two render at once, and the third starts once one of them ends

#### Scenario: A provider wait frees the slot

- **GIVEN** a version 4 render waiting 60 seconds for a chapter's plan while another film waits for a slot
- **WHEN** the wait begins
- **THEN** the other film takes the slot, and the first render goes on once a slot is free again

#### Scenario: A wait for a slot costs no render time

- **GIVEN** a render that waited an hour for a slot
- **WHEN** it takes the slot
- **THEN** it has the same time to render as a film that waited for nothing

### Requirement: The failure mark and rebuilds never wait behind a render

The step that marks a film failed SHALL run on the short-write task queue that the film's row is written on, polled by a
Worker with no workflow bundle on the worker's main queue group, so a mark is written even if no film Worker runs. A
rebuild SHALL run on a task queue and a slot of its own on the films queue group. A mark or a rebuild that was scheduled
on `episode-videos` before the move SHALL still run there.

#### Scenario: A rebuild runs beside a full render

- **GIVEN** a replica whose render slot is held by a 40-minute render
- **WHEN** an editor regenerates another film's image
- **THEN** that film's rebuild starts at once on the rebuild slot

#### Scenario: A failed film is marked while every film slot is busy

- **GIVEN** every film render slot busy
- **WHEN** a first render fails its last attempt
- **THEN** its film is marked failed at once, without waiting for a render slot

### Requirement: The platform's render cost is recorded apart from the film's cost

A render that bills the platform SHALL leave its film row's cost unchanged and SHALL write the platform's cost to the
`spends` table as rows with no user: the render's minutes, each generated chapter image, the film's own image, and
each animation plan. Each row SHALL carry the time its cost was incurred, so a re-render of an old film counts in that
day's total. The rows SHALL never count in a user's monthly spend or the free-plan spend.

#### Scenario: A re-render's cost reaches the day's total

- **GIVEN** a film created last week that the backfill re-renders today with six generated images
- **WHEN** the day's spend is read
- **THEN** it includes the six images and the render's minutes as the platform's spend, and the film row's cost has
  not risen

#### Scenario: A free owner's film moves no cutoff

- **GIVEN** a free owner whose film the backfill re-renders
- **WHEN** the free-plan spend is read
- **THEN** the re-render's cost is not in it

### Requirement: An animated picture that the platform's key pays for is the platform's spend

The first animated picture of a Free owner's month is generated on the platform's key. Its cost SHALL be recorded as a
`spends` row with no user, and SHALL NOT be added to the film row's cost.

#### Scenario: A Free owner's first animated picture is the platform's spend

- **GIVEN** a Free owner's first animated picture of the month, generated on the platform's key
- **WHEN** the clip is generated
- **THEN** its cost is a `spends` row with no user, and the film row's cost does not rise

### Requirement: The main queue group still starts a new Podcast Episode's film

A worker on the `main` queue group hosts no film Worker, as the deploy-mechanics capability states, and SHALL still
start a published Podcast Episode's film workflow, which a worker on the `films` queue group renders. The film
concurrency setting SHALL stay above 0 on the main queue group, because 0 there turns new films off.

#### Scenario: A recording on the main queue group starts its film

- **WHEN** a Podcast Episode publishes on a worker whose queue group is `main`
- **THEN** its film's workflow is started, its `rendering` row is written, and a films replica renders it

#### Scenario: Film concurrency 0 on the main queue group starts no film

- **WHEN** a Podcast Episode publishes on a main worker whose film concurrency is 0
- **THEN** no film workflow is started for it

### Requirement: A film's image is stored in page, list, and thumbnail sizes

Every write that sets a film's own image, its first draw, a regeneration, and an upload, SHALL also derive the
`page`, `list`, and `thumbnail` sizes from it at 16:9, each at 1x and 2x: 384 by 216, 120 by 68, and 48 by 27 at 1x.
The six files SHALL be stored in the film's folder under the image's content hash, served at that hash to whoever may
see the film's Topic, replaced with the image, and deleted with it. The 1280 by 720 copy SHALL stay.

#### Scenario: A new film image stores its sizes

- **WHEN** a film's own image is drawn, regenerated, or uploaded
- **THEN** object storage holds its original, its 1280 by 720 copy, and six sized files under the image's content hash

#### Scenario: The sizes keep the film's shape

- **WHEN** a film image's sizes are derived
- **THEN** `page` is 384 by 216 and 768 by 432, `list` is 120 by 68 and 240 by 136, and `thumbnail` is 48 by 27 and
  96 by 54, and none is drawn at the Topic image's 3:2

#### Scenario: A replaced image's sizes go with it

- **WHEN** an editor uploads a new image for a film
- **THEN** the new image's sizes are stored with it, and the replaced image's sized files are deleted after the same
  grace as its 1280 by 720 copy

#### Scenario: A removed film's sizes are deleted

- **WHEN** a Topic's owner removes a Podcast Episode that has a film
- **THEN** the film image's sized files are deleted with the film's own image, and their urls no longer serve

#### Scenario: A released app keeps the poster

- **WHEN** a mobile build released before the sizes requests a film's poster
- **THEN** the 1280 by 720 copy is served at the same url as before

### Requirement: A missing size serves the original poster

A request for an authorized size that is absent from storage SHALL return the original 1280 by 720 JPEG. A public
fallback SHALL have a short cache lifetime. A public, stored size at a versioned URL SHALL be immutable. Private
and uploader-only responses SHALL use `Cache-Control: private, no-store` for either file.

#### Scenario: A public Topic’s poster is available before its sizes

- **WHEN** a card requests a missing size at the current public image hash
- **THEN** the response serves the original JPEG with a short cache lifetime, and the same URL serves the WebP once stored

#### Scenario: A stored public size is immutable

- **WHEN** a request names a stored size at the current public image hash
- **THEN** the response serves the WebP with immutable public cache headers

#### Scenario: Private and unchecked images require fresh authorization

- **WHEN** an authorized reader opens a private poster or its uploader opens an unchecked poster
- **THEN** both the sized file and its fallback use `Cache-Control: private, no-store`

#### Scenario: An unrecognized hash is not found

- **WHEN** the requested hash matches neither the current image nor an unchecked image the requester may read
- **THEN** the response is 404

### Requirement: A backfill derives the sizes of every film that has its own image

A one-off backfill SHALL derive the three sizes for every film that has an image of its own, from the film's stored
image. It SHALL call no model, render no film, and leave every film's render version as it is. It SHALL skip a film
with no image of its own, and running it again SHALL leave a film that already has its sizes as it is.

#### Scenario: An existing film gets its sizes

- **GIVEN** a film whose own image was stored before the sizes shipped
- **WHEN** the backfill runs
- **THEN** the film image's six sized files are stored under its content hash, and its cards load the `page` size

#### Scenario: The backfill resumes with some sizes already present

- **GIVEN** a current film image with four of its six sizes in storage
- **WHEN** the backfill runs twice
- **THEN** the first pass writes the two missing sizes and the second writes zero files. The stored originals,
  poster and existing sized files keep their contents.

#### Scenario: No film is rendered again

- **WHEN** the backfill runs
- **THEN** no film's render version changes, no re-render starts, and no image model is called

#### Scenario: A film without its own image is skipped

- **WHEN** the backfill reaches a film that shows its Podcast Episode's image
- **THEN** it stores nothing for that film

### Requirement: Every owner-billed film cost has a dated spend row

Each positive amount added to a film's owner cost SHALL have one matching `spends` row with its kind, amount, billed Podcast Episode owner, Podcast Episode, and time incurred. The film update and spend row SHALL succeed together. The film's running owner cost SHALL still serve display and the Reaper's zero-cost check.

#### Scenario: The first render and later work have separate charges

- **WHEN** the owner pays for the first render, a replacement render, a bookend rebuild, the film image, a chapter image, a picture animation, or its planning call
- **THEN** each charge has one dated row for the same owner and Podcast Episode, and each increases the film total by the amount on its row

#### Scenario: A competing update already published the replacement

- **GIVEN** a replacement render has already published and recorded its owner charge
- **WHEN** the same publication is retried and the film no longer matches the update
- **THEN** both the film total and the number of spend rows keep their previous values

#### Scenario: Recording the owner charge fails

- **WHEN** a film update would add an owner charge and its spend row fails to save
- **THEN** the transaction rolls back the film update and the failure reaches the caller

#### Scenario: The platform pays for one part of an owner's film

- **WHEN** the platform pays for a picture animation and the owner pays for the film render
- **THEN** the animation has its platform spend row and the render has its owner spend row
- **AND** the film total increases only by the render charge
