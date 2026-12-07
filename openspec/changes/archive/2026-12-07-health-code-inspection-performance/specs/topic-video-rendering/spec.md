# Spec Delta

## MODIFIED Requirements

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

### Requirement: A recorded Podcast Episode's film renders in full and bills its owner

A film's first render SHALL start for every Podcast Episode that publishes, whatever its owner's monthly spend. The
Podcast Episodes cutoff is checked when a Scan's Podcast Episode is planned. An inspection podcast episode reads no
podcast cutoff, because its Inspection's reservation holds 1,500 cents for the podcast episode and the topic video from
its start, as `spend-reservations` rules. The render and each rebuild SHALL add their cost to the monthly spend of the
user that the Podcast Episode bills. A rebuild for a new image SHALL NOT start once that user has passed the spend
cutoff that stops new Podcast Episodes, and the film that plays now SHALL stay.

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
