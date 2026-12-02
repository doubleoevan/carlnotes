# Brews News reel and chapter film buttons

## Context

The news cursor fixes the end of a rolling hour, day, or week. `readNews` loads the profile audience and eligible Topic groups before paging five News Events. Its episode payload covers only the displayed rows. Own and visitor first-page reads have distinct 60-second caches. Both apps use the shared news list on home and profile pages.

A published episode has chapter positions, Finding IDs and times in the joined film’s audio clock. A filtered Finding leaves a chapter with a null Finding ID. The web film player owns a long-lived video element for picture-in-picture. Expo’s adapter owns one native player and uses its embedded subtitle track. Both use the shared podcast player state.

## Goals / Non-Goals

Use one Video dialog and one set of controls for a single film, a chapter start, and an ordered reel. The only media generated for the reel are the intro and outro audio. The existing episode MP4s, captions, and chapter times remain the sources for playback. Reel exports and MCP tools are outside the proposal.

## Decisions

A Team’s Brews News lives on its team page. Anyone can read a public Team’s updates from public held Topics. An active member can also read updates from held Topics they may open. A private Team’s updates require active membership. Personal updates keep their own, team-held and subscribed groups. The payer and cutoff behavior below are approved.

### Three reads, one list

Use `homeTopicUpdates`, `profileTopicUpdates`, and `teamTopicUpdates`. Name the typed clients `fetchHomeTopicUpdates`, `fetchProfileTopicUpdates(profileUserId, …)`, and `fetchTeamTopicUpdates(teamId, …)`. Use `TopicUpdatesList`, `TopicUpdatesWindow`, and `TopicUpdatesResponse` for the shared pieces. Keep the reel names `recentUpdatesVideo`, `recentUpdatesVideoIntro` and `recentUpdatesVideoOutro` and the controller name `chapterPlaylistPlayer`. “Brews News” and “Brews News reel” are the customer-facing names.

The current profile calls `fetchProfileNews` at `/api/profiles/:userId/news`. Its page read includes the week’s first page as `news`. Both apps pass it to `NewsList` through the `newsList` slot in `ProfileSections`, before the card sections. Mirror that structure in `TeamSections`. Inject the same renamed component with the same outer spacing, seeded from the team page read. A failed updates read leaves the rest of the page usable. A permitted empty Team shows the usual empty window. A reader without team-updates access receives neither section nor availability.

Expose the three reads at `/api/home/topic-updates`, `/api/profiles/:userId/topic-updates`, and `/api/teams/:teamId/topic-updates`. Use `profileTopicUpdates` and `teamTopicUpdates` for the respective page-read fields. Keep a single implementation behind the new names and earlier wire adapters. The 0.1.0 contract snapshot records `/api/news`, the profile news path and response keys. Existing clients, the published `read_news` MCP tool and stored analytics strings keep their contracts. Reserve `buildUpdates`, `read_updates` and `POST /updates` for the existing reading-budgeted list of unread Findings. Building that list marks Findings read. Fetching any of the three Topic updates lists is read-only.

Give the existing team group in `apps/api/news/newsEventRows.ts` the visible IDs of Topics one Team owns or holds through a share. Reuse its five News Event kinds, window predicate, pagination, block filters and visibility checks. Order by event time descending. At the same time the order is published Podcast Episode, published Topic Post, Comment, reaction, then kept Finding. Break remaining ties by ascending record ID. Group visible reactions on a Comment into one row at its newest visible reaction time. Reactions to other targets retain individual rows.

The personal reader assigns a person’s own activity to their own group first. A standalone Team has just the team group, so include an otherwise eligible member-authored event once even if it also appears in their personal own group. Use the existing held-Topic relation in `apps/api/team/teamPage.ts`. Pending invitations and join requests grant no member-only updates. Reel selection separately uses the episode’s publication time, so a new film narration can qualify when its Finding predates the window.

Keep the read kind, target ID, reader and audience in the cache and cursor identity for pagination and media preparation. A public Team’s cache holds only public data. For a signed-in non-member apply the reader’s own visibility and block rules. Recheck active membership, held Topics and episode access before serving clips or speaking Topic names. A public Team becoming private, removing a share, or leaving a Team invalidates the former access path.

### Reel playback and billing

| Decision | Behavior | Reason |
| --- | --- | --- |
| What plays on screen | Use the Carl and Vienna podcast card and the film’s opening zoom in, then its closing zoom out. Animate the still in the client. Honor reduced motion. | The existing illustration and framing identify the hosts. A server render would add an encode to every new reel. |
| Who pays | The signed-in user who presses Play pays for new speech on their podcast budget. Visitors share one platform-funded pair per public profile or Team, window and ordered list. | A member can open somebody else’s profile or Team. That click should never spend the profile or Topic owner’s money. Visitors can use the same Play button. |
| What happens at a cutoff | Play an authorized cached pair. On a cache miss, play clips alone when the applicable budget is spent. Apply the free daily podcast cutoff to new visitor speech as well. | Films are already paid for. The cutoff reveals no budget information. |
| What appears while recording | Open the Video dialog on the press. Show its existing `CoffeeLoading` in the film frame with the centered “Steeping…” label and an operable close. On a speech failure, start the clips. If the clip list itself fails to load, show the dialog’s failure state with the existing Retry button. | A cold open gets immediate feedback. A failed speech call should never cost the reader the films. |
| How the header knows | Add `hasRecentUpdatesVideo` to the same Topic updates response. One short-circuiting existence query on a fresh window uses the same eligible-chapter relation as Play. | A qualifying chapter can be on page seven. Loading a playlist, checking every episode separately, or starting speech from the updates read would make every page load pay for playback. |
| What must be new | Add the ordered playback controller `chapterPlaylistPlayer` in shared core and a second media slot in each existing film adapter. Extend the existing buttons, dialog and player with modes or props. | The current player represents one episode and one position. Neither a second dialog nor another set of controls is necessary. |

### Window, selection and availability cost

For home and profile, start from the groups that `loadNewsTopicIds` resolves today. For a Team, start from that Team’s visible held Topics. Use the existing window predicate `since < publishedAt <= until`. Apply the episode access rules to the actual listener, including applicable invite activation, and the Finding visibility rules. Keep the target, selected audience and authenticated caller distinct, including explicit visitor reads from existing clients. The web and mobile profile pages use the current reader’s access automatically. Never take an eligible Topic list from the client.

Join published episodes to ready films with a playable key and to chapters with a visible, retained Finding. Intersect the interval with the music-free bounds before deduplication. Keep the newest eligible episode per Finding. Break equal publication times by episode ID, then chapter position ascending and Finding ID. Order Topics by latest qualifying publication, then Topic ID. Within each Topic use the same clip order. Rank the intro’s Topic names by distinct selected Findings across the whole window, breaking ties by reel Topic order.

Existence needs none of the ranking, sorting, grouping, audio, or captions. Use the episode Topic/publication index and the episode keys on films and chapters. Empty Topic groups can answer false immediately. Share the boolean in the existing audience-specific first-page cache and carry it for the selected window across pagination. A Team cursor rechecks eligibility against its current held Topics. A missing field in an old response hides Play until fresh data arrives. Recheck access and eligibility on Play even if the cached boolean was true. If no clips remain, the dialog shows an empty state and starts no work. Verify query count and compare plans with `EXPLAIN (ANALYZE, BUFFERS)` for an empty window, a late match, and a busy week on representative development data. No latency measurement is claimed here.

### Music and the ten-minute cut

Both shipped theme WAVs run 60 seconds. With both present, `podcastEpisodeTheme.ts` starts speech at second 40 and starts the outro 20 seconds before the last word. For a last word at second 340, the clean interval is [60, 320). A chapter at [40, 115) plays [60, 115). A chapter at [290, 340) plays [290, 320). Trimming can remove spoken words along with the mixed-in music. The direct chapter film button always uses the original chapter start and soundtrack.

At publish, save the opening music’s end and the closing music’s start from the episode’s mix, including explicit absence of either theme. For an older episode without saved bounds, use the historical mix: speech starts at 40 seconds and both themes last 60 seconds. The opening music ends at 60. The closing music starts at `max(0, lastWordSeconds - 20)`. Read the last word from the final chapter’s stored end on the episode clock, before filtering chapters by Finding or access. This time already includes the 40-second lead. Both availability and selection use this calculation from metadata alone. Clamp to the film and skip empty intersections.

Compose the bookend dialogue from short, fixed two-host turns and authorized Topic display names. The intro says “this week”, “today”, or “this hour” and names up to three Topics. The outro signs off. Reuse the existing Carl/Vienna speech call and the podcast ffmpeg mixing path with a short-sting option. Trim the sting to the bookend, fade it, and keep it at the existing ducked speech level (−18 dB). The episode’s normal 40-second lead would overwhelm a few sentences. Produce one mixed audio object per bookend and expose the spoken text as captions. Reuse the hosts illustration composed by `loadPodcastCardStillPng` as a web-sized shared still, with the film zoom rate and limit available to both clients.

Use actual trimmed clip and bookend durations. Take the longest ordered prefix whose total with the two recordings fits in 600 seconds. Always include the first eligible chapter whole. A clips-only reel uses the whole allowance for chapters. Playback ends at the sign-off.

### Cache, access and spend

A Play request identifies home, profile or Team, the selected audience, window and window anchor. Validate the anchor against a server-issued current window before it can start paid work. The server selects the list and hashes its ordered episode, chapter, Finding and Topic identities, time bounds, media revision, and spoken Topic names. Include a version for the voice, script and mix. Exclude signed URLs, play progress, ratings, page number, and the clock when they do not change the list.

Use the authenticated user, target, window and hash for private reuse across devices. For signed-out visitors use a distinct public-profile or public-Team key with its window and public list hash. Cache media objects behind access-checked reads. Recompute eligibility before issuing short-lived media URLs or serving a previously generated intro containing private names. Stop unused media and clear pending loads on account or audience change. A hash is never an access credential.

Coalesce concurrent presses across replicas using one durable recording job per key. Check for completed audio before initiating each paid step. Persist each successful recording separately so recovery can finish an upload or missing outro without rerecording its partner. Record each actual paid call at the time incurred, including one followed by a mixing or upload failure. Make retries of the charge write idempotent. An ambiguous provider outcome requires reconciliation before another paid attempt. Reclaim abandoned temporary objects and expire unreachable bookends when their source windows age out.

Use the caller’s key, monthly podcast cutoff and remaining budget for signed-in speech. Keep separate spend kinds `recentUpdatesVideoIntro` and `recentUpdatesVideoOutro` with no fabricated episode or Topic. Count user rows in Podcast Episode spend once. The UTC free-plan sum already limits membership by plan and role. Visitor rows use the platform payer and stay in platform spend. A public cache miss shares a job across visitors and passes the existing caller/address limit and free daily podcast cutoff before spending. If a limiter or budget disallows new work, serve clips. Check each paid step. A cutoff or failure between recordings preserves paid audio for reuse and plays the clips-only version for that request.

### Playback and component reuse

| Existing component | Extension |
| --- | --- |
| Shared `NewsList.Heading` (becoming `TopicUpdatesList.Heading`) and both adapters | Home, profile and Team use the same heading. Place Play beside the title and place the period picker on a second line at the left on narrow screens, or at the right edge on wider screens. The loading card uses this same header. Keep Play independent of expansion and window selection. |
| `PodcastEpisodePlayButton` | Add an explicit Play action and accessible label for the window without requiring a fake episode for its tooltip or loading state. Use the same Play icon, focus ring and button size. |
| `PodcastEpisodeVideoButton`, `PodcastEpisodeChaptersTable`, compact `PodcastEpisodeChapters` | Add a chapter start and an icon treatment that matches the adjacent play toggle. Use Clapperboard, `PLAY_BUTTON_CLASS`, `PLAY_BUTTON_MUTED_CLASS`, phone/desktop sizing, and the native counterpart. Both table title rows already use `gap-3`. Copy the compact row’s own gap and symmetric cell padding. Stop the press from opening the Finding note. |
| `TopicVideoDialog`, `ReturnedTopicVideoDialog`, `TopicVideoPlayer` | Extend the shared dialog input to distinguish an episode, chapter start, or news window. Use the existing lazy export and preload from `ReturnedTopicVideoDialog` on web. Expo already presents the shared dialog in a focus-restoring Sheet. Add equivalent press-time preparation there. Preserve title placement, width, close, loading and PiP return. |
| `PlaybackControlButtons`, existing Nightshift Button, seek bar, poster and caption controls | Use the film’s centered play/pause overlay and segmented seek bar. Each reel segment maps to its source episode and chapter. The web preview opens the existing source tooltip, including its episode link. The app shell owns the open player across internal navigation. |
| Episode title and recording credit | Link to the active chapter’s episode in the highlight color. Reuse the episode header’s recording credit on the next line. |

Do not add one-off margins, translate offsets, synthetic episodes or a parallel chrome component. Compare the existing and new stories side by side at 375 pixels and desktop width in both themes. Preserve touch targets, keyboard focus, screen-reader labels, and focus on return from the dialog.

`chapterPlaylistPlayer` accepts ordered film ranges (authorized video and caption sources, absolute bounds and chapter metadata) or spoken bookends (one audio source, captions and the hosts’ still). Own the current index, elapsed range time, and readiness in shared core. A direct chapter open supplies exactly one range from its stored start to the real film end. It retains episode-clock progress and normal film completion. The reel uses range-local time. Translate seeks back to source time, intersect cues with the active range, and clear the previous item’s cues. Expo’s embedded tracks stay on the source clock. Keep captions, speed, mute, fullscreen and supported picture-in-picture behavior in their existing controls.

Prime the media path on the original press. Use two inline video elements on web and two Expo video players with mounted views. One plays while the other loads muted, seeks to the next start, and waits for a decoded frame. Retain the outgoing frame or hosts’ still until that frame is ready. Gate audio, caption events and completion by the active slot. If the network stalls, hold the frame. If Safari requires a second interaction after asynchronous generation, show the normal poster Play control. Release both slots on close, except a supported PiP session intentionally retaining playback. Prevent a late callback from starting playback after close. Only the active media owns audio focus, system controls or the docked player.

A normal film GET already counts a listener. Prepare the next clip through an authorized, uncounted media resolution and record the actual start under existing play-count semantics. A partially played reel clip never completes an entire episode. On natural completion send the existing consumed mutation once for a signed-in listener. Extend its existing write path with playback as the cause. Today `setFindingsConsumed` treats a never-opened Finding as dismissed. A watched chapter should write consumption without inventing a dismissal, page open or duplicate signal. A skip, scrub to the end, preload, bookend, or visitor play writes no consumption.

## Risks / Trade-offs

- **Media handoff on real devices.** Storybook cannot prove a frame swap in Safari or Expo. Verify first frame, audible handoff, seek, captions, interrupted loads and close on iOS Safari and an Expo development build, including Android. Exercise native fullscreen and supported PiP during a handoff.
- **Play can outlive the news read.** If visibility changes, refresh authorization and drop unavailable clips. Never speak a revoked Topic name from an old cache entry. Render a recoverable empty state if none remain.
- **375-pixel layouts.** The current heading wraps and the wider chapter table is not the only chapter list. Verify both table and compact variants with long titles. Keep the picker operable and the film/play pair aligned throughout.
- **Public recording cost.** The platform funds shared visitor recordings. The public cache and address limit reduce duplicate work. The free-plan cutoff gates generation while platform charges stay in platform spend.

## Signed-in user menu

The desktop web, narrow web and native user menus render the same `UserMenuItems`. Order the first group as Home, Topics, Specials, then the existing `Divider`. Put the divider after the group so the separately shipped Specials item can occupy its position after Topics. Until it ships, render the two available links and the divider without an empty row. This change adds Home. The separate change supplies the Specials item, icon and destination. Map Home at `/` to the Lucide Home icon in web’s `UserMenu` and native’s `MenuLink`. Use the existing icon size, gap, padding, close-on-navigation action and exact-path selected treatment. Exercise the desktop `UserMenu`, 375-pixel `HeaderMenu` and native `UserMenu` stories.

## Topics directory

On `/topics` and its native Topics tab, show **Popular topics** followed immediately by **Staff pick topics**. Keep the existing `home` section key and the admin’s ranking within it. The feed currently delivers `home` before `popular`. Apply the directory order in one shared presentation step used by both apps and the server-rendered page. Account for the mobile loading placeholder. The title lookup in `topicFeedLabels.ts` is also used by an MCP view, so scope the directory copy to its intended callers. The signed-in home and profile/team featured card headings have separate uses. Preserve the accordion choice after a user opens or closes a section. For visitors the previously featured section still starts expanded in its new position.

## Migration Plan

Add backward-readable contracts and publish-time music bounds first. Verify the metadata-only fallback with legacy chapter fixtures, then verify cutoffs and query plans before enabling the header. Deploy the worker and API before either client. Old clients ignore the additive field. To roll back, stop starting new jobs and omit reel availability. Existing episode and chapter audio entry points continue to work. Retain incurred spend and remove expired recording objects through the normal deletion path.

## Development verification

The development news smoke used the same public, shared and private Topic fixtures for the Team read and the reel. PostgreSQL returned a top-level `Limit` in all three measured plans. The no-match window returned zero rows in 0.117 ms with 3 shared-buffer hits. A window whose matching Topic came later returned one row in 0.191 ms with 38 hits. The busy week returned one row in 0.238 ms with 38 hits. The Team’s first page issued 17 statements and its cursor page issued 13. These counts include Finding details, action permissions and the check for changes to Team shares or membership. Timings describe this fixture run.

Chrome showed the Team heading and Play button above the left-aligned periods at 375 pixels and beside right-aligned periods at 1280 pixels in light and dark mode. Closing the dialog while it was preparing returned keyboard focus to Play. The Android development build showed the same heading, the chapter button and the signed-in user menu at 375 logical pixels in both themes.

On an iPhone 17 simulator running iOS 27.2, Safari and the Expo app played the cold and cached Nightshift reels through the closing line. The Pixel 10a emulator also played the cold reel through the closing line. Both native builds played and paused an ordinary public episode film. Chrome clipped a four-second subtitle cue to the two seconds inside the selected chapter.

On a real Team reel, Chrome originally left the outgoing chapter in picture-in-picture when it ended at 180.56 seconds. After the fix, the same floating window showed the next chapter playing. On Android, a session refresh originally unmounted the player and left the floating window white. The Pixel emulator now shows moving frames and produces audio on both sides of the chapter boundary. Returning to the app restores the same playing reel. A physical phone was unavailable for a listening check.
