# packages/client/

`aiAgentClient.ts` reads and dismisses connection nudges. `personalSourcesClient.ts` adds a verified connected agent to a Topic,
alongside its private reads, explicit deletions, selected imports, and email controls. These routes require a session.

`personalSourcesClient.ts` reads sender-specific shared-address guidance alongside Personal sources pages.

`personalSourcesClient.ts` reads receiving Sources and paged Personal sources items and sends explicit deletions.
`aiAgentClient.ts` reads grouped connections and API key metadata and creates or revokes credentials through
session-only account routes. The one-time key response must remain in the current display, never a store or cache.

`@carlnotes/client`, the typed api clients, one module per domain named `<domain>Client.ts`. `apps/web` imports them as
`@carlnotes/client/<domain>Client`, and `@carlnotes/core` reads `authClient.ts`, `profileClient.ts`, `pushClient.ts`,
`topicClient.ts`, and `topicFindingClient.ts`.

- `apiClient.ts` — the typed Hono client and the plain fetch beside it. An app calls `configureApiClient` once with
  the api base url and `showError`, and an app with no cookie jar adds `headers`, a function whose headers every
  request sends, read per request with the call's own credentials mode so a public read can leave the session cookie
  off, `credentials`, and `onUnauthorized`, which a 401 from any request calls. `apiClient()` returns the
  `hc` client over `AppType`, `fetchApi(path, init)` is the one plain fetch, at the base url with the configured
  headers and credentials, `toApiUrl` prefixes a path with the base url for a url the platform loads itself, such as
  an avatar image or an `EventSource`, `toReadRequestInit` leaves a public read's session cookie behind, and
  `showClientError` shows a message the way the app configured. Until an app configures it, a request goes to the
  page's own origin and an error goes to the console. `readApiErrorMessage` reads
  the api's error message from a failed response, and `ApiResponse` is the `ok`, `status`, `json`, and `text` of a
  response, the part the helpers read. Every response body is read through `readApiResponse(schema, response)`, which
  parses it with the contract schema through the app's `toResponseSchema` (the web configures none, the app passes
  `toTolerantResponseSchema`), throws `ApiResponseError` naming the route and never the body when it does not parse,
  and reports the entries a tolerant parse dropped to `onTolerantReadIssue`. A 426 from any transport calls
  `onAppVersionOutdated` with the rejection body, so the app opens its update notice, and the response still returns.
- `deviceTimeZone.ts` — `toDeviceTimeZone`, the IANA time zone of the browser or the device, read from `Intl` first,
  then from the read an app passes to `configureDeviceTimeZone` (the mobile app's `expo-localization`), then `UTC`. The
  chat and chat room clients send it with each message, and `@carlnotes/core` sends it with a schedule save.
- `authClient.ts` — the Better Auth client, typed by the api's `auth` through `inferAdditionalFields`. An app calls
  `configureAuthClient({ baseURL, plugins, headers, onAppVersionOutdated })` once at startup, before the first screen,
  and gets its client typed with its plugins back. Optional headers include native device descriptions through sign-in,
  and `onAppVersionOutdated` opens the app's update notice on a 426 from an auth request. `authClient()` returns that
  client to every importer, or the browser's own client, which sends its `/api/auth` requests to the page's own origin,
  if no app configured one. Configuring after a first use throws an error, and `resetAuthClient` drops the client for a
  test file that configures its own. `AuthClient` is the client's type as the shared code sees it. Beside them the
  signup-gate calls: `passSignupGate` for the web's Turnstile token, and `fetchAppSignupChallenge` and
  `passAppSignupGate` for the mobile app's attestation, the second through the auth client's own fetch, whose cookie jar
  keeps the gate cookie for the sign-up request.
- Most clients build on `apiClient()`. Some calls, and all of `chatClient.ts`, `flagContentClient.ts`, and
  `voiceClient.ts`, use `fetchApi` instead. `pageReadClient.ts` reads each page's one page read, its head with the page,
  and returns null for a 404, with `cardPagesQuery.ts`'s `toPageQuery` for a paged read's page value.
  `pageHeadClient.ts` reads an invite page's head. `updatesClient.ts` reads the day's recap. `topicUpdatesClient.ts`
  reads one page of the signed-in user's news or of a profile's, and `commentMentionClient.ts` reads the signed-in
  user's unseen Comment Mentions and marks them seen. `dashboardClient.ts` reads a Dashboard page's snapshot for one
  chart selection, the full one for its owner or a team's member, and the Google Maps settings. `topicPostClient.ts`
  reads a Topic's Topic Posts and one post, and creates, saves, publishes, and deletes one, returning why a write
  changed nothing. It also sets a post's place among its author's featured profile items, and for an admin its place
  among the home's featured items, with the rows the admin's dialog lists. `pendingWork.ts` sends a request again half a
  second after each 202, for up to 85 seconds, and then once more for the fallback. A publish and an inspection estimate
  go through it. `viewerCountsClient.ts` sends a topic page's view and reads a topic's or a podcast episode's counts, a
  public topic's through `toReadRequestInit` without credentials so the edge can cache them, as `dashboardClient.ts`
  does. `statusReadClient.ts` reads the status reads a page's poll sends in place of its page, a film's, a Topic Post
  Discussion's, a Topic's latest Scan's, and an inspection Topic's latest Inspection's, a public subject's without
  credentials, each null on a failed read.
  `scanCalendarClient.ts` reads the Scan Calendar's range through `fetchScanCalendar`, null on a failed read. `fetchRunningCalendarEntries` checks at most 100 entries per request.
  It sends a Schedule Change through `sendScheduleChange`, its Undo through `sendUndoScheduleChange`, and the
  schedule card's schedule through `sendTopicSchedule`, each returning the saved version or why the write was refused.
  `inspectionClient.ts` previews and creates an inspection Topic and starts an Inspection of one, each returning its
  body or its refusal, the preview's with the modules of a repository over the limit and the start's with the cents
  short. It reads a page of Inspection Findings, one finding by its id, null if the reader may not see it, and up to 50
  findings by id in one request. It sends a reader's thumbs through `showFailedWrite`, and sends mark fixed, dismiss,
  and restore, and for an editor it reads and saves the Inspection Repository's module paths and sends Check again.
  The owner can preview an unsaved model and selection without a start confirmation. A model-only save omits module paths.
  `topicTransferClient.ts` reads, sends, and withdraws the Transfer Offer of an Inspection, reads the offer's page and
  its estimates, and accepts or declines the offer.
  `fixPromptClient.ts` reads an Inspection Finding's Fix Prompt through `readFixPrompt`, and the export of the issues
  list's statuses through `readFixPromptExport`, each of which throws an error with the api's reason on a failed read.
  `userBlockClient.ts` blocks and unblocks a user and reads the block list, `pushClient.ts` registers and unregisters
  the phone's push token and saves one push preference, passing the token through and keeping nothing, `reportClient.ts`
  reads the admin console's open reports and resolves one, and `termsClient.ts` records the signed-in user's acceptance
  of the published Terms. `apiClient()`'s fetch calls the app's `onTermsOutdated` on a 403 whose body is the terms
  rejection, so the app opens its acceptance dialog.
  `voiceClient.ts` posts a recording as a `VoiceRecordingBody`, the browser's `Blob` or the app's `NativeFilePart`,
  which `apiClient.ts`'s `appendNativeFilePart` adds to a form as the attachment and avatar uploads do. It reads a
  spoken part's audio through the reader that `configureVoiceClient({ readSpokenPartAudio })` sets. The browser keeps
  the `Blob` default, and the mobile app reads the bytes and their content type.
  `voiceClientTestFixtures.ts` holds the voice tests' topic voice chat page and spoken question timings.
  `fetchTestFixtures.ts` holds `stubFetch` and `stubFailingFetch`, the fetch stubs the client tests share.
- A client returns values and never touches the browser. `billingClient.ts` returns the Checkout and Customer Portal
  urls, and the web app sends the browser to them; `apps/web/src/lib/inviteUrl.ts` builds an
  invite token's url on the page's origin; and an error shows through the `showError` the app configures.
- Imports: `@carlnotes/contracts`, and `@carlnotes/api` as types only (`AppType` and `auth`), plus `hono`,
  `better-auth`, and `zod`. Never `@carlnotes/core`, which comes after it, and never a server package. Universal: the
  root rule.
- Tests: `bun test packages/client`.

`topicFindingClient.ts` exposes Finding write helpers with named options: finding id, action fields, and optional `shouldThrowOnError`.
Default calls retain the existing failure message and resolve after reporting. Opt-in calls reject after reporting so optimistic clients can roll back.
`clientWrite.ts` owns this shared rejection and error-message policy for Topic and Finding writes.
Opening a Finding always keeps its background failure silent. `topicPageResult.ts` reads the responses for `topicClient.ts` and the shared podcast access gate. Topic-page results distinguish visible, gated, and missing responses from transport or server failures.
`fetchTopicPage` takes `isRelatedTopicsSeparate` for a signed-in page without its related topics, which
`fetchRelatedTopics` reads.
`sendFindingFeedback` also accepts named options and opt-in rejection, so a details panel only acknowledges a saved note and retains failed text for retry.
`topicFindingClient.test.ts` covers successful writes, HTTP and network rejection, silent opens, and failed page reads.

`socialClient.ts` reads and writes reactions and comment threads. A read throws an error on a failure. A write
returns its result: saved with the summary, or the comment and the shared comment slots, locked for one past its edit
time, or failed with Carl's words if the text was rejected. `shareComment` returns null if the write fails.
`fetchReactionSummary` reads one social target's summary for a list whose read came without it, and
`fetchMentionSuggestions` and `fetchSharedComments` return nothing on a failure.

`noteClient.ts` reads and writes notes through the existing endpoints. `fetchNote` and `fetchNotes` accept
`shouldThrowOnError` to distinguish retryable reads from missing or forbidden notes. Comments and badge reads reject
failures so consumers retain confirmed content. `sendNoteRead` returns whether the server accepted the read.
`noteClient.test.ts` covers these outcomes, including transport failures and read acknowledgements.

Native forms reuse the existing Topic, Team, profile, invite, and billing clients. Avatar and attachment uploads
accept a platform-built FormData body. Team member visibility and join-request withdrawal reject failed HTTP writes;
callers must retain their current state and show failure rather than report success.

`fetchTopicAttachment` downloads attachment bytes with the configured session headers and rejects failed access.
Native file viewing uses this client so it does not depend on a browser session.

A Topic or Team conversation returns a disabled, empty panel with HTTP 404 after access ends.
`chatClient.ts` accepts that response only without any turns, attachments, cursor, draft or edit permission.
`chatClient.ts` keeps the shared incremental UTF-8/NDJSON reader for `sendChatTurn`. The caller supplies a streaming
fetch and AbortSignal; native aborts can be plain Errors, so an aborted signal is authoritative. `chatStreaming.test.ts`
checks byte-split multibyte text, tool callbacks before EOF, and native cancellation. No transport retries a chat POST.
`onSaved` fires on the stream's `saved` line, and `onSuggestedReply` on a `suggestedReply` line that passes
`toSafeSuggestedReply`. `sendChatTurn` still resolves when the stream closes. The reader skips a line kind it does not
know, which `chatStreaming.test.ts` proves and the chat stream contracts' `lineKindField` relies on.

`podcastEpisodeClient` resolves audio through the existing authorized route with `Accept: application/json` and
refuses redirects. Only the returned HTTPS media URL reaches a platform player, without session headers. Sources
stay in memory. Episode/feed reads can opt into `PodcastEpisodeRequestError`: 401/403/404 retire access; transport
and server failures remain retryable. Legacy nullable defaults remain unchanged. Listen writes accept a retirement
signal, and `fetchApi` checks cancellation after asynchronous session headers, before dispatch.

`personalSourcesClient.ts` includes the sender-only current context and Topic-wide entry pagination used by both Personal sources popovers.

`fetchPersonalSourcesEmailSetup` is the read-only mailbox response used by the empty Personal sources hint. It creates no Source and has no setup UI.

`homeClient.ts` reads the home payload, and `topicImageClient.ts` is the editor's image block: the regenerate, the
render poll, and the upload of a multipart body. The four image uploads return `isImageUnchecked` with the image or the
poster.

`topicPostClient.ts` also starts a regenerate of a post's discussion. `chatClient.ts` lets a topic's chat page name
the Topic Post whose page it is open on, and sends the post's id with each question. `podcastEpisodeClient.ts` reads a
player id that names a Topic Post's discussion from the post, and resolves its audio on the post's route.

`topicMemoriesClient.ts` reads a Journal page and saves or clears feedback. Both apps call it through core.

`mediaStorageClient.ts` reads the storage origin for media connections before playback.

`topicUpdatesClient.ts` reads the home, profile and Team windows. The released home and profile paths remain in `newsClient.ts`. `recentUpdatesVideoClient.ts` prepares the recent updates video on a Play press, polls that recording and resolves private media for Expo.

`pageReadClient.fetchPlatformDashboardPage` reads the public platform Dashboard window and its initial Topics series. `dashboardClient.fetchPlatformDashboardSeries` reads the selection a chart switches to.

## Inspection reports

`readInspectionReportCard` in `inspectionClient.ts` accepts an optional coverage offset. Callers discard a page if its Inspection changed between requests.

## Skill Topics

`adminClient.ts` handles user search on web and mobile, web admin tables, account actions, settings and entry retirement with its expected digest. `topicClient.ts` sends manual package assignments.
