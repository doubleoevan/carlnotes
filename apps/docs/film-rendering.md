# Animated film chapters

A version 4 chapter uses the original FFmpeg shot encoder. Its input is an approved still or a silent, reviewed
animation of that same artwork. Use `TOPIC_VIDEO_REVIEWED_ANIMATION_DIR` for additional operator-reviewed WebM loops.
Name the file after the SHA-256 of the original source bytes. In the bundled host illustration only the steam moves.
For eligible public Finding pictures without a loop, the worker sends up to ten thumbnails with numbered close-ups
in one vision request per chapter. Selection has a 75-second model deadline. A failed request keeps the original
montage. The private video scene plan saves confirmed regions for retries. If a picture in that plan is no longer
approved, a retry plans the chapter again from the pictures approved now and sends no second vision request. The
vision requests add model usage beyond the reviewed-loop benchmark below. The worker screens frames from each second
before caching a generated animation.
The Three.js software-graphics smoke checks the tools used to review reusable scenes.

## Animation pilot limits

These settings apply as of November 18, 2026. When changing a limit, update its code and this guide together.

| What is limited | Current setting | What counts |
| --- | --- | --- |
| Video generation per account | Free 1, Plus 3, Premium 7 per UTC calendar month. Admins have no monthly shot limit. | Each distinct illustration counts across all the owner’s Topics. Reuse is free. CarlNotes pays for the first Free shot each month. Additional admin shots use the owner’s model key and budget. [Plan settings](../../packages/contracts/plans.ts) · [Monthly reservations](../../packages/db/topicVideoAnimationQuota.ts) |
| Video generation per film | Up to one five-second animation | A submitted request keeps its slot even if the response is lost. A retry can reuse a completed clip. [Film reservation](../../packages/pipeline/topicVideo/generatedAnimationStorage.ts) · [Provider request](../../packages/models/chapterPictureVideo.ts) |
| Local animation effects | Up to eight distinct pictures per film | The animation model can inspect up to ten candidate pictures per chapter. The renderer applies the selected effects locally and stops requesting selections once it reaches eight. [Effect limits](../../packages/pipeline/topicVideo/pictureAnimation.ts) · [Chapter selection](../../packages/pipeline/topicVideo/renderVideoScene.ts) |
| Host steam | Available on every plan | The renderer reuses the bundled loop for the matching studio illustration. It uses neither allowance. [Host animation](../../packages/pipeline/topicVideo/reviewedAnimation.ts) |

## Worker operation

New episodes render at version 4, with animated chapters, unless `TOPIC_VIDEO_ANIMATED_CHAPTERS` is `false`. The
workflow records the version at dispatch. To pause new version 4 admissions, set `TOPIC_VIDEO_ANIMATED_CHAPTERS=false`
in Doppler and restart the recording worker. Keep compatible film workers polling until the admitted attempts drain.
The existing backfill continues to target montage versions below 3. Each animated attempt uploads distinct keys.
The current ready film serves until the replacement and captions are ready together. To resume, remove the setting
and restart the recording worker after verifying the captured frames and queue latency in QA. A dedicated film worker
with zero concurrency stays idle until restarted with a positive value.

The sweep's reaper starts a film's render again once if its workflow is lost, at the version that the sweep's own
environment names. Set the setting in Doppler, where the recording worker and the sweep's job both read it, so a
paused worker and the sweep agree.

A poster rebuild checks that the published chapter video came from the same scene plans and approved artwork it
can read now. If the record is missing, the artwork changed, or the previous poster appeared in a chapter, the worker
re-encodes the chapters with the currently approved pictures and any cached animation. The replacement keeps the
published narration and captions. Only the intro and sign-off count toward the owner’s render cost. If a newer full render publishes during a rebuild, its film wins and the superseded rebuild
records no publication event.

The isolated Northflank US West benchmark rendered a 623.88-second recording on 4 vCPU and 8 GiB. The montage
took 202.10 seconds. Adding reviewed animation took 214.22 seconds. Both films contained 14,973 video frames, AAC
narration and embedded captions. At $0.133 per allocated hour, the active compute was $0.00747 and $0.00791.
The render reused the audio and images and made zero provider calls. The animated render reached 398.5 MiB of
sampled anonymous memory and 251.6 MiB of workspace. One continuously allocated worker costs $95.76
per 720-hour month at this rate, including idle time. Film length, shot count and animated shot count affect render time.

New film renders and poster rebuilds check resident memory across the worker process tree and allocated space in the attempt directory every second, and again before upload. The defaults are 6 GiB of memory and 1 GiB of temporary disk. Set `TOPIC_VIDEO_MEMORY_LIMIT_MIB` or `TOPIC_VIDEO_DISK_LIMIT_MIB` to lower either limit. An exhausted attempt aborts its downloads and encodes and removes its workspace before Temporal retries.

Provision `temporal-films` on `nf-compute-400` with 4 GB of temporary disk, 64 MiB of shared memory and a
180-second termination grace period. Both the film benchmark and the graphics check ran on this plan with 2 GB of
disk and one render at a time. Set `TOPIC_VIDEO_CONCURRENCY=2` on the service: a render is about two cores wide, so
two fill the four cores, and the disk holds three attempts at once at 1 GiB each, two renders and a rebuild. Scale
the service from 1 to 4 replicas on `carlnotes_film_demand` at a target of 2, which each replica serves at `/metrics`
on `WORKER_METRICS_PORT`, 9464 by default. Use the same image, production configuration and Temporal namespace
as the main worker. Start it with `bun run temporal:films`. Confirm the film, rebuild, and backfill queues show its
poller before switching `temporal-worker` to `bun run temporal:main` and registering the updated release pipeline. Each release brings up
the compatible film worker before the main worker can dispatch the new version. Keep the compatible image
available until outstanding version 4 tasks have drained. Removing the admission setting rolls new episodes
back to the montage. Ready films continue playing.

After checking new-film demand, `bun run films:backfill --episode <published-episode-uuid>` requests one ready
episode upgrade. An occupied live queue, a missing episode or a film already at version 4 yields a skip.
The backfill has no automatic list of animation upgrades. Recheck the long-film and scan/audio tests at any new
worker size before enabling admissions there.

A render holds one of the replica's render slots only while it encodes. It gives the slot back while it waits on a
provider for an image, a chapter's plan, or a clip, and its 3.8-hour deadline starts once it holds the slot. Each
encoded shot is stored until the render ends, so an attempt that a deploy, a scale-down, or a kill interrupts costs the
shot in progress: the next attempt downloads the stored shots and encodes the rest. A worker shutdown uses none of a
render's three attempts. A film's row is written on the `episode-video-writes` queue as soon as its render is queued,
by a `temporal-worker` replica, so a film that waits for a slot already shows as rendering. The backfill starts no
render while a new film waits for a film Worker.

## Inspection films

An inspection podcast episode's film draws its chapters from the visuals that its publish stored in
`episodes.inspection_visuals`, apart from the script. No route returns them. A render and a rebuild read no repository
snapshot, fetch no Resource Image, draw no generated image, and make no model call for a chapter, so an inspection's
film uses neither animation allowance. [Stored visuals](../../packages/pipeline/topicVideo/inspectionVisuals.ts) ·
[Chapter pictures](../../packages/pipeline/topicVideo/inspectionChapterImages.ts) ·
[Chapter shots](../../packages/pipeline/topicVideo/inspectionChapterShots.ts)

- **Diagrams.** The architecture read's graph becomes D2 text, which the `@terrastruct/d2` WebAssembly package renders
  to svg with no network request and resvg draws to a png in Karla. A finding chapter shows its lit slice, and the
  architecture chapter of an Inspection with no finding to narrate shows the map's groups one more at a time.
- **Code stills.** A finding's shown lines at the pinned commit, or its fix sketch, highlighted by Shiki in the
  Nightshift syntax colors and set in IBM Plex Mono.
- **Timing.** Each chapter cuts where each of its parts starts in the audio, never at a caption break. Its last 3
  seconds show the host illustration with its steam.
- **Motion.** A finding whose narration is a request flow moves a dot along its lit edges. A repeated call pulses
  between the lit and the plain diagram. Each plays as a short loop through the shot encoder's reviewed animation input.
- **Fallbacks.** An edge path that cannot be read lights the edges in order. A motion that fails leaves the static
  still. A still that fails to draw shows the host illustration with its steam. None of these fails the render.
- **Chapter markers.** The film includes each chapter's title as an MP4 chapter, and a rebuild keeps them. MP4 starts
  its first chapter at 0, so the first marker also covers the intro. A Scan's film has no markers.

A 52 minute inspection film of 21 chapters rendered in 5 minutes 42 seconds in a container limited to 4 CPUs and 8 GiB,
as `temporal-films` is, against the render activity's timeout, now 10 hours an attempt. Its temp disk peaked at
168 MiB, under the 1 GiB limit, with the 50 MB audio, the 42 MB chapters part, and the 82 MB film. The film was the
chapters of an 8 minute inspection podcast episode repeated seven times. An inspection podcast episode now runs up to
150 minutes, so its film should peak near 500 MiB, still under the limit.
