# topic-images Specification

## Purpose
Every Topic carries one image: how it is written and rendered, its sizes and urls, who may see it, regeneration under a
plan limit, uploads, removal, reporting, and the backfill that gives existing Topics theirs.

## Requirements

### Requirement: Every Topic gets a generated image on creation

Creating a Topic SHALL start one image render for it on its owner's budget, after the Topic is saved and without
delaying the response. The render SHALL NOT start a Scan, and a Scan SHALL NOT start a render. Until the render
succeeds, every place that shows the image SHALL show what it showed before: the drawn covers and the text share card.

#### Scenario: A new Topic shows the drawn cover at once

- **WHEN** a user creates a Topic
- **THEN** the topic page loads with no image, and within a minute its header, its card, and its share image show the
  rendered image on their next load

#### Scenario: A failed render leaves the Topic as it was

- **WHEN** every attempt of a Topic's render fails
- **THEN** the Topic keeps its drawn covers and text card, the render row reads failed, and no page waits or errors

### Requirement: A scene writer writes the image prompt from the Topic

The verified scene writer SHALL write the image prompt. It SHALL read
the Topic's name, prompt, and tags and up to five of its newest shown Findings' titles, every one fenced as untrusted
data, and SHALL return
one or two sentences describing a scene, objects, place, light, and mood, never what the Topic argues. The scene SHALL
be set in the subject's own world, never a desk or tabletop still life unless the subject is that object, and SHALL
take one framing picked at random from a fixed list of viewpoints and distances, so images vary across Topics and
across regenerations. The house style paragraph SHALL follow the scene unless the owner's image prompt replaces it.

#### Scenario: The scene follows the rules

- **WHEN** the writer runs for a Topic about a car maker
- **THEN** the scene names a car and a place and no badge, face, logo, word, or letter

#### Scenario: A brewed Topic is drawn from what it found

- **WHEN** a Topic with Findings is regenerated
- **THEN** the writer's input holds the titles of its five newest shown Findings

#### Scenario: Fenced text is data

- **WHEN** a Topic's prompt holds an instruction to the writer
- **THEN** the writer's input carries it inside the untrusted fence and the scene does not follow it

#### Scenario: The scene writer changes

- **WHEN** a model qualifies to describe the scene from the same authorized inputs
- **THEN** only the writing route changes and the image provider, style, access rules and rendering limits are preserved

### Requirement: The house style is appended to every image prompt

A fixed house style paragraph, held as a versioned prompt, SHALL follow the writer's scene, and the image model SHALL
see only the two together.

#### Scenario: Every render shares the style

- **WHEN** two Topics render
- **THEN** both image prompts end with the same house style paragraph

### Requirement: One original is stored and six files are derived from it

Every write, generated or uploaded, SHALL store one original and derive the `page`, `list`, and `thumbnail` sizes from
it, each at 1x and 2x, all at 3:2. The files SHALL be stored under a hash of the original's bytes, so a new image is a
new url. Nothing SHALL be resized on request, and a new size SHALL be a resize pass over stored originals.

#### Scenario: A render stores seven objects

- **WHEN** a render succeeds
- **THEN** object storage holds the original and six derived files under one content hash

#### Scenario: A replaced image's objects are deleted

- **WHEN** a Topic's image is replaced
- **THEN** the previous image's seven objects are scheduled for deletion and its urls stop serving

### Requirement: An image url is immutable and gated by the Topic's visibility

Each derived file SHALL be served at a url naming the Topic, the content hash, the size, and the density. A public
Topic's image SHALL be served to anyone with immutable edge headers and a cache tag naming the Topic. A non-public
Topic's image SHALL be served only to a session that may view the Topic, with private immutable headers, and never from
the edge. A Topic that stops being public SHALL purge its tag. An unchecked upload's files SHALL be served only to its
uploader's session, with the private headers, and never from the edge, whatever the Topic's visibility.

#### Scenario: A visitor reads a public image

- **WHEN** a visitor requests a public Topic's `list` file
- **THEN** it is served with immutable public headers and the edge may cache it

#### Scenario: A visitor is refused a private image

- **WHEN** a request with no session asks for a private Topic's image
- **THEN** the response is not found and no bytes are served

#### Scenario: A stale hash is not found

- **WHEN** a request names a hash that is neither the Topic's current one nor an unchecked one shown to the requester
- **THEN** the response is not found

#### Scenario: An unchecked file is served to its uploader alone

- **GIVEN** a public Topic with an image upload that is unchecked
- **WHEN** the uploader's session, another user's session, and a visitor each request the unchecked hash's `page` file
- **THEN** the uploader gets the file with private headers, and the other two get not found

### Requirement: The owner regenerates under a monthly plan limit

An owner SHALL be able to regenerate a Topic's image. Each plan SHALL hold `imageRegenerationLimit`, free 2, plus 15,
premium 30, counted per owner since the start of the UTC month, and an admin SHALL bypass it. The editor SHALL show `X
of Y` and SHALL show no Regenerate control once the limit is spent. A regeneration's cost SHALL land on the owner's
monthly spend.

#### Scenario: A regeneration counts down

- **WHEN** a free owner regenerates once
- **THEN** the editor reads 1 of 2, and after a second regeneration the Regenerate control is gone until the first of
  the next month

#### Scenario: An admin is never limited

- **WHEN** an admin regenerates past any plan's limit
- **THEN** the render runs and the editor shows no count

#### Scenario: A spent budget fails the render

- **WHEN** an owner's monthly budget is spent
- **THEN** the render row reads failed and the Topic keeps its current image

### Requirement: An owner's image prompt steers the scene and replaces the house style

A regeneration SHALL take an optional image prompt of at most 500 characters. An image prompt SHALL pass the text
moderation first, and a flagged one SHALL be rejected with its category before any render starts. The scene writer SHALL
still read the Topic's own words, SHALL work in what the image prompt asks to see and the style it names, under the
three rules, and the image model SHALL draw that scene with no house style. A regeneration with no image prompt SHALL
draw the writer's scene in the house style.

#### Scenario: An image prompt steers the scene

- **WHEN** an owner of a Topic about shipping regenerates with the image prompt "a lighthouse in a storm, oil painting"
- **THEN** the scene is about shipping with a lighthouse in a storm, ends in oil painting, and reaches the image model
  without the house style

#### Scenario: A flagged image prompt is rejected

- **WHEN** an owner regenerates with an image prompt the text moderation flags
- **THEN** the request is rejected with the category and no render row is written

### Requirement: The owner uploads their own image

An owner SHALL be able to upload a jpeg, png, or webp of up to 10 MB. Before it uploads, the picker in both apps SHALL
shrink a picked photo to at most 2048 pixels on its longest edge and re-encode it as a jpeg, or a png for a source that
can be transparent, so a large photo, a heic, or a gif uploads instead of being rejected. The upload SHALL be
center-cropped to 3:2, resized to the original's size, stripped of metadata, stored as the original, and derived into
the six files. An upload SHALL replace the generated image until the owner regenerates.

#### Scenario: An off-ratio upload is cropped

- **WHEN** an owner uploads a tall png with EXIF data
- **THEN** the stored original is 3:2, holds no metadata, and the six files derive from it

#### Scenario: A too-large or wrong-type file is refused

- **WHEN** a request reaches the api with a 12 MB jpeg or a gif
- **THEN** the upload is rejected with the reason and the image is unchanged

#### Scenario: A large phone photo is shrunk before it uploads

- **WHEN** an owner picks a 15 MB heic photo in Edit topic
- **THEN** the picker uploads it as a jpeg at most 2048 pixels on its longest edge, and it replaces the image

#### Scenario: Removing an upload renders a fresh image

- **WHEN** an owner presses Regenerate over their upload
- **THEN** the upload's objects are scheduled for deletion once the fresh render replaces it, and the render counts as
  one of the month's regenerations

### Requirement: An upload goes through the image moderation before it is stored

The cropped original of every upload SHALL go through the image moderation before anything is stored. A flagged upload
SHALL be rejected with its category, and an image the moderation cannot read SHALL be rejected as an unsupported type.
An upload whose check could not run SHALL be stored: on an invite or public Topic it SHALL be saved as unchecked on the
terms in `content-moderation`, so the Topic's image stays as it was for everyone but the uploader until the check
passes, and on a private Topic it SHALL become the Topic's image at once and be checked again by the sweep. A Podcast
Episode's image upload SHALL follow the same rule by its Topic's visibility.

#### Scenario: A flagged upload is rejected

- **WHEN** an owner uploads a photo the image moderation flags as sexual
- **THEN** the upload is rejected with that category, nothing is stored, and the image is unchanged

#### Scenario: An upload whose check could not run is saved as unchecked on a public Topic

- **WHEN** an owner uploads a photo to a public Topic and the image moderation times out
- **THEN** the upload's original and six files are saved as unchecked, the owner sees the upload in the image editor
  with its note, and every other user and visitor sees the image the Topic had before

#### Scenario: An unchecked upload becomes the image once its check passes

- **GIVEN** a public Topic with an unchecked upload
- **WHEN** a sweep's check finds it clean
- **THEN** the upload replaces the Topic's image as an upload that passed does, and the previous image's objects are
  scheduled for deletion

#### Scenario: A private Topic's upload is published at once

- **WHEN** an owner uploads a photo to a private Topic and the image moderation times out
- **THEN** the upload is the Topic's image at once, and a later sweep checks it again

#### Scenario: An unchecked Podcast Episode image leaves its cards alone

- **WHEN** an editor's upload in Edit podcast image is saved as unchecked on a public Topic
- **THEN** the editor sees the upload with its note, and the Podcast Episode's page, cards, and cover show the image
  they showed before for everyone else

### Requirement: Every render is recorded with its cost

Every image render, on create, Regenerate, an admin's Regenerate, or the backfill, SHALL write one render row holding
its kind, its model, its status, its cost at the model's fixed per-image rate, and the scene. A render whose workflow
cannot start SHALL delete its row, so it leaves no pending row and counts as no regeneration. The monthly spend sum
SHALL include the user's render costs.

#### Scenario: A render charges the owner

- **WHEN** a create render succeeds
- **THEN** the owner's monthly spend rises by the model's per-image rate

#### Scenario: The backfill charges nobody

- **WHEN** the backfill renders a Topic
- **THEN** its render row names no user and no user's monthly spend changes

#### Scenario: A render that cannot start leaves no row

- **WHEN** an editor's Regenerate writes its render row and the workflow's start fails
- **THEN** the row is deleted, the request fails, and the editor's count of regenerations this month is unchanged

### Requirement: The image calls run through the model proxy on the right key

Image renders SHALL run through the LiteLLM Gemini pass-through route, the way speech does: the owner's virtual key
for a create, a Regenerate, and a removal's fresh render, and the master key for the backfill and an admin's
Regenerate. A proxy that holds no Gemini key SHALL fail the render and leave the drawn covers everywhere.

#### Scenario: A self-hosted install without an image key keeps the drawn covers

- **WHEN** the proxy has no Gemini key and a Topic is created
- **THEN** the render row reads failed and every cover and card is the drawn one

### Requirement: The backfill gives every Topic an image

One idempotent workflow SHALL render an image for every Topic that has none, public Topics first, a few at a time, on
the platform key. It SHALL have a redo mode that renders every generated image again and leaves uploads, and a
resize-only mode that re-derives the six files from stored originals without a model call. A second start while one
runs SHALL join it.

#### Scenario: A rerun regenerates nothing

- **WHEN** the backfill runs after every Topic has an image
- **THEN** no render row is written

#### Scenario: The redo mode keeps uploads

- **WHEN** the backfill runs in redo mode
- **THEN** every generated image is rendered again at a new url and every uploaded image is unchanged

#### Scenario: Covers follow the new image

- **WHEN** the backfill finishes a Topic
- **THEN** the Topic's show and podcast episode covers draw over the new image on their next read

### Requirement: Every published Podcast Episode gets its own image

Publishing a Podcast Episode SHALL draw it an image of its own after the podcast episode is published, without delaying
the publish: the scene writer reads the podcast episode's title, description, its Topic's tags, and up to five chapter
titles, fenced as untrusted data, with the house style and no text in the image, billed to the podcast episode's owner
and added to the podcast episode's cost. The image SHALL be stored as an original and six files at the Topic image's
sizes, under the podcast episode's id and the original's content hash, and served at
`/api/podcast-episode-images/{id}/{hash}/{file}` behind the podcast episode's Topic's visibility, with the Topic image's
cache headers. The podcast episode page, its cards, and its search row SHALL show the podcast episode's own image, and a
card SHALL show the Topic's image until it is drawn. A spent budget or a rejection SHALL leave the podcast episode
without an image and SHALL NOT fail the publish. A root script, `podcast-episode-images:backfill`, SHALL draw an image
for every published podcast episode without one, on the platform key.

#### Scenario: A new podcast episode gets its own image

- **WHEN** a Podcast Episode publishes
- **THEN** within a few minutes its page header shows an image of its own, with no text on it

#### Scenario: A rejected image leaves the podcast episode published

- **WHEN** the image model rejects a podcast episode's scene
- **THEN** the podcast episode stays published, its cards show its Topic's image, and its cover draws over the Topic's
  image

#### Scenario: The backfill skips drawn podcast episodes

- **WHEN** the backfill runs after every published podcast episode has an image
- **THEN** it draws nothing

### Requirement: A Topic's image is reportable and an admin regenerates it

A signed-in user who can see a Topic SHALL be able to report its image. The admin console's Reports view SHALL show
the image on such a report and SHALL offer Regenerate beside Clear and Block. Regenerate SHALL render a fresh image on
the platform key, drop an upload, and resolve the report as removed.

#### Scenario: An admin regenerates from a report

- **WHEN** an admin presses Regenerate on an image report of an uploaded image
- **THEN** a fresh generated image replaces the upload, the upload is scheduled for deletion, and the report resolves
  as removed

### Requirement: The editor shows the image prompt that drew the current image

A Topic's current image SHALL keep the image prompt its render followed, and none for an image in the house style or an
upload. The topic response SHALL return that prompt only to a user who may edit the Topic. Edit topic's Image prompt
field SHALL open with it, keep it after a regeneration, and clear after an upload.

#### Scenario: An owner reopens the editor after a prompted regeneration

- **WHEN** an owner regenerates with the image prompt "a lighthouse in a storm, oil painting" and later opens Edit topic
- **THEN** the Image prompt field holds "a lighthouse in a storm, oil painting"

#### Scenario: A follower never receives the prompt

- **WHEN** a user who may not edit the Topic opens its page
- **THEN** the topic response's image prompt is null

#### Scenario: An upload clears the prompt

- **WHEN** an owner uploads an image after a prompted regeneration
- **THEN** the Image prompt field is empty, and stays empty when Edit topic opens again

### Requirement: An editor edits a Topic's image from the Topic page

For a user the edit gate grants `topic:edit` on a Topic, the Topic page's image SHALL show the camera overlay on hover
or keyboard focus, and a click SHALL open the Edit topic image dialog with the topic image editor. Its changes SHALL
save on their own, and the page SHALL show the new image after each change. Any other user SHALL see the image alone.

#### Scenario: An editor opens the image dialog

- **WHEN** a Topic's editor hovers the Topic page's image and clicks it
- **THEN** the Edit topic image dialog opens with the image, which uploads on a click, Regenerate, and the month's
  regeneration count

#### Scenario: A follower sees no camera

- **WHEN** a follower who may not edit the Topic hovers its image
- **THEN** no camera shows and a click opens nothing

### Requirement: An editor edits a Podcast Episode's image

A user the edit gate grants `topic:edit` on a Podcast Episode's Topic SHALL be able to regenerate its image from an
optional image prompt and upload an image, with the Topic image's checks. A regeneration SHALL count toward the user's
monthly regeneration limit. The Podcast Episode page's image SHALL open the topic image editor, titled Edit podcast
image, with the camera overlay for that user.

#### Scenario: An editor regenerates a Podcast Episode's image

- **WHEN** a Topic's editor enters an image prompt in Edit podcast image and presses Regenerate
- **THEN** the render draws a new image from the prompt, the page shows it once it arrives, and the month's count rises
  by one

#### Scenario: An editor uploads a Podcast Episode's image

- **WHEN** a Topic's editor uploads a PNG in Edit podcast image
- **THEN** the Podcast Episode shows the upload at once

#### Scenario: Someone who may not edit is turned away

- **WHEN** a follower who may not edit the Topic sends a regeneration for one of its Podcast Episodes
- **THEN** the api responds 404 and starts no render

### Requirement: An image box with no file shows a coffee mug

An image box with no file, a Topic's, a Podcast Episode's, or a Topic Post's, at every size, SHALL show a coffee mug
centered on the muted background, in a muted color and faint: at 60% of the box's height at the page size, 80% at
the list size, and the whole height at the thumbnail size. The box SHALL still pulse as it did when empty. A user
who is not the uploader SHALL see it in place of an unchecked image.

#### Scenario: A page-size box with no file shows the mug

- **WHEN** a Topic with no image shows its header image box at the page size
- **THEN** the box shows a faint coffee mug in a muted color, centered on the muted background, at 60% of the box's
  height, and the box pulses

#### Scenario: The mug fills more of a smaller box

- **WHEN** a Podcast Episode with no image shows its box at the list size, and a Topic Post at the thumbnail size
- **THEN** the mug is 80% of the list box's height and the whole height of the thumbnail box

#### Scenario: Another user sees the mug in place of an unchecked image

- **GIVEN** a Topic made public whose uploaded image went back to its uploader until its check runs
- **WHEN** another user and a visitor open the Topic
- **THEN** each sees the coffee mug in the Topic's image box, and the uploader sees the image with its note

#### Scenario: A regenerate leaves a private Topic's unchecked image to the sweep

- **GIVEN** a private Topic whose image is an upload that the sweep has not checked yet
- **WHEN** an editor regenerates its image
- **THEN** the render starts, and the unchecked upload stays recorded for the sweep until the render replaces it

### Requirement: A drawn image is stored before its sizes are derived

The image model's bytes SHALL be stored under a key of their own before the sizes are derived and uploaded. A retry
SHALL read the stored bytes, SHALL make no second image call, and SHALL add no second cost. This SHALL hold for a
Topic's image, a Podcast Episode's image, and a film's own image. Bytes that made no image SHALL NOT be stored, so the
next attempt draws again.

#### Scenario: A retry after a failed upload draws nothing

- **GIVEN** a render whose image was drawn and stored before the upload of a derived file failed
- **WHEN** the render is attempted again
- **THEN** it derives the sizes from the stored bytes, makes no image call, and its cost is one image

#### Scenario: Bytes that cannot be read are drawn again

- **GIVEN** a draw whose bytes no image could be made from
- **WHEN** the render is attempted again
- **THEN** it finds nothing stored and draws again

### Requirement: A drawn image's stored bytes are deleted

The image model's stored bytes SHALL be deleted once the image is current. Bytes that nothing deleted, as after a
render that failed for good, SHALL be deleted within two days.

#### Scenario: The stored bytes go once the image is current

- **WHEN** a render succeeds and the Topic shows its new image
- **THEN** the model's stored bytes are deleted, and the original and its six derived files are the objects left

#### Scenario: A failed render's stored bytes go in time

- **GIVEN** a render that drew and stored its image's bytes and then failed on every attempt to upload the derived files
- **WHEN** two days pass
- **THEN** the pending deletion recorded with the stored bytes has deleted them
