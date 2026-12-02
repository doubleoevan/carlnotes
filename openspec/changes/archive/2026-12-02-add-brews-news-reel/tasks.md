# Tasks

## 1. Names, contracts and eligible chapters

- [x] 1.1 Update the domain-model skill’s News Event row and naming rules. Define Topic updates as the read-only Brews News list and Updates as the reading-budgeted unread list built by `read_updates`. Record `homeTopicUpdates`, `profileTopicUpdates`, `teamTopicUpdates`, shared `topicUpdates`, the three `recentUpdatesVideo` names, `chapterPlaylistPlayer`, and the customer-facing “Brews News reel”.
- [x] 1.2 Extend the news response, typed client and shared list state with window-wide availability. Test existing payloads, cached first pages, cursor reuse, and a picker change while another window is loading in the current news and hook tests.
- [x] 1.3 At publish, store when the opening music ends and the closing music starts, including explicit absence of either theme. For older episodes derive bounds from stored chapter times alone using the 60-second themes, speech start at 40 seconds and outro start 20 seconds before the last word. Extend `podcastEpisodeAudio.test.ts` and film timeline fixtures for one or both themes, neither theme, a short chapter trimmed to nothing, and a legacy final chapter with a missing Finding. Assert that availability and playback use the same bounds.
- [x] 1.4 Share the eligible-chapter read between existence and playlist selection. Extend `readNews.test.ts`, `newsRoute.test.ts` and `news.smoke.ts` for every window edge, invite dates, removed episodes, filtered Findings, inaccessible Topics, a match beyond page one, and a nonpositive trimmed range.
- [x] 1.5 Deduplicate by Finding, use deterministic Topic and chapter ordering, rank the spoken Topic names, end the reel at a whole chapter near 600 seconds. Verify ties, newer unplayable narrations, exact cap, oversized first clip, and zero or two bookends.
- [x] 1.6 Compare the first-page query count and plans on representative development data. Record plans for no match, late match and a busy week. Confirm the existence query stops on its first match without sorting a playlist or fetching media.
- [x] 1.7 Rename the current home/profile list, types, modules and client functions to Topic updates. Add the three typed read paths and preserve the frozen 0.1.0 paths, route keys and response fields at their adapters. Extend the existing client/route tests and run the contract freeze check. Verify legacy MCP reads and analytics still use their published identifiers.
- [x] 1.8 Reuse the existing team news group for one Team’s owned and shared Topics and include the week’s first page in its team page read. Extend the existing news route/read tests, team page read tests and news smoke fixtures to cover published Podcast Episodes, published Topic Posts, Comments, reactions and kept Findings. Check event time and tie order across pages, visible reaction counts and timestamps per Comment, individual reactions on other targets, block and visibility filters, and all three windows. Cover unrelated Topics, member-authored events, personal group deduplication, public and private Teams, active and pending members, and an updates failure that leaves the page usable.
- [x] 1.9 Exercise the team reel using the same selection fixtures and integration suites as home/profile. Include a new narration of an older Finding, a later-page clip, duplicates across episodes, stable ordering, cap and sign-off and a Team with no ready film. Verify identical access for header availability, playlist, captions and bookends after the Team loses a share or member.

## 2. Speech, cache and billing

- [x] 2.1 Compose fixed Carl and Vienna turns for every window and sign-off. Extend the podcast theme mixer with a short ducked sting. Verify both audio outputs with a synthetic speech/music fixture passed through ffmpeg and retain the ordinary episode mix tests.
- [x] 2.2 Add the press-only preparation and authorized status/media reads, worker job and private object storage. Verify the key across devices, changed ranges/order/names, renewed URLs, different users, different public pages, a revoked permission and a stale window request.
- [x] 2.3 Implement recording ownership, concurrent job reuse, per-bookend recovery and object cleanup. Race two presses and retry a failed mix/upload or timed-out call. Assert paid work and its spend entry cannot be silently repeated.
- [x] 2.4 Enforce the approved monthly and daily cutoffs, public generation rate limit and payer rules before each new speech call. Extend the existing cutoff and recorded-spend tests for signed-in, visitor, admin, cross-midnight, cache-hit, partial failure and clips-only cases. Update the DB, pipeline and worker guides beside their new entry points.

## 3. Shared playback and Finding feedback

- [x] 3.1 Extend the existing dialog/player with the ordered controller and two platform media slots. Verify start, preload, boundary handoff, holding a frame while buffering, segment seeks, pause, close and stale callbacks in adapter and player tests.
- [x] 3.2 Map relative time to film time, clip WebVTT cues, and retain native caption timing, mute, playback rate, seek bar and poster. Test offset and spanning cues, switching between episodes, and both transitions between speech and film.
- [x] 3.3 Link the episode title and reuse the episode page’s recording credit. Use the existing consumed signal with a playback cause. Extend feedback and player tests for natural completion, repeats, seeking, skipping, visitors, and no synthetic dismissal or open.
- [x] 3.4 Separate speculative media preparation from actual counted plays. Extend existing play, progress and completion tests so a hidden preload sends no count, a partial reel clip cannot complete an episode, and a one-range chapter play can finish the original film.

## 4. Existing controls on web and mobile

- [x] 4.1 Extend the shared news heading and Play button adapters. Reuse the dialog preload, CoffeeLoading, poster and close/focus behavior. Add variants beside the current NewsList and dialog stories for ready, pending, clips-only, stale-empty, failed and duration-limit states.
- [x] 4.2 Place the existing film button before each play toggle in both tables and compact chapter rows. Add comparable chapter variants beside the current video-button and episode player stories in both apps. Verify equal sizing, ready-film visibility, stored chapter start, and uninterrupted playback to the film’s end.
- [x] 4.3 Use the existing film timeline for clip navigation. Compare the news header, chapter rows and dialog in web and native stories at 375 pixels and desktop width, light and dark. Record paired captures, check the left-aligned second row on phones, the right-aligned periods on desktop, and cell padding, and fix any clipping, drift, or focus loss.
- [x] 4.4 Document the shared playback controller and thin adapters in the affected workspace guides. Confirm the package boundary, component parity and mobile client parity checks accept both platforms.
- [x] 4.5 Pass the same Topic updates list to web and mobile TeamSections above the cards, mirroring ProfileSections. Extend the existing TeamSections and list stories for public/member/empty Team windows. Compare their header, surrounding spacing, reel dialog and buttons with the profile at 375 pixels and desktop width in both themes.
- [x] 4.6 Add Home above Topics in shared `UserMenuItems`. Put its existing `Divider` after the group so the order is Home, Topics, Specials, divider when Specials ships separately. Until then verify Home, Topics, divider with no empty row. Map the Lucide Home icon in both adapters. Extend the existing web `UserMenu`, narrow `HeaderMenu` and native `UserMenu` stories or tests for order, active state, close and navigation. Compare icon sizing, spacing and divider at 375 pixels and desktop width in light and dark mode.
- [x] 4.7 Present Popular topics directly above Staff pick topics on the web Topics page and native Topics tab. Extend the existing shared feed and native row tests and TopicFeed story. Verify exact heading case, visual and accessible order, per-section ranking, signed-in and visitor expansion, and no-JavaScript order. Check the other pages’ featured card labels and the loading placeholder.

- [x] 4.8 Remove the admin audience dropdown from profile Brews News on web and mobile. Cover the admin’s recap and window picker in Nightshift. Preserve visitor reads for existing clients.

## 5. Integration

- [x] 5.1 Exercise a cold and cached reel on iOS Safari and an Expo development build on iOS and Android. Check frame and audio handoff, captions, buffering, close during recording, supported fullscreen/PiP and ordinary single-film playback. Record device and result.
- [x] 5.2 Run the extended personal and team updates smoke fixtures with stubbed speech, the existing film/player regression suites, the changed visual stories and `bun run check`. Validate the change with `openspec validate add-brews-news-reel --strict` and confirm the frozen mobile contracts still pass.

- [x] Reuse the updates card for profile and team loading, generate reader-scoped notes, share episode and chapter pills, and retain the existing Video dialog across internal navigation.
- [x] Reveal Carl’s Brews News and Specials notes word by word on web and mobile, preserving layout and the full text for reduced motion and assistive technology.
- [x] Reuse the episode recording credit beneath the linked episode title and show available chapter pills beside the source metadata at the top of the Finding popup.
- [x] Keep the playing film in the front dialog during navigation and film changes. Start captions off and carry the reader’s choice between reels and films.
