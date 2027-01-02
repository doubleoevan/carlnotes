# Mobile parity inventory

The web is the reference. This file is the reviewed inventory beside the checks: the api capabilities the web reaches
that the app does not, each with its reason or the prompt that owns it, the components each app builds on its own,
the page and action inventory with how each screen reuses the web, and the roles each action was verified with.
`bun scripts/check-client-parity.ts`, in preflight, reads the first table: a web-reachable capability missing from the
app fails unless a row names it, and a row fails once the app reaches its capability, so a shipped feature retires its
row in the same change. `bun scripts/check-component-parity.ts` reads the second table the same way, beside its checks
of the Nightshift component contracts. The reuse rules stay in the AGENTS.md files.

## Web-only client capabilities

Personal sources reuse: `AiAgentAccountCard`, `TopicPersonalSourcesCard`, `PersonalSourceCard`, `PersonalSourceEntryList`, `PersonalSourcesAiAgentPicker`,
and `PersonalSourcesEmailControls` are actual shared React composition. The editor mounts `TopicPersonalSources`; Topic info and Artisanal Blend mount the same sender-scoped `TopicPersonalSourcesSection`. Topic info and full items both render `ExpandableRow`, while `TopicLinkedFinding` resolves the same authorized Finding for each platform. Shared hooks own account identity, pagination, Source capacity, sender visibility, and confirmed actions.

`PersonalSourcesImportButton` and `PersonalSourcesImportDialog` share their core composition. Native controls show
the web import guidance in a sheet; the browser supplies its file parser and preview fields. `ExpandableRow` has a
Nightshift contract and matching primitive implementations; each renders `core/components/ExpandableRow`.
Native replacements are the existing Nightshift elements, link opener, system confirmation, and clipboard.
Web alone parses exports in a worker; mobile explains the web import and renders the same imported entries.
Paired stories cover the shared Personal sources section in Topic info and Artisanal Blend, empty, with items, and item-expanded; and the shared expandable row.

November 6 preflight parity: 158 paired component names, 60 using the same-name core component, and 98 documented
separate implementations (12 platform API, 22 platform difference, 64 not yet shared). All three Nightshift contracts
have matching implementations and stories. One pre-existing uncontracted primitive remains explicitly listed. The iPhone
18 Pro simulator verified both Personal sources placements, five-item paging, page-two state after closing a Finding
sheet, stored titles/full-URL fallback, and compact links. Native sign-in after rebuilding and enlarged-text rendering
remain unverified. Android was outside this review pass.

November 10 parity, with profiles, the news, Topic Posts, the mention badges, and the topic video section: 188 paired
component names, 83 using the same-name core component, and 105 documented separate implementations (13 platform API, 26
platform difference, 66 not yet shared). The new pairs all share their core component: `ProfileHeader`, `TopicUpdatesList`,
`RankDialog`, `CommentMentionBadge`, `CommentMentionList`, `TopicPostCard`, `TopicPostInfo`, `TopicPostsSection`,
`TopicPostEditor`, `TopicPostDiscussionCard`, `TopicPostTag`, and the films' `TopicVideoSection`, `TopicVideoPlayer`,
`TopicVideoDialog`, and `PodcastEpisodeVideoButton`. Nothing new is separately built. The device comparison of these
screens has not run yet.

November 10 details lines: 189 paired component names, 84 using the same-name core component, and the same 105
documented separate implementations. The new pair `DetailsLine` renders core's `DetailsLine`, the muted line that
wraps between details with each detail's middle dot at its own end. Both apps draw it under a Topic Post's byline and
reactions (the date, the reading time, the thread's comment count, and edited), under a topic's byline and reactions
(the counts of the screen's sections from `toTopicDetails`), as a profile's and a team screen's summary line (through
`ProfileSummaryLine` and `toTeamDetails`), and under the Topic's name in the Topic Post popup (its viewers and
followers from `toTopicCountsDetails`). The builders, the zero rule, and the counts' sources are shared, and each app
supplies only the wrapping row and the text. Web references: `Common/DetailsLine`, `Account/ProfileSummaryLine`,
`TopicPost/TopicPostPage`, and `TopicPost/TopicPostInfo` at 375px. The device comparison of these lines, with the
largest text size, has not run yet.

November 10 image links: 190 paired component names, 85 using the same-name core component, and the same 105
documented separate implementations. The new pair `TopicImageLink` renders core's `TopicImageLink`: the topic image
inside the app's `AnchorLink` to the page of what it shows, and the plain image if that page is the one open, through
core's `isCurrentPagePath`. Both apps use it for the image of a search row, a news row, and a Topics row, for the
Topic's image in the Finding and Topic Post popups, and for the full-width image of the Topic and Topic Post popups.
The check and the rule for the link's label are shared. Each app supplies its link and its open route: the web takes
the link out of the tab order and the accessibility tree and dims it under the pointer, and the app makes it no
accessibility element of its own, dims it while pressed, and closes the sheet around it. Web reference:
`Topic/TopicImageLink`. The device check of these presses has not run yet.

A capability is an exported function of a `packages/client` module, named `module.function`. Status is `web-only` for a
capability the app will never need, with the reason, or `deferred` for one an active prompt owns, with the prompt.

| Capability | Status | Reason or prompt |
| --- | --- | --- |
| `mediaStorageClient.fetchMediaStorageOrigin` | web-only | A browser play control can append a preconnect link on intent. The native player owns its media connection. |
| `personalSourcesClient.sendImportConversations` | web-only | Conversation exports are parsed and explicitly selected in a browser worker. iOS and Android explain the web import and read the resulting entries through the shared Personal sources components. |
| `authClient.passSignupGate` | web-only | The web's Turnstile gate. The app attests its install through its own signup gate instead |
| `inspectionClient.startGithubInstallation` | web-only | Connect GitHub opens the web flow so the same browser session starts installation, proves ownership and receives the callback. Both apps read the verified selections. |
| `adminClient.fetchAdminInspectionContext` | web-only | Admin stays on the web |
| `adminClient.fetchAdminInspections` | web-only | Admin stays on the web |
| `adminClient.fetchAdminInspectionCalls` | web-only | Admin stays on the web |
| `adminClient.fetchAdminSkills` | web-only | The Skills table is part of the web admin console. |
| `adminClient.fetchAdminConsole` | web-only | Admin stays on the web, opened from the menu as an explicit web handoff |
| `adminClient.fetchAdminTeamMembers` | web-only | Admin stays on the web |
| `adminClient.fetchAdminTeamTopics` | web-only | Admin stays on the web |
| `adminClient.fetchAdminTopicSubscribers` | web-only | Admin stays on the web |
| `adminClient.fetchAdminUserTeams` | web-only | Admin stays on the web |
| `adminClient.fetchAdminUserTopics` | web-only | Admin stays on the web |
| `adminClient.sendDeleteUser` | web-only | Admin stays on the web |
| `adminClient.sendUserBudgetOverride` | web-only | Admin stays on the web |
| `adminClient.sendAdminPlanChange` | web-only | The admin console's admin plan change. Admin stays on the web |
| `adminClient.sendUserRole` | web-only | Admin stays on the web |
| `adminClient.sendAdminBlock` | web-only | The admin console's admin block of a user from reactions and comments. Admin stays on the web |
| `dashboardClient.fetchDashboardMapSettings` | web-only | The web's Google Maps key and Map ID. The app's builds embed their own Maps keys from EAS |
| `topicClient.sendTopicHomeOrder` | web-only | An admin's home order control. Admin stays on the web |
| `podcastEpisodeClient.sendPodcastEpisodeHomeOrder` | web-only | An admin's home order control for a podcast episode. Admin stays on the web |
| `topicPostClient.sendTopicPostHomeOrder` | web-only | An admin's home order control for a Topic Post. Admin stays on the web |
| `topicPostClient.fetchHomeTopicPosts` | web-only | The rows of an admin's Home posts dialog on the home page and on a Topic Post's page. Admin stays on the web |
| `podcastEpisodeClient.sendTopicVideoHomeOrder` | web-only | An admin's home order control for a podcast episode's film. Admin stays on the web |
| `topicClient.fetchRelatedTopics` | web-only | The web's signed-in topic page reads Similar topics apart from the page. The app's topic screen has its own read, `topicClient.fetchTopicPage` with no flag, whose page holds the list |
| `topicClient.uploadTopicAttachment` | web-only | The browser's File upload. The app uploads to the same route through `topicClient.uploadTopicAttachmentBody` |
| `topicTransferClient.fetchTransferPage` | web-only | The takeover page of an offered Inspection, which an email opens in a browser. The app lists the offer on Activity and opens the page in the browser sheet |
| `topicTransferClient.fetchTransferEstimates` | web-only | The takeover page's estimates of the next Inspection |
| `topicTransferClient.sendAcceptTransferOffer` | web-only | The takeover page's Take it over |
| `topicTransferClient.sendDeclineTransferOffer` | web-only | The takeover page's No thanks |
| `mcpClient.fetchMcpConsentClient` | web-only | The MCP OAuth consent page, which an AI client opens in a browser |
| `mcpClient.sendMcpConsent` | web-only | The MCP OAuth consent page, which an AI client opens in a browser |
| `pageHeadClient.fetchInvitePageHead` | web-only | Server-rendered head tags for crawlers and link previews. The app has no document head |
| `pageReadClient.fetchDashboardPageRead` | web-only | The web's server render of a Dashboard page with its head. The app reads a Dashboard screen's snapshot through `dashboardClient.fetchDashboard` |
| `profileClient.sendAvatarDecodeFailure` | web-only | A browser's image decode telemetry. The system photo picker returns images the app decodes |
| `reportClient.fetchAdminReports` | web-only | The admin console's open reports. Admin stays on the web |
| `reportClient.sendReportResolution` | web-only | The admin console's Remove, Block, and Clear. Admin stays on the web |
| `adminClient.retireSkillEntry` | web-only | Admins retire an entry from the web admin console. Package editing stays available in both Topic forms. |
| `adminClient.sendMobileMinimumVersion` | web-only | The admin console's minimum app version write. Admin stays on the web |
| `adminClient.sendSpendControlSettings` | web-only | The admin console's spend control settings write. Admin stays on the web |
| `adminClient.sendPlatformInspectionInventory` | web-only | Administrators review provider capabilities and tested inspection models on the web. |
| `adminClient.fetchFixPromptModelRecommendations` | web-only | The rows of the admin console's Fix Prompt model recommendations editor in its Inspections section. Admin stays on the web |
| `adminClient.sendFixPromptModelRecommendation` | web-only | The admin console's add and save of a Fix Prompt model recommendation. Admin stays on the web |
| `adminClient.sendDeleteFixPromptModelRecommendation` | web-only | The admin console's delete of a Fix Prompt model recommendation. Admin stays on the web |
| `billingClient.fetchBillingPortalUrl` | web-only | The app sends store subscribers to the store's subscription page. Web subscribers see where they pay, with no link |
| `billingClient.fetchCheckoutOffers` | web-only | Only the web app shows web checkout options |
| `billingClient.fetchCheckoutUrl` | web-only | Web checkout. The app sells its plans as in-app subscriptions through the App Store and Google Play |
| `teamClient.sendTeamAvatar` | web-only | The browser's File upload. The app uploads to the same route through `teamClient.sendTeamAvatarBody` |

Deferred work with no api capability of its own yet: push notifications (Prompt 52), which will move the app icon badge
off the foreground poll. The app sells plans through its store under the storefront purchase rules in
`core/lib/storefrontPurchaseRules.ts`. Before the store's offering loads, with an offering that lacks a plan, and for a
web subscriber or a subscriber from another store, the Plans screen offers no purchase, a paid plan's cards open where it is managed,
and every other entry point keeps its words without the plans link. `scripts/check-purchase-paths.ts` fails an app file
that names the plans path, a purchase label, or the plans link without reading those rules. The web's document title
count has the app icon's badge as its counterpart, so it is not web-only.

## Separately built components

A row names a component that both apps define under one file name, outside `src/components/primitives/`, and that
does not render or adapt the `packages/core/components/` module of that name, or a primitive that both apps keep
without a Nightshift contract. The check counts a pair as shared when every file of the name imports a value or an
`…Elements` adapter type from that core module. Kind is `platform API` for a pair whose job is a native capability,
such as audio playback, sharing, or file picking. It is `platform difference` for one whose interaction follows a
platform convention, such as hover on web and press on mobile, keyboard handling, or a native virtualized list. It is
`not yet shared` for one whose differences are leaf elements that a core component's `…Elements` adapter could supply:
a dialog or popover against a native sheet, a toast or tooltip against an Alert, or a DOM table against a native table
over shared columns. A row fails once its pair is shared, its primitive has a contract, or an app no longer defines the
name.

| Component | Kind | Reason |
| --- | --- | --- |
| `LabeledSwitch` | platform API | Both apps show a switch with its label after it. Web pairs the Radix switch with a label element, and Expo pairs the native switch, with its platform-sized touch target, with a text. |
| `ChapterPlaylistSlot` | platform API | Web uses inline video elements and WebVTT. Expo uses native video players and embedded subtitle tracks. Both use the shared chapter playlist. |
| `topicMemoriesDialogElements` | platform API | Both apps render the shared `TopicMemoriesDialog`. Web uses the Nightshift dialog and a DOM form. Native uses a focus-restoring Sheet and the keyboard-aware BottomSheetTextInput. |
| `personalSourcesElements` | platform API | Adapts the shared `TopicPersonalSourcesElements` contract to DOM elements and React Native views, selectable text, links, and confirmation controls. Both apps render the same core Personal sources components. |
| `avatarHeaderElements` | platform API | Adapts the shared `AvatarHeaderElements` and `AvatarHeaderSkeletonElements` contracts to DOM elements and React Native views: on the web the avatar floats left of the name in the profile page's flow layout, and in the app the avatar and the name sit in a wrapping row. Both apps render the same core `AvatarHeader` and `AvatarHeaderSkeleton` on Specials, Teams, Activity, and Account. |
| `dashboardElements` | platform API | Adapts the shared `DashboardElements` contract to DOM elements and React Native views: the Activity page's accordion sections on the web and open collapsible sections in the app, table cards with the empty card at the chart's height, the select and the radio buttons at each card's top right, and the pie beside the word cloud from 48rem wide. The web shows a point's detail in each chart's hover tooltip and pins a trend day's detail on a click, and the app opens either in a bottom sheet with the item's links and button, from the shared `DashboardPointDetail`. Both apps render the same core `Dashboard`. |
| `copyFormatsDialogElements` | platform API | Adapts the shared `CopyFormatsDialogElements` contract to DOM elements and React Native views: the Fix Prompt dialog's frame, tabs, row, and button on each platform, the browser clipboard on the web and the native clipboard in the app, and a selectable snippet in a `pre` on the web and in selectable `Text` in the app. Both apps render the same core `CopyFormatsDialog` for the README badge and `TopicWidgetDialog` for the Add Widget action. The shared dialog reads **Topic Widget** or **Inspection Widget** from the Topic type. |
| `inspectionFindingElements` | platform API | Adapts the shared `InspectionFindingsListElements` row and `InspectionFindingInfoElements` contracts to DOM elements and React Native views: the numbered row opens the finding's popup in a popover anchored at the row's right edge on the web and in a focus-returning `Sheet` in the app, the Dismiss confirmation is a dialog on the web and a `Sheet` pushed over the popup's sheet in the app, the repository host's icon sits in the favicon chip on the web and at the favicon's size in the app, and the popup's dashed lines between sections come from the web's divide classes and from the app's `DashedDividers`. Both apps render the same core `InspectionFindingsList`, `InspectionFindingInfo`, and `InspectionFindingPopup`. |
| `topicPostPageElements` | platform API | Adapts the shared `TopicPostPageElements` contract and the Topic Post skeleton's page elements to DOM elements and React Native views: the web's header grid beside the image and the app's row with the byline under it at full width, the server-rendered reader and lazy editor on the web and the native reader and editor in the app, and the takes card with Carl's no take line in each app's text. Both apps render the same core `TopicPostPage` and `TopicPostSkeleton`. |
| `socialElements` | platform API | Adapts the shared `SocialElements` contract in `core/lib/socialElements.ts` to DOM elements and React Native views: the composer in a dialog on web and in a bottom sheet with `BottomSheetTextInput` on mobile, a native choice sheet for the chapter, the flame and mugs of a comment shared with Carl with a tooltip on web and an accessibility label on mobile, and hit slops for the touch targets. Both apps render the same core `ReactionRow`, `CommentThread`, and `CommentRow`. |
| `AccordionSection` | platform difference | Both draw a section's header the same way, the title with its count at the right and a divider only while closed, from the shared `toCountLabel`. Web is a Radix accordion item that keeps closed content in the html for a crawler. Mobile is a pressable header that the Topics tab's recycled list renders as a row of its own. |
| `AccountSettings` | not yet shared | Shares AccountFields and UserBlocksSection. The section order and close account flow could move to core, with `ConfirmDialog` or `Alert` behind an adapter and mobile's push and store restore sections passed in. |
| `AddToAiDialog` | platform difference | Shares AddToAi. Web wraps it in a dialog with install deep link anchors. Mobile uses a native sheet with copy-only desktop steps, `expo-clipboard`, and AsyncStorage. |
| `AddTopicButton` | platform difference | Both use `toAddTopicOptions` to skip an empty picker and filter by name. The Team route provides the leader's choices. Web focuses a popover input and mobile focuses the native sheet's field. |
| `AddTopicToTeamButton` | platform difference | Both draw Team Up in the plain page button style on the Topic page and a Topic Post page's top row. Web opens a popover menu of the led teams beside the button and decides itself whether it shows. Mobile opens `AddTopicToTeamDialog`'s native sheet, and the caller's shared action layout decides whether it shows. |
| `AddTopicToTeamDialog` | not yet shared | Both list the led teams with add and remove toggles. The list logic could move to core, with web's dialog and mobile's native sheet behind an adapter. |
| `AnchorLink` | platform API | Web routes through the TanStack Router `Link` or plain anchors with new tab rules. Mobile uses the expo-router `Link`, `expo-web-browser`, and `expo-linking`. |
| `AppChatPanel` | platform difference | Web runs the docked chat panel that picks rooms, private chats, and loading states. Mobile only places the chat pill and pushes to the full screen chat route. |
| `Avatar` | not yet shared | Both pick the image or the initials the same way. A core component could hold that choice, with the web span and mobile's `expo-image` with FlashList recycling as its elements. |
| `BrandIcon` | platform difference | Web draws every brand logo and the YouTube play button as DOM svg. Mobile only draws the YouTube play button with react-native-svg at the font scale. |
| `ChatAttachmentChips` | not yet shared | Both render the same removable chips with a thumbnail or icon, name, and text length. Web adds a hover tooltip. Mobile uses a full touch target. |
| `ChatBudgetNotice` | not yet shared | Both show the spent budget line and the plans link. Mobile hides the link unless the store sells a plan and uses `PlansLink`. |
| `ChatComposer` | platform difference | Web builds a textarea form with Enter to send, paste and file drop, and popover file lists. Mobile builds a native `TextInput` box that stays above the keyboard. Both show the suggested reply from core's `useSuggestedReply` as a one-line overlay over the empty box, with the Nightshift `Button` that accepts it and the wording in `SUGGESTED_REPLY_COPY`. Web accepts it on Right Arrow and announces through a polite live region. Mobile accepts a right swipe across the suggestion overlay using native touch responder events, and announces through `AccessibilityInfo`. |
| `ChatComposerAttachments` | platform API | Both put the paperclip and the kept files button beside the composer. Web picks files through a hidden file input and lists the kept files in a popover with download links. Mobile picks from the photo library, the camera, and Files, and lists the kept files in a native sheet. |
| `ChatMarkdown` | platform difference | Streamdown and native text use core's syntax colors and fence aliases. Mobile shows code actions with native touch targets and Share for web's Download. Native Markdown handles prose and labeled table cards. Fix Prompts omit block controls. |
| `ChatMessageParts` | platform API | Web plays clips in a video element and copies with the browser clipboard. Mobile copies through `CopyMarkdownButton`. Both show a message's link previews with the app's `LinkPreviewCard` over core's. |
| `ChatOptionsMenu` | platform difference | Web combines the switcher and Clear in a popover. Mobile keeps Clear behind an Alert. `ChatScreen` opens the conversation list and expands the shared `ChatRoomDetails` beside a choice where web uses a hover tooltip. |
| `ChatPanelWidget` | platform difference | Shares ChatPill. Web docks a body portal panel with expand and minimize buttons and Escape. Mobile frames a full screen with safe areas and `KeyboardAvoidingView`. |
| `ChatRoomComposer` | platform difference | Both use the shared reply rules. Web handles autocomplete keys, paste, and file drop in a textarea. Mobile tracks the native caret and uses a `ChoiceSelect` reply picker. |
| `ChatRoomPanel` | platform difference | Web fills the docked chat panel with lazy loaded messages and a clear dialog. Mobile renders a native virtualized message list with a report sheet and a push permission offer. |
| `CoffeeCup` | not yet shared | Both draw the shared Nightshift cup paths. Web uses DOM svg with CSS steam animation. Mobile uses react-native-svg with still steam at the font scale. An svg element adapter could hold that difference. |
| `CoffeeLoading` | platform difference | Both apps show the mug beside “Steeping…” with a highlighted shimmer. Web uses CSS and mobile uses native animation. Custom mobile labels keep the native `ActivityIndicator`. |
| `CoffeeMug` | platform difference | Web draws the mug as DOM svg with CSS steam animation. Mobile stacks react-native-svg layers and animates each steam wisp with the native `Animated` driver. |
| `CollapsibleSection` | not yet shared | Both render an open by default titled section with a note right after the title and the aside and count at the far right, all beside the toggle. Web uses the Accordion primitive and mobile uses a `Pressable` with state. |
| `ConfirmDialog` | platform difference | Web renders a modal dialog with cancel and confirm buttons that wait on the action. Mobile shows the native destructive `Alert` and renders nothing. |
| `CountBadge` | not yet shared | Both render the same filled pill with `toCountBadgeLabel`. Mobile also exports a class helper for an outlined badge. |
| `DashboardBarChart` | platform API | Web draws the top ten with ECharts on svg, with a bar's detail in the hover tooltip and a click that opens its item's page. The app draws them as native rows of title, bar, and count, so each title scales with the user's text size and each bar is a full touch target, and a tap opens the bar's sheet. Both read the same bars and colors through `toDashboardCountColors` and `toDashboardBarPoint`. |
| `DashboardPieChart` | platform API | Web draws the donut with ECharts on svg, with a slice's detail in the hover tooltip and a click that opens its item's page. The app draws the same donut with Victory Native on Skia at the same `DASHBOARD_PIE_RADII`, and a tap on a slice opens its sheet. Both read the same slices and series colors. |
| `DashboardTrendChart` | platform API | Web draws one line per item with ECharts on svg, with the day's hover tooltip and a click that pins the day's detail. The app draws the lines with Victory Native on Skia, and a tap opens the day's sheet. Both read the day's lines and total from `toDashboardTrendDayPoint`. |
| `DashboardWordCloud` | platform API | Both lay the words out with the shared `toPlacedWords`. Web draws them as DOM svg with a hover tooltip and spreads them out from the middle as the cloud draws, unless the user asks for reduced motion. The app draws them with react-native-svg in their places at once, without the spread, and a tap opens the word's sheet. |
| `EditImageDialog` | not yet shared | Both render the core `TopicImageEditor` under the same `EDIT_IMAGE_DIALOG_TITLES` title. Web shows it in a dialog and mobile in a native sheet, which an adapter could hold. |
| `EditPodcastEpisodeDialog` | not yet shared | Both run the core `usePodcastEpisodeFields` with the same labels, field order, and image block. Web shows a dialog with `Input` and `Textarea`, mobile a native sheet with `SessionTextInput`, which an adapter could hold. |
| `EditTeamModal` | not yet shared | Shares TeamFields and the core save flow. The dialog or native sheet and the file input or native image picker could be adapter elements of one core component. |
| `EditTopicFields` | not yet shared | The scan time picker is a platform API, @react-native-community/datetimepicker on mobile and a TimePicker on web, but the rest of the fields match. The picker could be an adapter element. |
| `EditTopicModal` | not yet shared | Web edits the topic in a dialog with toasts. Mobile uses a native sheet with inline errors and the share sheet for the invite link. An adapter could hold that difference. |
| `Header` | platform difference | Web shows a desktop nav, theme toggle, sign-in links, and a hamburger menu over the hero. Mobile shows a compact brand row in a safe area with the user menu. |
| `HomeHeadline` | platform difference | Both read the headline from core homeHero. Web reveals it with stacked copies under a CSS mask wipe, and mobile with the native `ShimmerText`. Only the two sentences are shared. |
| `HomeHero` | not yet shared | Both align the illustration with the search icon and overlap it with the search toolbar. On narrow screens, web opens the pitch in a popover and mobile opens it in a native sheet. |
| `HostAvatar` | not yet shared | Both show Carl's or Vienna's portrait from the Nightshift assets. Web uses an img tag, mobile an expo-image sized to the font scale. |
| `HostFavicon` | platform difference | Both draw a host's favicon beside its domain, or the globe if it has none or fails. Both draw it in the same round chip. Web draws an `img` that holds the globe until the icon loads. Mobile draws an `expo-image` `Image`, reset when FlashList reuses a cell. |
| `InspectionScheduleField` | not yet shared | Both read the label, the frequencies available on the plan, the First, Second, Third, and Last weeks, and the weekdays from core's `inspectionScheduleField.ts`. The time control is a platform API, the web's `TimePicker` and the device's time picker through `ScheduleRow`, which an adapter element could hold. |
| `InputClearButton` | platform API | Both draw the × that clears the search field and the Topic Post link field, named by its label. Web is a DOM button with a hover color. Mobile is the Nightshift ghost icon `Button` with its touch target. |
| `InviteMembersModal` | not yet shared | Both wrap the app's own `TeamInviteFields` and send the staged invites. Web shows them in a dialog, mobile in a native sheet. An adapter could hold that difference. |
| `InviteUserToTeamButton` | not yet shared | Web lists the teams in a popover menu with hover tooltips and toasts. Mobile lists them in a native sheet and loads statuses with react-query. An adapter could hold that difference. |
| `JoinTeamButton` | not yet shared | Both toggle a join request with the same client calls. Only the feedback differs, sonner toasts and a hover tooltip on web, an Alert and an inline error on mobile, which an adapter could hold. |
| `LaunchLink` | platform API | Both draw a standalone link with the launch icon after its label, over each app's `AnchorLink`. Web opens every destination in a new tab. Mobile opens a web page in the app's browser and a page of the app on its own screen. |
| `MicButton` | not yet shared | Both take their state from core voiceRecordingRules and start the recording. Web adds a tooltip and a visitor signup route, mobile closes the keyboard first. |
| `MultiCombobox` | platform difference | Both apps use `useCombobox` for filtering and single or multiple selections. Web uses a popover dropdown. Mobile uses a native sheet with a search field. |
| `NoteIcon` | not yet shared | Both draw the raised notebook tile. Web uses a span, mobile a View sized to the font scale. |
| `NoteLayout` | platform difference | Both fill the layout slot of core `NoteViewer`. Web puts comments in a margin column or a CSS sheet. Mobile uses a ScrollView, a native sheet, and a keyboard Done button. |
| `NoteVisibilitySelect` | not yet shared | Shares `NotesTable` labels. Both show a visibility select, or a fixed label when there is one choice. Only web's per-option hover tooltip differs, which an adapter could hold. |
| `NotesSection` | platform difference | Web shows notes in an accordion and opens them in a dialog. Mobile uses react-query with an offline state, local drafts, a native sheet to create, and a screen per note. |
| `OAuthProviderIcons` | not yet shared | Web draws the marks with DOM svg and BrandIcon. Mobile draws the same Nightshift paths with react-native-svg sized to the font scale. An svg element adapter could hold that difference. |
| `OrDivider` | not yet shared | Two thin lines with a word between them, drawn with each app's own box and text elements. A core component would need an elements adapter for three leaves. |
| `PlaceMap` | platform API | Both place pins with the shared `toDashboardMapPins`, with the same counts, pin sizes, and zoom to a shared pin's places, in the same map box, start, and zoom padding from `dashboardMapPins.ts`. The web loads its map once the box scrolls into view. Web draws Google Maps JS with Advanced Markers, or the outline map without a key, and the MCP view always draws the outline map. The app draws react-native-maps, with Google Maps on Android and on iOS if the build has its key, else Apple Maps. react-native-maps has no map type control and no Street View, so the app draws its own Map, Satellite, and Terrain switch (Terrain on Google only) and zoom buttons. |
| `PodcastEpisodeAudio` | platform API | Web registers an HTMLAudioElement and renders the mini player. Mobile drives expo-audio with an AsyncStorage checkpoint and AppState access checks. |
| `PodcastEpisodeChaptersTable` | not yet shared | Web builds a DOM table whose rows open a finding popover. Mobile maps core chapter columns into a fixed-column native table and opens findings in a sheet. An adapter could hold that difference. |
| `PodcastEpisodeCountsLine` | not yet shared | Both poll listeners and render core's `FlashingCount`. Web owns the poll in the line and mobile in the active episode screen. |
| `PodcastEpisodeCover` | not yet shared | Both show the podcast episode cover over a placeholder. Web hides an img that fails to load, mobile swaps to a placeholder image in expo-image. |
| `PodcastEpisodeSkeleton` | not yet shared | Both reserve the podcast episode page's buttons, image, title, sections, and transcript in gray placeholder blocks. Each copies its own page layout, so a core skeleton with a block element would keep the two from drifting. |
| `PodcastEpisodeHeader` | not yet shared | Both draw the episode's own image beside its title, description, and byline with the reactions. The web's text runs under the image once it passes its bottom, which React Native has no float for, and the app draws the Subscribe button and the new topic button in the header where the web's action bar draws them. |
| `PodcastEpisodePlayer` | not yet shared | Both pick the podcast episode with core useShownPodcastEpisode and show the same cards in a collapsible section. Mobile also waits until the screen is active and online. |
| `PodcastEpisodeQuestionControls` | not yet shared | Both drive the mic, send, and stop slots from core usePodcastEpisodeQuestionButton. Web uses tooltip icon buttons, mobile plain buttons with a spinner. |
| `PodcastEpisodesSection` | not yet shared | Both build columns with core podcastEpisodesTableColumns. Web renders a sortable DOM table. Mobile renders a fixed-column native table in a collapsible section. An adapter could hold that difference. |
| `PodcastSwitch` | not yet shared | Both show the switch, the free plan's short podcast episode, and the owner's link to the plans. Web shows the podcast's name and its recording schedule beside the switch. Mobile labels the switch Podcast and shows the link only if the store sells the user a plan. |
| `PodcastThemeSongNote` | not yet shared | Shares `PodcastThemeSongCredits`. Both draw the headphones tile right after a film section's or a podcast section's title. Web opens the credits in a popover, mobile in a native sheet. An adapter could hold that difference. |
| `PrivateChatPanel` | not yet shared | Both show chat messages, the topic draft card, and a composer. That content could move to core, with web's `ChatPanelWidget` and clear dialog and mobile's FlatList, mic, and file picking as adapter elements. |
| `RecordingBar` | not yet shared | Both draw cancel, a level meter, the timer, and send for a voice recording. Only the controls differ, DOM buttons on web and native Button and View on mobile. |
| `ReportIssueDialog` | not yet shared | Web opens a Dialog and reports the result with sonner toasts. Mobile opens a native `Sheet` holding a reusable `ReportIssueForm` and confirms with Alert. An adapter could hold that difference. |
| `ScanCalendarScanNote` | platform difference | Both take the Scan's note, the Topic's page, the Scan's findings and whether either read is unavailable from core's `useScanCalendarScanNote`, and show their app's `TopicScanRecap`. Web opens a Dialog with a Failed section above the recap. Mobile opens a native `Sheet`, where the recap shows the failure itself. |
| `ScanCalendarScheduleFields` | not yet shared | Both take the week a monthly schedule reads, an inspection Topic's frequency and each field's change from core's `toScanCalendarScheduleFieldChanges`, and render their app's `ScheduleFields` or `InspectionScheduleField` over the schedule card's draft with no daily allowance line. The web's `ScheduleFields` takes each value and setter, and the app's takes the `useTopicFields` shape, so the app builds that shape from the draft. |
| `scanCalendarElements` | platform API | Adapts the shared `ScanCalendarElements` contract to DOM elements and React Native views: the Nightshift button, select, switch and calendar, each app's `inspectionFilterElements` as the Filters menu (a popover on the web and a `Sheet` in the app), `PageHeading` as the app's title, a tighter search result row for the schedule card's Topic, with `ResultTitleLink`, `TopicNotePopover`, `TopicImageLink` and `TopicSearchResultDetails`, the drop's `ConfirmDialog` (a Dialog on the web and a native alert in the app), and the scan note and estimate breakdown in a Dialog on the web and a native `Sheet` in the app. Both apps render the same core `ScanCalendar`. Every drop reaches core, which moves it or says why in a toast. |
| `ScrollBox` | platform difference | Web scrolls an overflow div with a CSS scrollbar. Mobile uses a gesture handler ScrollView with an animated `ScrollIndicator` for native nested scrolling. |
| `SearchBar` | platform difference | Web is a combobox with a typeahead dropdown and arrow key handling. Mobile is a TextInput that opens the search screen on submit. |
| `SearchResultsList` | not yet shared | Both list ranked results with the same kind icons, metadata line, and podcast episode pill, and reuse `TopicResource` for findings. Each builds the rows with its own controls. |
| `ShareMugsIcon` | platform API | Both set Lucide's `Coffee` twice, one mirrored. Web mirrors with a class and fills with a class. Mobile mirrors a wrapping view with a transform and fills through props. |
| `ShareTeam` | platform API | Web uses the browser share sheet and web clipboard inside a Dialog. Mobile calls the React Native Share sheet and `expo-clipboard` inside a native `Sheet`. |
| `ShareTopic` | platform API | Web uses the browser share sheet and clipboard from a popover or dialog. Mobile uses React Native Share and `expo-clipboard` in a native sheet with a selectable link fallback. Both take a `topicPost` to share a Topic Post in its topic's place, from core's `toTopicPostShare`. |
| `SortableHeader` | platform difference | Web renders a th button with a hover tooltip. Mobile renders a native Button with accessibility values and shows the tooltip on long press. |
| `SpokenAnswerAudio` | platform API | Web plays spoken answers through an HTML audio element and shows sonner toasts. Mobile creates an `expo-audio` player and clears voice cache files for each account. |
| `SpeechPlaybackButton` | not yet shared | Both use the core `useSpeechPlaybackButton` hook for chat and Topic summaries. Visitors can play public summaries. Both apps show Play, a loading spinner, Pause with Replay, or Resume. |
| `TableCard` | platform difference | Web wraps a DOM table in a styled div. Mobile wraps native views and also exports `TableHeader` and `TableRow` for fixed-column native rows. Both export `EmptyListCard`, the card an empty list or table shows its line in. |
| `TagPicker` | platform difference | Web opens a popover to filter, add, and create tags with Enter key handling. Mobile uses a native `MultiCombobox` plus a text field and an Add button. |
| `TeamInviteFields` | platform API | Both stage invites through `InviteFields`. Web passes an invite link menu that copies with toasts, mobile shares the invite link through the React Native Share sheet. |
| `TeamInvitesTable` | not yet shared | Both map team invitations to rows and render `SentInvitesTable` with the same labels. The row mapping and the delete call match. |
| `TeamLink` | not yet shared | Both link the team's avatar and name to its page. Web adds a byline label, and mobile adds the update count badge. |
| `Topic` | not yet shared | Both show the topic title link, byline, new count, share action, and tags. That header could move to core. Web adds the findings list and the note popover around it. |
| `TopicAttachmentEditor` | platform API | Web stages files from a hidden file input. Mobile picks files through a native file picker, resizes images, and uploads native file parts. |
| `TopicByline` | platform difference | Both name the team for anyone who can open its page and the owner otherwise, with the same label and avatar. Web renders the web app's `TeamLink` or `UserProfileLink`. Mobile draws one `AnchorLink` row with a 44 point touch target that opens the page on the site. |
| `TopicCountsLine` | not yet shared | Both poll `fetchTopicCounts` with `usePolledCounts` and show Visitors and Followers through core's `FlashingCount`. Mobile runs the poll only on the active route. |
| `TopicDialogs` | not yet shared | Both keep the dialog the Topic's actions menu opened mounted, one at a time, with Edit film and Edit podcast reading the podcast episode's page first. Web holds every Topic page dialog, among them the edit choice, the delete confirmation, and the home's rank, in DOM dialogs. Mobile holds the menu's sheets alone, confirms a delete with `Alert`, and edits the topic through its editor choice sheet. An adapter could hold that difference. |
| `TopicFeedSkeleton` | not yet shared | Both draw gray placeholder blocks for the section headers, topic headers, and five finding rows. Each copies its own feed layout, so a core skeleton with a block element would keep the two from drifting. |
| `TopicFindingRating` | platform difference | Both use core's `RatingWithFeedback` for the field, thumbs, and acknowledgment, under the title from core's `FINDING_RATING_COPY`. An Inspection Finding's popup draws the field and thumbs with no title. The Finding wrappers connect to their platform's rating and feedback handlers. The Journal uses the same row with a correction field. |
| `TopicFindingSummary` | not yet shared | Shares ResourceMetadata. The trigger differs, a popover on web and a Pressable that opens a native sheet on mobile, and could be an adapter element. Mobile's rank, bookmark, and `expo-image` favicon are a parity gap to settle when it moves. |
| `TopicFindingsSection` | not yet shared | Both show five findings, a `MoreButton` expander, and the core empty text. Web's `CollapsibleSection` and the hidden rows for visitors without JavaScript could stay in its adapter. |
| `TopicGateNotice` | not yet shared | Web shows the gate in a modal `Dialog` with log in and sign up links. Mobile puts the same `TOPIC_GATE_COPY` inline on the screen with buttons that open the native session screens. An adapter could hold that difference. |
| `TopicImageButton` | platform difference | Both make the topic or podcast episode image a button with a camera over it. Web shows the camera over a dimmed image on hover or keyboard focus. A phone has no hover, so mobile shows the camera in the corner at all times. |
| `TopicInfo` | not yet shared | Both build the same sections in the same order: owner, prompt, notes, attachments, sources, and counts. Mobile's native `Sheet` and web's source tooltips could be adapter elements. The latest film's section above the podcast's is shared: both render core's `TopicVideoInfoSection` over their `TopicInfoSection`, `PodcastEpisodeRow`, and `PodcastEpisodeVideoButton`, whose thumbnail size opens the Video sheet over the Topic roast sheet. |
| `TopicNameLink` | not yet shared | Both render the topic name link, the `PageUpdateCountBadge`, and the latest podcast episode play button. Only the link and text controls differ. |
| `TopicPostBodyControls` | platform API | Both upload through core's `useTopicPostBodyImageUpload` with each upload's preview under a spinner. Web picks files through a file input and adds the code block's language menu and the selected image's alt text. Both show Align left, center, and right through core's `topicPostAlignment`, which align the paragraphs at the caret, and on the web also place a selected image at a side with the text beside it or centered. Mobile picks from the photo library through `expo-image-picker`, and its native editor has no command to set a code block's language or an image's alt text, so a code block stays in its language and an image keeps its alt text and place through core's `toHtmlWithKeptAttributes`, and a block written on the phone is Auto, which both readers and the web editor color in a guessed language. The web also takes a dropped image file at the drop point, and its image node view adds a resize handle from the editor package's patch. The native editor has no resize and keeps an image's stored width and height. It opens with each image on its own line, as the web does, but an image added on the phone sits in its line of text until the post is opened again. |
| `TopicResource` | not yet shared | Web makes the row a `Popover` with a hover tooltip hint and a bookmark tooltip. Mobile uses a Pressable row that opens a native sheet and keeps state with FlashList `useRecyclingState`. An adapter could hold that difference. |
| `TopicResourceInfo` | not yet shared | Both show the same heading, notes, stats, and actions. Web's `PopoverContent` and mobile's native `Sheet` and share button could be adapter elements. Both show the source's card with the app's `LinkPreviewCard`. |
| `TopicScanButton` | not yet shared | Both start, stop, and block a scan with the same rules. Only the feedback differs, sonner toasts and hover tooltips on web, `Alert.alert` with a button to account or plans on mobile, which an adapter could hold. |
| `TopicScanHistory` | not yet shared | Web opens each scan note in a popover and confirms source removal with a `ConfirmDialog` and `sonner`. Mobile opens a native `Sheet` and confirms with `Alert.alert`. An adapter could hold that difference. |
| `TopicScansTable` | not yet shared | Both use the core `toTopicScansTableColumns`. Web opens the scan recap in a popover on a DOM table, and mobile opens it in a native `Sheet` on its own native `DataTable`. An adapter could hold that difference. |
| `TopicScheduleFields` | not yet shared | Both show their app's `InspectionScheduleField` for an inspection Topic and its `ScheduleFields` for any other, with the same Pause. Web's `ScheduleFields` takes each field and its change, and mobile's takes the whole form, which `EditTopicFields` would have to share first. |
| `TopicSettingsCard` | not yet shared | Both build the same settings card: frequency, max findings, visibility, sources, cost, and podcast, and the same Clipboard card for an inspection Topic. Web shows a tooltip on the paused note, and mobile shows a `PlansLink`. |
| `TopicSourceEditor` | not yet shared | Both run the core `useTopicSourceEditor` and render the same default and custom source rows. Web uses a Radix `Select` and `Input`, mobile uses `ChoiceSelect` and `SessionTextInput`. |
| `TopicTeamSelect` | not yet shared | Both render the team multiselect, the new team name, `TeamInviteFields`, and a Public switch from the core `useTopicTeamChoice` field. Each uses its own controls. |
| `TopicTutorialVideoDialog` | not yet shared | Web plays the tutorial in a modal `Dialog` and also exports the menu option and link button. Mobile plays it in a native `Sheet`. Both use `YoutubePlayer`. An adapter could hold that difference. |
| `TopicVisibilityFields` | not yet shared | Both show the max findings and the visibility under the same rules. Web's Radix `Select` against the app's `ChoiceSelect` is a leaf an adapter element could hold. |
| `UpdateCountBadge` | platform difference | Web lists the waiting updates in a hover tooltip. Mobile follows the link on press and lists the updates in a native `Sheet` on long press. On both, a page's badge with a Comment Mention and no chat mention opens the mentions list on a press, in a popover on the web and a `Sheet` on mobile. |
| `UserAvatarPicker` | platform API | Web picks the photo with a hidden file input and drag and drop. Mobile picks it through `expo-image-picker` and `expo-document-picker` from `useAvatarPicker`. |
| `UserMenu` | not yet shared | Shares UserMenuItems. Web opens a popover dropdown from the avatar. Mobile opens a native `Sheet` from a menu button, adds the theme menu, and shows log in and sign up when signed out. An adapter could hold that difference. |
| `UserProfileLink` | not yet shared | Both render the user's avatar and username as a link to their profile. Only the link, avatar, and text controls differ. |
| `VisibilitySelect` | not yet shared | Both list the allowed visibility options with their icons under the Visibility label, in the edit form and the new inspection dialog. The web's Radix select against the app's `ChoiceSelect` is a leaf an adapter element could hold. |
| `YoutubePlayer` | platform API | Web plays the video in an iframe after a click on the thumbnail. Mobile plays it with `react-native-youtube-iframe` in a WebView and stops when the app leaves the foreground. |
| `select` | platform difference | Web wraps the Radix `@radix-ui/react-select` DOM listbox. Mobile wraps `@rn-primitives/select` in a native overlay with a scroll view that moves the menu above the keyboard. |
| `sonner` | platform API | Web wraps sonner's DOM toasts. Mobile wraps `sonner-native`, which draws its toasts over the app window with Reanimated and the gesture handler. Both take the same title, description, and action, with the same position, close button, and rich colors. |

## Page and action inventory

Each row names the web page, the native screen, and what the screen reuses: `component` for a `packages/core`
composition both apps render through thin adapters, `logic` for shared rules, formatting, and state under a native
renderer, and `native` for a replacement the mobile AGENTS.md names with its platform reason. Web-only pages name
their reason.

| Web page | Native screen | Reuse | Notes |
| --- | --- | --- | --- |
| Home, visitor hero and the headline on both faces | `(tabs)/index.tsx`, `layout/HomeHero.tsx`, `layout/HomeHeadline.tsx` | logic | the hero copy in `core/lib/homeHero.ts`, the shimmer and the pitch sheet native |
| Home, the home topic and podcast cards and the user's topics as cards | `(tabs)/index.tsx` | component, logic | the faces and the card sections from `core/lib/homeFaces.ts`, `TopicCard` and `PodcastEpisodeCard` over the shared card elements, the sections native in `AccordionSection`. Pull to refresh and the logo's reheat read the home payload again, and a failed read shows `LoadFailedNotice` with Try again in place of the cards |
| Topics tab, the Feed | `(tabs)/topics.tsx` | component, logic | the Feed rules, filters, and Finding actions from core, the list native, pull to refresh and the logo's reheat |
| Search | `(tabs)/search.tsx` | logic | the shared search bar provider, native results |
| Scan Calendar | `calendar.tsx`, `scanCalendar/` | component | `ScanCalendar` from core through `scanCalendarElements.tsx`, in `PageScreen` with the shared header as its heading. A tap loads the schedule card, and a long press drags in every view with the entry outlined at its target. Pull to refresh is left out because the calendar polls |
| Topic page, Findings, scan recaps | `topics/[topicId].tsx` | component, logic | `TopicScanRecap`, `TopicSource`, `NumberedTopicFindingList` from core |
| Topic page, an inspection Topic | `topic/TopicPageContent.tsx`, `topic/TopicPageActions.tsx`, `topic/TopicPageCards.tsx`, `topic/TopicFeedStatus.tsx`, `inspection/` | component, logic | `InspectionRepositoryLine` from core is the header's description under the tags, and core's `useInspectionStatusPoll` reads the Inspection's status while the screen is active. `InspectionStartButton` takes Brew's place in the action bar. A press opens core's estimates with the AI model select at the left of the buttons and the line that says who pays, in a dialog on the web and a sheet in the app, and the pause stops a running Inspection. `InspectionTopicSection` sits under the podcast in the Topic findings' place, and its rows open `InspectionFindingInfo` with the chapter's pills, the rating field with its thumbs, and the shared `FixPromptPanel`. Its status filter is a multiselect, a popover on the web and a sheet of `FilterChoice` rows in the app. `InspectionLog` and its Binder (`TopicMemoriesDialog` with `BINDER_COPY`) take the Brew diary's place. The Clipboard card in `topic/TopicSettingsCard.tsx` takes the Topic roast and Artisanal Blend cards' place, with the web's sections and order, its dashed lines drawn by `DashedDividers`, and Edit inspection, with the pencil icon, opens the edit form from the action menu, whose Delete inspection confirms "Delete this inspection?". `notesTitle`, `topicPostsTitle`, and `podcastName` of the Topic kind's definition name the sections. The chapter list's and table's rows open `InspectionFindingPopup` on the Topic screen and the podcast episode screen, headed by the kind's `findingLabels.heading`, as "Performance issue", on both apps. Platform adaptations: the popup is a `Sheet`, and the chapter rows show no finding thumbs, which the web also hides below `sm`, so the thumbs live in the popup. The app has no slug while the Topic loads, so the steeping mug in place of the skeleton reads the Home feed's preview of the Topic, and a Topic the feed does not hold shows the skeleton. The web shows a commit's subject as a tooltip on hover over its hash, and a phone has no hover, so the app shows none, a platform difference. |
| Topic gate | `topic/TopicGateNotice.tsx` | logic | the web gate's words, Log in and Sign up returning to the Topic |
| Topic page and Podcast Episode page, loading | `topic/TopicSkeleton.tsx`, `podcast/PodcastEpisodeSkeleton.tsx` | component, native | `TopicSkeleton` from core for the section order, with the film's section above the podcast's. The screen's own button row, header row, inset column, `CollapsibleSectionSkeleton`, and finding-list card lay it out. The image stays beside the title, as the loaded screen has no float. Every section's title row holds a count placeholder and none holds the theme song note's, where the web holds the count only on a counted section and the note after the film's and the podcast's titles. The page's skeleton draws both buttons of its row, where the web's action bar draws them. |
| Podcast Episode | `topics/[topicId]/episodes/…` | component | the shared player, chapters, and transcript from core |
| The topic video section's film cards, the film player, and the Video dialog | `topic/TopicPageContent.tsx`, `podcast/PodcastEpisodeScreen.tsx`, `podcast/PodcastEpisodeCard.tsx` | component, logic, native | `TopicVideoSection` over core's `PagedCardsSection` and `PodcastEpisodeCard` in its video variant, `TopicVideoPlayer`, and `TopicVideoDialog` from core, with the player store. The topic screen's section lays the cards in one column inside its own side inset, where the home's section adds one. Native replacements: the film view and its adapter over expo-video (`topicVideoAdapter.ts`). Platform adaptations: the Video dialog is a `Sheet` sized to the player, since a phone has no room for a centered dialog. Captions are the film's built-in track, drawn in the system caption style, which ignores cue lines, so a caption may cover the lower third for its first 8 seconds. While the film plays, expo-video owns the lock screen with play, pause, and seek, without the audio player's chapter skips. Playing the audio again returns the lock screen to expo-audio. The episode screen holds the film in its film section above the player card in its podcast section, the web's two sections, which the Topic's kind names, such as Coffee Break film and Coffee Break podcast. `?section=film` opens the screen at the film's section. The play button over the film and Mute come from the same core components, and the player card has no Watch on either app. The theme song's credits are the headphones tile right after the film section's and the podcast section's titles on the topic screen and the podcast episode screen, the `titleNote` of the app's `CollapsibleSection`, and open in a `Sheet` where the web opens a popover. Picture-in-picture shows only where the phone supports it, and the web hides it in Firefox. Not built: a film in picture-in-picture that keeps playing on other screens, which the web does with one film element for the app. expo-video gives the window to the film's view on iOS and to the whole activity on Android, so leaving the film's screen pauses the film, and the app would need one film view that outlives every screen. A fullscreen or picture-in-picture press on the poster starts the film and waits for the first native frame. The card around the film, its seek bar, and its controls on the podcast episode screen is the core player's `isCard`, drawn by each app's `Card` element in its player card's style, and the Video sheet keeps its own frame. The skips and the speed show before the film plays, and a press on one starts the film through core's `skipTopicVideoBy` and `cycleTopicVideoPlaybackRate`. The card holds no image controls on either app. On the web, hovering a chapter's segment of the film's seek bar shows `TopicVideoChapterTooltip`, the chapter's title over the image the film shows for it. A phone has no hover and a touch on the bar seeks, so the mobile bar shows no tooltip, a platform difference. The film's image is edited from **Edit film**, under the clapperboard icon, between Edit topic and Edit podcast in the action menu of the podcast episode screen, and of the topic screen for the topic's latest film, as on the web: `topic/EditImageDialog.tsx` as a `Sheet` with the Image label over core's `TopicImageEditor` at the film's 16:9 frame, shown by core's `isTopicVideoEditShown` and `toTopicPageEditablePodcastEpisodes`, with the topic screen's podcast episode page read by core's `usePodcastEpisodeEditorPage`. Platform adaptations, the same as every image editor's: the camera badge in the image's corner where the web shows its overlay on hover, and the image prompt above Regenerate where the web puts them on one row. The podcast episode screen's menu offers **Featured films** right above Featured podcasts to the topic's owner, from core's `isTopicVideoProfileOrderShown`, as on the web |
| Reactions and the comment thread on a Topic, a Podcast Episode, and a Finding | `topic/TopicPageContent.tsx`, `podcast/PodcastEpisodeScreen.tsx`, `topic/TopicResourceInfo.tsx` | component | `ReactionRow` from core in each header, beside the byline on a Topic, below the description on a Podcast Episode, and below the domain and podcast button on a Finding, and `CommentThread` from core through `social/socialElements.tsx`, in core's `SocialSection` card on a Topic and a Podcast Episode, with the shared comment slots at the card's top right. Each comment has its own reactions, Reply, the share flame, and its replies. The composer opens in a bottom sheet above the keyboard, and the chapter choice is a choice sheet. The Finding's flag and the Podcast Episode's report use the report sheet |
| The profile page | `profiles/[userId].tsx`, `account/ProfileSections.tsx` | component | `ProfileHeader`, core's `ProfileSections` for the news, the sections, and their order, `TopicUpdatesList` for the person's news, read whole by an admin, and the recap from `useProfileUpdatesRecap`, the Featured sections through `CardsSection` over `TopicCard`, `PodcastEpisodeCard`, and `TopicPostCard`, Featured Posts last with every post of the person and no Topic Posts section, as on the web, `RankDialog` for the person's own picks in a native sheet, the shared tables in `CollapsibleSection`s as on the Activity and Teams screens, each row's Owner column naming its Team or else its owner, and the Visitors line from `ViewerCountLine` |
| Teams | `teams/index.tsx` | component | the shared membership table and the title badge |
| Team | `teams/[teamId].tsx`, `team/TeamHeader.tsx`, `team/TeamSections.tsx` | component | core's `TeamHeader` and `TeamSections` for the header and the sections in their order, the shared tables and the notes in `CollapsibleSection`s as on the profile, the header's update badge |
| Featured Posts on the home, the profile, and a team page | `(tabs)/index.tsx`, `account/ProfileSections.tsx`, `team/TeamSections.tsx` | component | the sections from `core/lib/homeFaces.ts`, core's `ProfileSections`, and core's `TeamSections` through `CardsSection` over `TopicPostCard`, right below Featured Podcasts on the profile and a team page, right below New podcasts this week on the home, and absent with no post. A team page lists every published post of its topics that the reader may open, the ones their authors featured on their profiles first and then the rest newest first, as the profile lists its person's. The home's **New posts this week** follows its Featured posts through the same section, absent in a week with no new post. The profile's own **Featured posts** option, with up to twelve featured items, under the notebook-pen icon, opens `RankDialog` in a native sheet, and so does the same option on the author's own published post of a public topic, with the post offered a place, as on the web. **Home posts** for an admin, on the web home and on a Topic Post's page, is web only, since Admin stays on the web |
| Featured Films on the profile | `account/ProfileSections.tsx` | component | the section from core's `ProfileSections` through `CardsSection` over `PodcastEpisodeCard` in its video variant, right before Featured Podcasts and absent with no film. A film card shows the film's own image in the card's frame, and its round play button, the app's `PodcastEpisodePlayButton` at the film player's size under the label Play film, centered over that image, opens the Video sheet and plays the film. The title row holds only the title. Platform adaptation: the sheet returns focus to the view around the play button. A Featured Podcasts card shows play alone, with or without a film. The profile's own **Featured films** option, under the clapperboard icon, opens `RankDialog` in a native sheet, as on the web. No separately built piece |
| Featured Films on a team page | `team/TeamSections.tsx` | component | the section from core's `TeamSections` through `CardsSection` over `PodcastEpisodeCard` in its video variant, right before Featured Podcasts and absent with no film, with the profile's film card and its Video sheet. A team has no picks of its own, so the screen has no Featured films option, as on the web. No separately built piece |
| Activity | `activity.tsx` | component | the shared `ActivitySections` with the offers of an Inspection, `TopicSubscriptionsTable` and `TopicInvitesTable` over `SentInvitesTable`, each paged through the shared `SortedTablePage`, the scans through `TopicMonthScans`, the title badge. Platform adaptation: a delete confirmation is the system alert (`TableConfirmAlert`) where the web opens its confirm dialog |
| Topic Dashboard and Podcast Dashboard | `profiles/[userId]/specials/topics.tsx`, `profiles/[userId]/specials/podcasts.tsx`, `dashboard/DashboardScreen.tsx` | component | `Dashboard`, `DashboardSubjectHeader`, and `DashboardPointDetail` from core through `dashboardElements.tsx` and `common/avatarHeaderElements.tsx`, the page's icon and title in `PageScreen`, the not-found line from `useDashboardPage`, and Share in the screen's options opening the operating system's share sheet. The charts and the map are the native renderers under Separately built components, and a point's detail opens in a bottom sheet |
| Team Dashboard | `teams/[teamId]/specials.tsx`, `dashboard/DashboardScreen.tsx` | component | the same screen, with `TeamDropdown` from core at the header's right for a signed-in member of a team, and a non-member's summary strip alone |
| The user menu's Team Dashboard row, `/teams/specials` | `teams/specials.tsx` | logic | `toFirstTeamDashboardPath` opens the user's first team's Team Dashboard alphabetically, or the Teams screen for a user with no team, with the page skeleton while the teams load |
| Brews News | `(tabs)/index.tsx`, `social/TopicUpdatesList.tsx` | component | `TopicUpdatesList` from core under Carl's recap from `useUpdatesRecap`, with the Week, Day, Hour picker as a native choice, the page buttons under the card, and each row's play button through the shared player. A Podcast Episode's row with a film shows the Video pill beside its play pill, core's `PodcastEpisodeVideoButton` at its pill size, which opens the Video sheet. A published Topic Post's row shows the post's own image and opens the post's info sheet from its notebook-pen tile, `TopicPostInfo`, in the Topic note's place |
| Mention badges and the mention list | `social/CommentMentionBadge.tsx`, `social/CommentMentionList.tsx`, in the menu, the titles of the topic, podcast episode, and Topic Post screens, and the Comments section | component | `CommentMentionBadge` and `CommentMentionList` from core. The list opens in a native sheet, since a phone has no hover and no anchored popover, and the header's badge sits on the menu icon, since the mobile header has no avatar. The topic screen's title badge is the summed `PageUpdateCountBadge`, whose press opens the list. A chosen mention's screen or sheet scrolls to the Comment with no animation, and a mention is marked seen once half of its Comment's row rests inside the window, at layout and at the end of a scroll, since the app has no view observer. Not yet verified on a device |
| Topic page, the Topic Posts section | `topic/TopicPageContent.tsx`, `topicPost/TopicPostsSection.tsx` | component | `TopicPostsSection` and `TopicPostCard` from core in the page's `CollapsibleSection`, the author's drafts first, and the highlighted Post button above the posts for whoever may publish |
| Topic Post | `topics/[topicId]/posts/[topicPostId].tsx`, `topicPost/TopicPostScreen.tsx` | component | `TopicPostPage`, `TopicPostEditor` over the shared rich text editor, `TopicPostInfo` in a sheet that follows the Topic roast sheet, `TopicPostDiscussionCard` playing through the shared podcast player, the shared image editor in a sheet, `ReactionRow`, `SocialSection`, and the Visitors line from `ViewerCountLine` that ends a published post. The chat launcher on the post's screen opens the Topic's private chat screen on the post, and a visitor's press opens the sign-up sheet. Report image is in the page's actions sheet, with a **Report image N in post** option for each body image a reader may report, which the web puts on the image itself as a button over its corner, because the native reader has no press on an image. **Featured posts** for the author of a published post of a public topic, from `isTopicPostFeaturable`, opens `ProfileRankDialog`. **Share** in the actions sheet and in the info sheet opens `ShareTopicSheet` with the post shared in the topic's place, as the web's dialog and popover do, and an accepted invite that names a post opens this screen from `invite/[token].tsx` |
| Account, Settings | `account.tsx`, `(tabs)/settings.tsx` | component | `AccountBudget`, `AccountPlan`, `AccountFields`, `UserBlocksSection`, `PlanCard` from core, and the Contact entry. The closing version line is native: a browser loads the current app on every visit, and an installed build names its version, build, and update for a support request |
| Update notice | `session/AppUpdateNotice.tsx` at the root | logic | the copy from `contracts/appVersions.ts` and the requirement from `core/stores/appUpdateStore.ts` on the session frame. Native alone: a browser never runs an outdated app |
| Report and block | `common/ReportIssueDialog.tsx` from the message and comment footers, note management, and the profile menu | component, logic | the shared report, the block switch, the hidden quote, and the blocked content filters from core |
| Terms acceptance | `session/TermsAcceptanceSheet.tsx` at the root | component | core's `TermsAcceptanceNotice` in a sheet, with Not now putting it off until the next rejected write |
| Plans | `plans.tsx` | component, logic, native | the shared plan cards at the store's prices, open to a visitor with the recommended plan highlighted. A free user buys and a store subscriber switches through the store where its offering holds every plan, a web subscriber reads that the plan is billed on the web, with no link, the renewal line has the Terms and Privacy links under it, and the screen is read-only before the store's offering loads or with a partial offering. Shared logic: the purchase offers from core. Native: the store purchase through RevenueCat (`storePurchases.ts`) |
| none: Restore purchases | `account/AccountSettings.tsx` | native | The web sells no store plan. Apple requires a restore control for a subscription bought in the app, and the Android app shows the same control. It reads the store account's purchases and syncs them to the account |
| Invite | `invite/[token].tsx`, `invite/InviteNotice.tsx` | logic | the rejection copy and the follow-ups from `core/lib/inviteRejections.ts` |
| Takeover of an Inspection | none | web-only | An offer shares the invite's address. `platformPath.ts` keeps its web url, so Activity and a link from an email open the page in the browser. Opening it accepts nothing |
| Login, Signup | `sign-in.tsx`, `sign-up.tsx` | logic | Google, GitHub, and Apple, the prompts from `core/lib/signupPrompts.ts` |
| Chat panel and rooms | `chat.tsx`, `topics/…/chat.tsx`, `teams/…/chat.tsx` | component, logic | the shared turn and bubble compositions, `ChatRoomDetails`, `selectChat` and `useMentionedChatMessage` for the earliest unread mention, the native list's scroll target, and `TopicPostTag` under a question asked from a Topic Post's screen. The private composer's suggested reply: shared logic in core's `useSuggestedReply` (when it shows, which one, the example topic, and the shown and accepted counts with no text), `useTopicChat`'s the `saved` line and `receivedSuggestedReply`, and the copy in `SUGGESTED_REPLY_COPY`; the Nightshift `Button` reused for the fill; native replacements for the swipe (`chat/suggestedReplySwipe.ts` over `usePanGesture`) and the announcement (`AccessibilityInfo`) |
| Chat launcher | `chat/AppChatPanel.tsx` | component | the shared `ChatPill`, the visitor's sign-up sheet |
| Spoken questions and answers | `chat/MicButton.tsx`, `chat/RecordingBar.tsx`, `chat/SpeechPlaybackButton.tsx`, `podcast/PodcastEpisodeQuestionControls.tsx` | component, logic, native | The mic, the recording bar, the play button, and the podcast question controls go into the shared composer slots, turn and bubble footers, and the shared `PodcastPlayer` and `PodcastEpisodePlayerCard` controls. Shared logic: core's `useVoiceRecording`, `useListenMode`, `useChatRoomSpokenAnswer` inside `useChatRoom`, the spoken answer store and queue, the audio cache, the notice store, and the question store and rules. Native replacements: the recorder over expo-audio (`voiceRecorder.ts`), the microphone permission (`voicePermission.ts`), the answer player over cache files (`spokenAnswerAudio.ts`, `voiceCacheFiles.ts`), the audio mode switch (`voiceAudioMode.ts`), and the notices as system alerts (`chat/chatNotice.ts`). The app has no visitor mic in the chat, and its paused mic opens Plans only where the store sells the user a plan, and says when speaking comes back otherwise |
| Tasting notes | `…/notes/[noteId].tsx` | component | the shared editor, viewer, comments, and badges |
| Update badges | `common/UpdateCountBadge.tsx` | logic | the sum, labels, and groups from `core/lib/updateCounts.ts`, a long-press sheet for the tooltip |
| Admin | none | web-only | Admin opens the web from the menu, and its browser session can need its own sign-in |
| MCP consent | none | web-only | an AI client's OAuth consent, opened in a browser |
| Privacy, Terms, License | none | web-only | the footer on every page, Account included, opens the web pages in the browser sheet |
| Reset password | none | web-only | the sign-in screen's Forgot password opens the web's reset page |
| Not found | the router's own screen | native | Expo Router's unmatched route |
| none: push notifications | `push/PushNotifications.tsx`, `account/AccountSettings.tsx` | component, logic, native | The web has no push channel. The Notifications card is `NotificationsCard` from core through the shared `AccountFieldElements`, with the new `Switch` element rendering `PreferenceSwitch` (the web's email `Switch` on the subscriptions table is the switch reference), and the permission sheet composes the shared `Sheet` and `Button`. Shared logic: the copy in `core/lib/pushCopy.ts`, `toNotificationSwitchStates`, the push payload contracts, and the push token redaction. Native replacements: the permission read and request (`pushPermission.ts`, `pushRules.ts`), the token registration (`pushRegistration.ts`), and the tap handler (`pushNotificationRouting.ts`), which have no web counterpart |

## Roles to verify

Each action is to be exercised with the roles below on the dev api, on a development client. The pass needs a client
rebuilt with `expo-notifications`, so every cell reads `not yet verified` until that build runs. A cell names what the
role sees when it differs from the owner's view, such as a hidden control, and `not applicable` where the role has no
such action.

| Action | Owner | Member, editor | Read-only follower | Leader | Admin |
| --- | --- | --- | --- | --- | --- |
| Follow and unfollow a Topic | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Start and stop a scan | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Edit and delete a Topic | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Add a Topic to a Team | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Join, leave, and delete a Team | not applicable | not yet verified | not yet verified | not yet verified | not yet verified |
| Invite a member or a follower | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Accept and decline an invitation | not applicable | not yet verified | not yet verified | not yet verified | not yet verified |
| Write, edit, and comment on a note | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Post in a chat room | not applicable | not yet verified | not yet verified | not yet verified | not yet verified |
| Change the account and avatar | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Write, publish, edit, and delete a Topic Post | not yet verified | not yet verified | not applicable, no Post button | not yet verified | not yet verified |
| Change a Topic Post's image | not yet verified | not yet verified | not applicable | not yet verified | not yet verified |
| Regenerate a Topic Post's Coffee Break Discussion | not yet verified | not yet verified | not applicable, no Regenerate button | not yet verified | not yet verified |
| Ask Carl about a Topic Post from the chat launcher | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Report a Topic Post's image | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Feature a Topic or a Podcast Episode on the profile | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Feature a Topic Post on the profile from the post's own screen | not yet verified | not yet verified | not applicable, no Featured posts option | not yet verified | not yet verified |
| Feature a film on the profile | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |
| Open the mention list and a mention's page | not yet verified | not yet verified | not yet verified | not yet verified | not yet verified |

## Transfer of an Inspection

Web references are `topic/TopicTransferDialog.tsx`, `common/UserSearchMenu.tsx` and `activity/ActivitySections.tsx` with
its `WithTransferOffers` story. Both apps render core's `TopicTransferDialog`, `UserSearchMenu` and `ActivitySections`
through their adapters, and both read the stories' states from `packages/core/lib/topicTransferStories.ts` and
`updateCountStoryFixtures.ts`. Native shows the dialog in a sheet and the kinds as switches, as the New inspection sheet
does.

**Transfer inspection** is the only item of a Topic's actions menu that needs an admin, and the app shows it too. The
admin console and every other action of its tables stay on the web.

Not verified: both on a device or a simulator, Android, the largest text size, and the way from an offer on Activity to
the browser sheet.

## Partial Inspection reports

The web `share/ShareTopic.tsx` and Expo share sheet both use `TopicWidgetDialog` from core. The share action reads **Add Widget**. Verified **Topic Widget** and **Inspection Widget** in Chrome and the iPhone 17 simulator with the Storybook preview fixture. The DOM iframe and native WebView keep their existing behavior. Android was not exercised.

Web references are `inspection/InspectionReportCard.tsx`, `InspectionLog.tsx` and `NewInspectionDialog.tsx`. Both apps use core's report, log and workspace components and the same status and media refresh hooks. Web uses a dialog and native uses a sheet and switches. Both open Report with the read's coverage, skipped paths and previous grade, or show an ungraded read without a prior score. The shared `InspectionLog` shows **Inspection log** and keeps the Binder note count and omits the episode link until it exists.

Compared the stories in Chrome at phone width and on the iPhone 17 simulator. Checked access to the partial and ungraded reports, the zero-note log without an episode, and the oversized pick with an enabled Start inspection and matching size and price. Android and live provider delivery were outside this rendered comparison.

## Go package changes and the inspection size limit

Web references are `inspection/InspectionTopicSection.tsx` with its `TechStack` story and
`inspection/NewInspectionDialog.tsx` with its `OverSizeLimit` and `ModulesPicked` stories. Both apps render core's
`InspectionFindingsList` and `InspectionFindingInfo` through their `inspectionFindingElements` adapters, and both read
the stories' states from `packages/core/lib/inspectionTopicPageStories.ts` and `newInspectionStories.ts`. No component
was added for either app.

Compared the stories in the web Storybook at 375 px and on the iPhone 17 simulator on 2026-12-17. The Go package
change shows the same row in both: the summary, the module path as the source link, and **Open · New**. Its popup
shows the same heading, texts, **The issue**, versions, workspace, **Evidence**, call site, **The dependency** and
**The fix** with its `go` commands. The web's source link opens the repository's `go.mod` at the inspected commit, and
native passes the same `href` from core to its `AnchorLink`. The oversized pick shows **About $1,138.80** and
**345.0 MB of 345.0 MB** in both, with the same five workspaces and sizes and an enabled **Start inspection**.

Existing adaptations, unchanged: the row's source link is in the link color on native and underlines on hover on the
web, and native shows the picker in a sheet with switches. Not verified: Android, the largest text size, a tap on the
native source link through to the browser, and a signed-in Topic page of a real Go Inspection on either client. The
native story reads Teams from the api, which was not running, so its Teams field showed its load error.

## Declared versions of Maven and Gradle packages

The web reference is `inspection/InspectionTopicSection.tsx` with its `TechStack` story. A Gradle project with no
lockfile only asks for a version, so the popup's version line starts with **Declared** where every other package's
line starts with **Installed**. Core's `InspectionPackageChangeInfo` writes the line, and both apps render it through
their `inspectionFindingElements` adapters. The story's Gradle row comes from
`packages/core/lib/inspectionTopicPageStories.ts`, which both Storybooks read. No component was added for either app.

Compared on 2026-12-22 in the web Storybook at 375 px and in the code of both adapters. The web popup shows
**Declared 2.19.0 · Recommended 2.23.1 · Latest at inspection 2.23.1**, then the workspace, the evidence link and the
call site. Both adapters draw the line in the same small muted text and the links in the link color. The row's package
link opens the build file at the line that declares the version, through the same `href` from core.

Not verified: the row and its popup on a device or a simulator, the largest text size, and a signed-in Topic page of a
real Maven or Gradle Inspection on either client.

## Rendered comparisons to run

The new states to compare with carlnotes.com at 375 pixels, in light and dark, with the result or the gap. Each state
has a React Native Storybook story; the device comparison runs on the rebuilt development client.

| State | Story | Compared |
| --- | --- | --- |
| Menu updates and overflow | `Layout/UserMenu`, `Common/UpdateCountBadge` | 2026-12-31. Compared web `Layout/HeaderMenu` at 375 px with iOS and Android. Checked Café, Teams, Activity, Admin, long-press details, navigation from the count, clearing an invitation and visitor links with local fixtures. Live account changes and invitation responses were not exercised. |
| Activity invitations | `Table/TopicSubscriptionsTable`, `Table/TopicNameLink` | 2026-12-31. Compared web at 375 and 1280 px with iOS and Android. The shared table passes each row's pending invitation to its Topic badge. Checked Topic names and counts after horizontal scrolling, native long-press details, web tooltips and the read-only web view. Tests cover accepted and declined rows with fixtures. No live invitations changed. |
| The topic screen's loading state with a row of film cards, the player card, and the empty section cards, and its player card with and without the podcast feed button | `Topic/TopicSkeleton`, Default, FilmCard, PlayerCard, PlayerCardWithFeedButton | not yet, stories only |
| A team's loading state with its four card sections over its three tables | `Layout/PageSkeleton`, Team | not yet, stories only |
| The visitor hero | `Layout/HomeHero`, Visitor | The 375 px dark web preview and iPhone SE Home share the image size, search icon alignment, and toolbar overlap. The note opens a web popover and a native sheet. |
| The sign-up prompts | none, the sign-up screen is a route | not yet |
| The invitation screen's states | `Invite/InviteNotice` | not yet, stories only |
| The sign-in buttons with GitHub | none, the sign-in screen is a route | not yet |
| The menu's appearance items | none, the item follows the saved choice | not yet |
| The visitor's chat sign-up sheet | none, opened from the launcher | not yet |
| The report sheet with the author's block | `Common/ReportIssueDialog`, WithAuthorBlock | not yet, stories only |
| The reaction row on a Topic and in a Finding's sheet, as a visitor | `Social/ReactionRow`, WithReactions and Visitor | not yet |
| The reaction picker with the user's own type | `Social/ReactionRow`, OwnReaction | not yet |
| The comment thread on a Topic and in a Finding's sheet, as a visitor | `Social/CommentThread`, WithComments and Empty | not yet |
| A signed-in save of a type, a comment written in the sheet, and its delete | `Social/ReactionRow`, `Social/CommentThread` | not yet |
| The report sheet from a hot take's flag | `Common/ReportIssueDialog`, WithAuthorBlock | not yet |
| Both components at the largest text size | `Social/ReactionRow`, `Social/CommentThread` | not yet |
| A reply to a hidden message | `Chat/ChatRoomMessageBubble`, HiddenQuote | not yet, stories only |
| The Blocked people section's states | `Account/UserBlocksSection` | not yet, stories only |
| The Blocked link and its section scroll | `Account/ProfileSummaryLine`, `/account?section=blocked-people` | not yet, stories only. The web opens the section at `/account#blocked-people`. The app has no hash anchors, so `PageScreen` scrolls to the section from the route's `section` param |
| The Terms acceptance sheet | `Session/TermsAcceptanceSheet` | not yet, stories only |
| The sign-up screens' acceptance line | `Session/TermsAgreementText` | not yet, stories only |
| The update notice with and without a minimum | `Session/AppUpdateNotice` | not yet, stories only |
| The Account screen's version line | `Account/AppVersionLine` | not yet, stories only |
| The read-only plan cards | `Account/PlanCard` | not yet, stories only |
| A budget failure without the upgrade line | `Topic/TopicScanRecap`, BudgetFailed | not yet, stories only |
| The Notifications section's states | `Account/NotificationsSection` | no web state to compare: the card and switch follow the web's Invites card and email switch; stories only |
| The push permission sheet | `Push/PushPermissionPrompt` | no web state to compare: follows the Terms sheet; stories only |
| The private composer's suggested reply, the new-topic chat's example, and the longest suggestion at the largest text size, in light and dark | `Chat/ChatComposer`, SuggestedReply, SuggestedReplyDark, LongSuggestedReply, ExampleTopic, ExampleTopicDark | not yet on a device, stories only. The web stories hold one line and the same composer height with and without a suggestion at 390 px and 200 percent text. The app's overlay keeps the input's 44-point minimum and a one-line `numberOfLines`, unverified at the largest system size |
| The mic idle, ringed for listen mode, and waiting | `Chat/MicButton` | not yet, stories only |
| The recording bar from silence to a full meter | `Chat/RecordingBar` | not yet, stories only |
| The play button idle, loading, playing, and paused | `Chat/SpeechPlaybackButton` | Both use the 14px solid primary icon. Mobile reserves 48 units for the button with 8 units between actions. Verified both palettes in Chrome and tested the native player with simulated audio. Device rendering, VoiceOver and TalkBack remain unverified. |
| The podcast mic's faces and the dock in each question phase | `Podcast/PodcastEpisodeQuestionControls` | not yet, stories only |
| The profile's header, another person's and one the user blocked | `Account/ProfileHeader` | Android emulator 2026-11-10, a visitor, dark: another person's header, Team Up with its highlighted icon, the Featured sections, the tables, and `Visitors: 2` at the end match the web. A blocked person's header not yet |
| The news list with its window picker, its page buttons, and its empty and failed lines | `Social/TopicUpdatesList` | Android emulator 2026-11-10, a visitor, dark: the profile's Week rows with their note icons match the web. The page buttons and the empty and failed lines not yet |
| The mention list in its sheet | `Social/CommentMentionList` | not yet, stories only |
| The Topic Post info sheet from a card's note icon and from a news row's notebook-pen tile | `TopicPost/TopicPostInfo` | not yet, stories only |
| The share sheet with a Topic Post shared in its topic's place, a public topic's and an invite topic's | `Share/ShareTopic` (`TopicPost`, `InviteTopicPost`) | not yet, stories only. Web reference: carlnotes dev site as an admin at 390 by 844, 2026-11-10, the post page's Share dialog titled Share post and the info popover's Share with the post's link and title, no Copy RSS and no report options |
| The picks sheet with its ranked rows | `Common/RankDialog` | not yet, stories only |
| The Featured Posts section on the home, the profile, and a team page, and the Featured posts sheet from the profile and from a Topic Post's screen | `Common/RankDialog` (`ProfilePosts`, `ProfilePostsPage`), `TopicPost/TopicPostCard` | not yet, stories only. Web reference: carlnotes dev site as a visitor 2026-11-10, the home's Featured posts under Featured podcasts and the profile's Featured Posts under Featured Podcasts, one card each |
| The film player with its play button over the poster and Mute, the player card without Watch, and the podcast episode screen's Coffee Break film and Coffee Break podcast sections | `Podcast/TopicVideoPlayer` (`Poster`), `Podcast/PodcastEpisodePlayerCard` (`WithFilm`) | not yet, stories only. The web was compared in the browser at 390 and 1280 wide, light and dark, on 2026-11-10 |
| The theme song's credits as the headphones tile right after the film section's and the podcast section's titles on the topic screen and the podcast episode screen, with the aside and the count at the far right, and the comment section's mention badge right after its title | `Podcast/PodcastThemeSongNote` (`BesideSectionTitle`), `Podcast/TopicVideoSection` (`Open`) | not yet, stories only. The web was checked in the browser at 390 and 1280 wide, light and dark, on 2026-11-10 |
| The film player in its card, with the skips and the speed before the film plays and a press on each starting the film, and no image controls in the card | `Podcast/TopicVideoPlayer` (`Card`) | not yet, stories only. The web was checked in the browser at 390 and 1280 wide, light and dark, on 2026-11-10 |
| The topic screen's Coffee Break cinema as paged film cards, six to a page, with the filming line under the title while a newer film renders, where the web shows it before the count and wraps it under the title if the row runs out of room | `Podcast/TopicVideoSection` (`Open`, `NewerVideoRendering`) | not yet, stories only. No device or browser check yet |
| The film section while a film renders: on the topic screen the shimmering line "🎬 Carl and Vienna are filming..." under the title, where the web shows it before the count and wraps it under the title if the row runs out of room, and on the podcast episode screen the recording card's frame, cover, and title with that line | `Podcast/UnpublishedPodcastEpisodeCard` (`VideoRendering`), `Podcast/TopicVideoSection` (`VideoRendering`, `NewerVideoRendering`) | not yet, stories only. No device check and no browser check yet: the dev data has no film row that is rendering |
| Edit film in the action menu of the podcast episode screen and the topic screen, its sheet with the Image label and the film's image at 16:9 under the camera badge, and Featured films right above Featured podcasts on the podcast episode screen | `Topic/TopicImageEditor` (`TopicVideo`, `TopicVideoLimitReached`) | not yet, stories only. The web was checked in the browser at 1280 wide in light and 390 wide in dark on 2026-11-10, with Edit film in both menus. Featured films on the podcast episode page was not, since the dev account does not own the one topic with a film |
| A film card with the film's own image and the round play button centered over it, which opens the Video sheet and plays the film | `Podcast/PodcastEpisodeCard` (`FilmCard`), `Podcast/PodcastEpisodeVideoButton` (`Card`) | not yet, stories only. The web was checked in the browser at 390 and 1280 wide on 2026-11-10 |
| The profile's Featured Films section with the film cards' play button, a Featured Podcasts card with play alone, and the Featured films sheet | `Podcast/PodcastEpisodeCard` (`ProfileFilmCard`, `ProfileWithFilm`), `Common/RankDialog` (`ProfileFilms`) | not yet, stories only. No web reference yet either: the dev database holds no film, so neither profile renders the section |
| A team screen's Featured Films section right before Featured Podcasts, and its Featured Posts with every post of the team's topics | `Podcast/PodcastEpisodeCard` (`FilmCard`), `TopicPost/TopicPostCard` | not yet on a device. The screen renders the profile's sections and cards |
| A Topic Post's card, its draft, and one with no summary | `TopicPost/TopicPostCard` | Android emulator and iPhone simulator 2026-11-10: a published card matches the web, except that its note icon follows the title's block and the web's follows the title's last word, so a screen reader reaches the button by itself. Its sheet shows the linked byline and Carl's Notes in the scroll box. A draft and a card with no summary not yet |
| The Topic Posts section, empty, for an editor, and with cards | `TopicPost/TopicPostsSection` | Android emulator, a visitor, and iPhone simulator, a follower, 2026-11-10: the section with a card and no Post button matches the web, in the screen's own insets. The empty card and the Post button for an editor not yet on a device: neither account may publish, and the on-device Storybook did not open the story |
| The Topic Post editor on a short draft, a ready draft, and a conflict | `TopicPost/TopicPostEditor` | not yet, stories only |
| Chat examples and Fix Prompt sketches | `Chat/ChatMarkdown` (`CodeBlocks`, `FixSketch`) | 2026-12-30. Compared 375 px Chrome and isolated native views on iOS and Android. Matched languages, colors, line numbers and bare controls. On Android verified Copy feedback, the Share sheet payload, wrapped lines and blank lines in dark mode. The sheet was dismissed. Nested list and quote fences stay in native Markdown. |
| Live numbers and loading mugs | `Common/FlashingCount`, `CoffeeLoading` | 2026-12-30. Checked formatted counts and the waiting mug on both devices. Saw the change and fade on Android and checked both motion stories on web. An Android fixture that supplied reduced motion through the accessibility API changed the number without a flash. The system setting was unchanged. |
| Conversation details | `Chat/ChatRoomDetails`, web `Chat/ChatOptionsMenu` | 2026-12-30. Compared the web tooltip with the iOS picker and isolated Android details. Verified expansion, link label, member and overflow count on iOS. Android loaded two older fixture pages, scrolled to the first unread mention and returned to the latest message. Hook tests cover retry and missing targets. Live room navigation was not exercised. |
| Team leader's Add Topic | `team/AddTopicButton.tsx` in both apps | 2026-12-30. Checked the direct shortcut, focus, filtering, empty match and retained New topic action with iOS fixtures. Verified filtering, scrolling with the keyboard up, Back and swipe dismissal on Android after rebuilding the debug client. Team writes were not exercised. |
| Code blocks in a written Topic Post | `TopicPost/TopicPostPage` (`CodeBlocks`), web `TopicPostReader` at 375 px | 2026-12-30, light and dark. The shared `TopicPostPage` supplies the body. Both readers use core’s highlighter. Mobile draws selectable text because `EnrichedText` supports one color per block. The iOS simulator and Android emulator matched web for Auto, TypeScript, Plain text, indentation, blank lines and a following link. Code wrapped at enlarged text sizes. Compared all ten blocks of “Read everything. Obey nothing.” with the web output. Used isolated `TopicPostBody` previews because the installed clients lacked native modules for the full app. Code nested in lists or quotes stays with the native rich text reader. |
| A Topic Post's page with and without a summary, and at the largest text size | `TopicPost/TopicPostPage`, with the system text size at its largest | Android emulator 2026-11-10, a visitor, dark: the header, the byline, the Coffee Break Discussion card, the body, and Hot takes matched the web, with the Ask Carl button the page had then. The page without that button not yet. A page with no summary and the largest text size not yet |
| A link preview card with an image, text only, a domain only, and loading | `Common/LinkPreviewCard` (`Article`, `TextOnly`, `DomainOnly`, `Loading`) | Android emulator 2026-12-10, light and dark: the bubble fill on the card surface, the favicon's round chip, the type roles, and the gaps match the web. iPhone simulator 2026-12-10, light and dark: the same, and a press on the card opens the article in the in-app browser |
| A link Topic Post's card and its info button | `TopicPost/TopicPostCard` and `TopicPost/TopicPostInfo` (`LinkTopicPost`) | Android emulator 2026-12-10, light and dark: Posted by and the domain with its arrow match the web. iPhone simulator 2026-12-10: the same. The arrow includes the text presentation selector, which keeps iOS from drawing it as an emoji |
| Written and link Topic Post bylines | `TopicPost/TopicPostPage` (`Default`, `LinkTopicPost`, `ReaderLinkTopicPostNoTake`, `AuthorLinkTopicPostNoTake`) | 2026-12-13, light and dark on the rebuilt Android client on Pixel_10a (API 37, 375 dp, 984 px at 2.625×) and iPhone SE (3rd generation, iOS 27.2, 375 pt). Both match the web’s full “Written by CoffeeReader” and “Posted by CoffeeReader” followed by “for Home espresso”. The Pixel previously dropped CoffeeReader on written posts. The Android theme now uses glyph advances for line breaks, matching React Native’s measurements. The full byline also appeared at the Pixel’s original 1080 px width in light mode. |
| The link Topic Post page before Carl's Take | `TopicPost/TopicPostPage` (`ReaderLinkTopicPostNoTake`, `AuthorLinkTopicPostNoTake`) | 2026-12-13, both phones and web at 375, light and dark. The details line followed the reactions. Readers saw the author's take below the link card. Authors also saw Carl's empty take with Regenerate. The iPhone showed the card without its preview image during this check. |
| Simulated “Imported by” label and Podcast Episode byline | Temporary fixtures using the Topic Post page’s `Byline` and `PodcastEpisodeByline` | 2026-12-13, same devices at 375, light and dark. “Imported by CoffeeReader” and “Recorded by CoffeeReader” stayed intact. “for Home espresso” wrapped to the next line in both. Topic Posts have two kinds, written and link. The temporary “Imported by” label tested text layout only. |
| Topic owner, viewer counts and editor footer | `Topic/TopicPageContent` (`Default`), `Common/ViewerCountLine` (`LinkTopicPostAuthor`), `TopicPost/TopicPostEditor` (`ShortDraft`) | 2026-12-13, same devices at 375, light and dark. Both showed “Brewed by CoffeeReader”, “Visitors: 42” with “Link clicks: 7”, and “120 of 300 words · Saved” in full. The counts and footer matched the web. The viewer count check set `isActiveRoute` to `true` because the inactive story omits Visitors on both phones. |
| The link editor: a link draft, a failed preview, and a published link Topic Post | `TopicPost/TopicPostEditor` (`LinkDraft`, `LinkDraftFailedPreview`, `PublishedLinkTopicPost`) | not yet re-checked since the title moved above the link field and Your take became a short box that grows. Android emulator and iPhone simulator 2026-12-10 matched the web's earlier layout: the link field with its ×, the card, the domain-only card, the footer's length, and the published field without its ×. Out of focus the link field ends a link too long for it with an ellipsis on iOS, where the web clips it, because a single-line iOS field otherwise wraps the link out of the field |
| The Coffee Break Discussion card playing, recording, with none, with the note's form, and at the limit, and its transcript closed at first and open after a press on its name | `TopicPost/TopicPostDiscussionCard` (`TranscriptOpen`) | not yet, stories only. Web reference: carlnotes dev site as a visitor at 390 by 844, 2026-11-10, the caret before the name, closed at first, and each turn after its speaker's name once open |
| The tag under a question asked from a Topic Post's screen | `Chat/TopicPostTag` | not yet, stories only |
| A Topic Dashboard and a Podcast Dashboard with every section open, and one with no visitors yet | `Dashboard/Dashboard` (`TopicDashboard`, `PodcastDashboard`, `NoVisitorsYet`) | not yet, stories only |
| The avatar header for a person and a team, and while it loads | `Common/AvatarHeader` (`User`, `WithSummary`, `Team`, `Loading`, `LoadingWithSummary`, `LoadingWithTeamDropdown`) | not yet, stories only |
| The top ten as native rows, and with podcast and film plays under Both | `Dashboard/DashboardBarChart` (`TopTen`, `PodcastAndFilmPlays`) | not yet, stories only |
| The pie | `Dashboard/DashboardPieChart` (`Share`) | not yet, stories only |
| The trend over 30 days | `Dashboard/DashboardTrendChart` (`Trend`) | not yet, stories only |
| The word cloud | `Dashboard/DashboardWordCloud` (`Words`) | not yet, stories only |
| The map with its pins and with none | `Dashboard/PlaceMap` (`Pins`, `NoPins`) | not yet, stories only |
| A point's sheet from a bar, a slice, a word, a trend day, and a place | none, opened from a chart | not yet |
| Team Dashboard's team dropdown, and a non-member's summary strip alone | none, the screen is a route | not yet |

## Layout requests and media intent

Both apps read the signed-in layout badges from `GET /api/badges` in one foreground poll. The web browser opens an
anonymous storage connection on play intent. The native player manages its own connection and reads the episode
before playback.

## Telemetry on shared controls

The web references are SearchPage, ShareOptions and the Fix Prompt dialog. The apps reuse core’s Inspection controls and shared visit dispatch.
Native search results and share sheets use their own platform callbacks. Web counts a text download at dispatch. Both
count a share once the sheet reports it. On a phone, the web's Fix Prompt export shares its markdown file, and the app
shares the prompt's text.
Permission and notification responses use native APIs. These changes add no visible controls. The device checks above remain outstanding until run on a development build.

## Skills

Web `TopicEditorChoiceDialog` and native `TopicEditorChoiceSheet` both render `TopicEditorChoice`. Admins use the
existing Popover on web and ChoiceSelect on native, with Inspection, Skill and Releases. Its action trigger wraps the
existing outline Button to preserve height, hit slop and text style while the native menu handles positioning and focus.
Both EditTopicModal adapters use the same Package state and save. Web and mobile
`components/topic/SkillTopicSection.tsx` render the shared SkillTopicSection. A Skill without a published guide and Open
Source Releases show no such section. Web and mobile `components/topic/TopicExplainerLink.tsx` link the docs page about
Inspections under the name of a Skill, Open Source Releases and every Inspection. The app gives the link a row of its
own under the image, where the web puts it at phone width. Both show New discoveries before the published Skill, outside
the guide. Both label the assigned Topic’s sections New discoveries, Specs, Configuration, Checkpoints with Notebook,
and Skill notes. Checkpoints shows the short count, such as 0 updates · 2 notes. The header action can wrap below the
count to keep the title intact. Notebook uses Release note 💻 or Release notes 💻 and keeps rating and pagination
controls. The native Sheet draws its title icon with the same primary glow as the web dialog and embedded view. Both
leave the surrounding text sharp. Both TopicScanButton adapters use the shared label with CpuAi and Update for Skills,
including blocked actions. Running Skills show Carl is updating… and Inspections show Carl is inspecting… after any wait
for a read. Both preserve stop controls. Ordinary Topics keep Tasting notes. Inspections show the capitalized kind
followed by lowercase notes. Both show a fixed CpuAi heading and a highlighted copy action. The web small-screen
breakpoint and native window width shorten the label to Copy below 640. Both keep the full accessible name. A successful
copy shows Copied install command or Copied for 1.5 seconds. A failed copy leaves the label alone. View on GitHub sits
alongside the package name inside the card with a decorative Lucide ExternalLink icon. Each entry leaves an extra space
before the lowercase source link and uses the same icon. Both render safe Markdown with standard links in the podcast's
shared ReadingCard. Only overflowing guides offer read more and read less. Each entry shows its range in the guide. Web
uses a CSS mask and keyboard scrolling. Native uses ScrollView, an SVG fade and ScrollIndicator. Compare the Published
and Unpublished stories on both clients. Compare the SkillPage story under SkillTopicSection on web with
TopicPageContent on mobile for section order, the blocked Update action, headings and counts. The calendar filter and
counts are shared. The operational admin table stays on web.

Compare the menu size, outline, icons, chevron, focus, Team preset, visibility lock, save error, labels, entry links and copied command on a device and a browser.

The admin's Language choice sits beside Package in EditTopicModal on web and mobile. Reuse web Select and mobile ChoiceSelect for keyboard and sheet behavior. Both use the same registry options and edit state. Test wrapping, long module paths, keyboard focus and TalkBack or VoiceOver on a phone.

Both platforms render the shared Topic image and video pill through their existing Nightshift Badge. The icon comes from
the kind's definition: CpuAi for a Skill and Rocket for Open Source Releases. Web draws it inside a decorative span.
Mobile uses the native Icon adapter and a single-line label. The compact Topic row and header keep Skill in the
accessible name. The shared TopicImage omits the pill on 48 by 32 result thumbnails. The full image and player display
Skill or Releases after the icon.

The Finding's popup on web and its sheet on native show the package's Skill in the shared FindingTopicRow, with the same
podcast and film buttons. The shared FindingSkillAction sits at the far right of a Finding's row, and at the far right
of the title in the popup or sheet. It is the View Skill link, or an admin's Make a Skill button if the package has no
Skill. The button asks for confirmation first, in ConfirmDialog on web and in a native alert in the app. If the server
can't fill in a field, both open EditTopicModal with that field marked in the destructive color and a note under it. Web
moves the focus to the field, and native opens the sheet at it.

The Topic and episode menus share the Edit skill label and pencil action. Both platforms open the existing form directly with the title Edit skill. Ordinary Topics keep the choice between the form and Carl.

### Touch targets in chat and sheets

Compared the web ChatTurnBlock, ChatRoomMessageBubble, MentionSuggestionList and Team AddTopicButton with
local iPhone and Pixel previews. Mobile keeps the compact icons inside 48-unit Nightshift buttons. Adjacent
actions and list choices have an 8-unit gap. The Android handle closes a sheet and its keyboard together.
Tested Add Topic filtering, scrolling and dismissal, room details, Fix Prompt tabs, and selecting a mention.
These fixtures use local data and leave Team membership and messages unchanged.

## Inspection Skills

The references are the web InspectionReportCard, NewInspectionDialog and InspectionStartButton. Both clients render core's same-name components, InspectionWorkspacesSection, InspectionFindingInfo and InspectionPackageChangeInfo. Core owns link eligibility, usage events, unknown-version coverage, migration sites and whole-dollar rounding. Web uses AnchorLink with onClick. Native uses its accessible AnchorLink with onPress and a wrapping Text row. Each client keeps its existing dialog or sheet and estimate highlight. No separate mobile component was added.
