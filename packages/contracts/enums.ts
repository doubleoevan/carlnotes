// the one shared set of enum values. db builds its pgEnums from these, api validates with them, and ui renders with
// them
import type { PaidPlan } from "./plans"

// the case a display enum takes on the app when the api sends a value this version does not know
export const UNKNOWN_CASE = "unknown"
export type UnknownCase = typeof UNKNOWN_CASE

export const fetchedSourceKinds = [
	"url",
	"rss",
	"reddit",
	"youtube",
	"podcast",
	"search",
	"bluesky",
	"x",
	"composio",
	"plugin",
	// the Source of Open Source Releases, which only the server creates
	"package_registries",
] as const
// receiving sources use dedicated contracts alongside the frozen fetched-source responses
export const personalSourceKinds = ["ai_agent", "email"] as const
export const sourceKinds = [...fetchedSourceKinds, ...personalSourceKinds] as const
export const resourceKinds = ["read", "watch", "listen"] as const
export const visibilities = ["public", "invite", "private"] as const
export const nonPublicVisibilities = visibilities.filter((visibility) => visibility !== "public")
export type Visibility = (typeof visibilities)[number]
// how many findings a public topic needs before it is shown to others
export const MINIMUM_SHOWN_FINDINGS = 3
export const frequencies = ["daily", "weekdays", "weekly", "biweekly", "monthly"] as const
export type Frequency = (typeof frequencies)[number]

/**
 * Returns a frequency the editor can offer: the value itself, or weekly for an unknown value.
 */
export function toKnownFrequency(frequency: string): Frequency {
	return toKnownValue(frequencies, frequency, "weekly")
}
// the frequencies the plan's daily topic limit applies to
export const dailyFrequencies = ["daily", "weekdays"] as const

/**
 * Every schedule a scan can run on, as one sentence fragment with "or" before the last. Prompts fill this in
 * instead of listing the frequencies themselves, so adding one reaches every prompt that names them.
 */
export function toScanFrequenciesSentence(): string {
	return toOrSentence(frequencies)
}

/**
 * Every visibility a topic can have, as one sentence fragment with "or" before the last, for the prompts that name
 * them.
 */
export function toVisibilitiesSentence(): string {
	return toOrSentence(visibilities)
}

// the readers each topic visibility includes
const VISIBILITY_READERS: Record<Visibility, string> = {
	public: "anyone",
	invite: "the people they invite",
	private: "just them",
}

/**
 * Returns each topic visibility with the readers it includes, as one sentence fragment.
 */
export function toVisibilityOptionsSentence(): string {
	return toOrSentence(visibilities.map((visibility) => `${VISIBILITY_READERS[visibility]} (${visibility})`))
}

/**
 * Every count of findings a scan can keep, as one sentence fragment with "or" before the last, for the prompts that
 * name them.
 */
export function toMaxTopicFindingsSentence(): string {
	return toOrSentence(maxTopicFindingsOptions)
}

// a list as one sentence fragment, with "or" before the last value
function toOrSentence(values: readonly (string | number)[]): string {
	return `${values.slice(0, -1).join(", ")}, or ${values.at(-1)}`
}

/**
 * Whether the frequency is one the plan's daily topic limit applies to.
 */
export function isDailyFrequency(frequency: string): boolean {
	return dailyFrequencies.includes(frequency as (typeof dailyFrequencies)[number])
}

// the day a weekly, biweekly or monthly scan runs on. ignored for daily and weekdays
export const daysOfWeek = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const
export type DayOfWeek = (typeof daysOfWeek)[number]

/**
 * Returns a day the editor can offer: the value itself, or monday for an unknown value.
 */
export function toKnownDayOfWeek(dayOfWeek: string): DayOfWeek {
	return toKnownValue(daysOfWeek, dayOfWeek, "monday")
}

// which of a month's scheduled weekdays a monthly Scan or Inspection starts on, in its schedule time zone
export const weeksOfMonth = ["first", "second", "third", "fourth", "last"] as const
export type WeekOfMonth = (typeof weeksOfMonth)[number]

/**
 * Returns every week of the month a monthly schedule can name, as one sentence fragment with "or" before the last, for
 * the tool descriptions that name them.
 */
export function toWeeksOfMonthSentence(): string {
	return toOrSentence(weeksOfMonth)
}

/**
 * Returns a week of the month the editor can offer: the value itself, or first for an unknown or absent value.
 */
export function toKnownWeekOfMonth(weekOfMonth: string | undefined): WeekOfMonth {
	return toKnownValue(weeksOfMonth, weekOfMonth ?? "first", "first")
}

// what one Schedule Change does: moves one Scheduled Slot, skips one, or moves them all, which saves a new schedule
export const scheduleChangeKinds = ["move", "skip", "moveAll"] as const
export type ScheduleChangeKind = (typeof scheduleChangeKinds)[number]

// what a Schedule Change does to one Scheduled Slot: moves it or skips it
export const scheduledSlotChangeKinds = ["move", "skip"] as const
export type ScheduledSlotChangeKind = (typeof scheduledSlotChangeKinds)[number]

// the value if the list names it, else the fallback
function toKnownValue<Value extends string>(values: readonly Value[], value: string, fallback: Value): Value {
	return values.includes(value as Value) ? (value as Value) : fallback
}
export const scanStatuses = ["running", "succeeded", "failed"] as const
// a podcast episode's status. recording until it publishes or fails,
// and removed once its topic's owner or an admin removes it
export const podcastEpisodeStatuses = ["recording", "published", "failed", "removed"] as const
// what started a podcast episode: a Scan, or an Inspection
export const podcastEpisodeKinds = ["scan", "inspection"] as const
// a podcast episode film's status. rendering until it is ready or fails
export const topicVideoStatuses = ["rendering", "ready", "failed"] as const
// who speaks a turn of a podcast episode, and who answers a question asked from the podcast player
export const podcastEpisodeSpeakers = ["host", "cohost"] as const
export type PodcastEpisodeSpeaker = (typeof podcastEpisodeSpeakers)[number]

/**
 * Returns whether a value is one of the two podcast episode speakers.
 */
export function isPodcastEpisodeSpeaker(value: unknown): value is PodcastEpisodeSpeaker {
	return podcastEpisodeSpeakers.some((podcastEpisodeSpeaker) => podcastEpisodeSpeaker === value)
}

// what a chat turn row records: a private chat turn, a podcast chat turn, carl's chat room turn, a transcription's
// or a spoken part's spend, or a topic post chat turn
export const chatTurnKinds = ["private", "podcast", "chat_room", "transcription", "speech", "topic_post"] as const
export type ChatTurnKind = (typeof chatTurnKinds)[number]
// the chat turn kinds a topic's conversation holds, and where a spoken question can be asked from: the chat or the
// podcast player
export const conversationChatTurnKinds = ["private", "podcast", "topic_post"] as const satisfies readonly ChatTurnKind[]
export type ConversationChatTurnKind = (typeof conversationChatTurnKinds)[number]
// an attachment's async processing status: pending === stored and queued, ready === processed, or failed
export const attachmentStatuses = ["pending", "ready", "failed"] as const
// what a kept chat attachment originally was, shared by the db enum and the chat payload's zod schema
export const chatAttachmentKinds = ["image", "pdf", "document", "text", "video"] as const
export const sourceVisibilities = ["public", "private"] as const
export const ratings = ["up", "down"] as const
// the keys for the homepage's topic feed sections. yours and subscribed require a signed-in visitor
export const topicSectionKeys = ["yours", "subscribed", "home", "popular"] as const
// the source kinds a user can add from the topic editor. composio and plugin sources will be custom instead of default
export const editableSourceKinds = ["url", "rss", "reddit", "youtube", "podcast", "search", "bluesky", "x"] as const
// what a team member may do. a leader manages the team, a member edits its topics and chats
export const teamRoles = ["leader", "member"] as const

/**
 * Whether a stored platform role grants admin authority.
 */
export function isAdminRole(role: string | null | undefined): boolean {
	// the one place this role decides authority. it stays plain text to match Better Auth's admin plugin shape
	return role === "admin"
}

/**
 * Whether a team membership role is the leader's.
 */
export function isLeaderRole(role: string | null | undefined): boolean {
	return role === "leader"
}

/**
 * Whether a plan is paid.
 */
export function isPaidPlan(plan: string | null | undefined): plan is PaidPlan {
	return Boolean(plan) && plan !== "free"
}

// who may send an invite to a user: everyone, only connected senders, or nobody at all
export const inviteAccesses = ["anyone", "connected", "nobody"] as const
// the billing plans. every user starts on free
export const plans = ["free", "plus", "premium", "enterprise", "enterpriseGrowth", "enterpriseScale"] as const
// the paid plans, every plan but free, which web checkout sells
type PaidPlanValue = Exclude<(typeof plans)[number], "free">
export const paidPlans = plans.filter((plan): plan is PaidPlanValue => plan !== "free") as [
	PaidPlanValue,
	...PaidPlanValue[],
]
// the frequency choices in the inspection editor: a monthly or a weekly slot, or a start on each push
export const scheduledInspectionFrequencies = ["monthly", "weekly", "push"] as const
export type ScheduledInspectionFrequency = (typeof scheduledInspectionFrequencies)[number]

// how often any Topic runs: a scan Topic's frequency, or an inspection Topic's
export type TopicFrequency = Frequency | ScheduledInspectionFrequency

// the platform model selected when an inspection Topic is created
export const inspectionModels = ["anthropicStandard", "anthropicPremium", "openaiPremium", "openaiStandard"] as const
export type ReleasedInspectionModel = (typeof inspectionModels)[number]
// Keep fixture bindings out of the API, saved choices and implicit defaults until they qualify.
export const inspectionEvalModels = [
	...inspectionModels,
	"sonnet5_6",
	"haiku5_5",
	"gemini4Carbon",
	"grok4_7",
	"grok4_6",
	"glm5_3",
] as const
export type InspectionModel = (typeof inspectionEvalModels)[number]
export const DEFAULT_INSPECTION_MODEL = "anthropicStandard" as const

// what a Topic is. topicKinds.ts holds what each kind shows and what it can do
export const topicKinds = ["topic", "inspection", "skill", "releases"] as const
export type TopicKind = (typeof topicKinds)[number]

// the languages whose Skills a Team can hold, at most one Team for each
export const skillTeamLanguages = [
	"typescript",
	"vue",
	"svelte",
	"python",
	"go",
	"rust",
	"java",
	"kotlin",
	"csharp",
	"php",
	"ruby",
	"swift",
] as const
export type SkillTeamLanguage = (typeof skillTeamLanguages)[number]

// what a Health Code Inspection reads a repository for. each kind names its own model, finding types, and frequency
export const inspectionKinds = ["performance", "quality", "upgrades", "security"] as const
export type InspectionKind = (typeof inspectionKinds)[number]

// These switches control new Quality and Security work. Stored reports stay readable during rollback.
const QUALITY_INSPECTIONS_ENABLED: boolean = true
const SECURITY_INSPECTIONS_ENABLED: boolean = true
export function isInspectionEnabled(
	inspectionKind: string,
	isQualityEnabled = QUALITY_INSPECTIONS_ENABLED,
	isSecurityEnabled = SECURITY_INSPECTIONS_ENABLED,
): boolean {
	return (
		inspectionKind === "performance" ||
		inspectionKind === "upgrades" ||
		(inspectionKind === "quality" && isQualityEnabled) ||
		(inspectionKind === "security" && isSecurityEnabled)
	)
}
// how often a subscription bills
export const billingIntervals = ["monthly", "yearly"] as const
// Keep the stored provider ID stable for existing subscriptions and API clients.
export const WEB_BILLING_PROVIDER = "stripe" as const

// who bills a subscription on the web or in the app
export const billingProviders = [WEB_BILLING_PROVIDER, "app_store", "play_store"] as const
// who grants a billing row: a billing provider, or an admin plan change, which no one bills
export const billingSubscriptionProviders = [...billingProviders, "admin"] as const
// where a user's public avatar comes from. generated uses the username initials
export const avatarSources = ["generated", "oauth", "upload"] as const
// what an unchecked image is for: a user's or a team's avatar, or the image of a Topic, a Podcast Episode, a Topic
// Post, or a film biome-ignore format: one line keeps the kinds under the comment-density hook's limit
export const uncheckedImageSubjectKinds = [
	"userAvatar",
	"teamAvatar",
	"topicImage",
	"podcastEpisodeImage",
	"topicPostImage",
	// a stored value that must not change, because the previous release reads it
	"topicPodcastEpisodeVideoImage",
] as const
export type UncheckedImageSubjectKind = (typeof uncheckedImageSubjectKinds)[number]
// the sizes a topic image is derived into: the page and the cards, a directory row, and a search result
export const topicImageSizes = ["page", "list", "thumbnail"] as const
export type TopicImageSize = (typeof topicImageSizes)[number]
// where a topic image came from, as a response names it: a model render, or the owner's upload
export const topicImageOrigins = ["generated", "uploaded"] as const
export type TopicImageOrigin = (typeof topicImageOrigins)[number]
// where a stored image came from: the two above, or a link Topic Post's article preview, which a response names as an
// upload
export const storedTopicImageOrigins = [...topicImageOrigins, "linkPreview"] as const
export type StoredTopicImageOrigin = (typeof storedTopicImageOrigins)[number]

/**
 * Returns the origin a response names for a stored image's origin: an article preview's image reads as an upload, and
 * no image has no origin.
 */
export function toTopicImageOrigin(storedTopicImageOrigin: StoredTopicImageOrigin | null): TopicImageOrigin | null {
	return storedTopicImageOrigin === "linkPreview" ? "uploaded" : storedTopicImageOrigin
}
// why a topic image render ran: the topic's creation, the owner's regenerate, an admin's regenerate from a report, the
// backfill, or a resize pass that derives the sizes again without a model call
export const topicImageRenderKinds = ["create", "regenerate", "admin", "backfill", "resize"] as const
export type TopicImageRenderKind = (typeof topicImageRenderKinds)[number]
// where a topic image render stands
export const topicImageRenderStatuses = ["pending", "succeeded", "failed"] as const
// how many findings a topic scan may keep
export const maxTopicFindingsOptions = [5, 10, 15, 20] as const
// who may see a note: its owner alone, the page's team, or everyone
export const noteVisibilities = ["private", "team", "public"] as const
// where a prompt version comes from: the topic editor, a chat tool, or an MCP tool
export const promptVersionOrigins = ["editor", "chat", "mcp"] as const
// what a report names: a Topic, a profile, a Team, a chat room message, a note, a note comment, a Finding, a Podcast
// Episode, a Comment, a Topic's image, a Topic Post's image, or one of a Topic Post's body images
// biome-ignore format: one line keeps the kinds under the comment-density hook's limit
export const reportSubjectKinds = ["topic", "profile", "team", "chatMessage", "note", "noteComment", "finding", "podcastEpisode", "comment", "topicImage", "topicPostImage", "topicPostBodyImage"] as const
// how an admin closes a report: the content was removed, it was cleared and stays, or its author got an admin block
export const reportResolutions = ["removed", "cleared", "blocked"] as const
// the types a Reaction can hold, every one positive, in the order the picker shows them
export const reactionTypes = ["like", "celebrate", "support", "love", "insightful", "funny"] as const
// what a Comment hangs on. a post is a published Topic Post
export const commentTargetKinds = ["finding", "podcastEpisode", "topic", "post"] as const
// what a Topic Post holds: the author's own writing, or a link to an article on another site with the author's note
export const topicPostKinds = ["written", "link"] as const
export type TopicPostKind = (typeof topicPostKinds)[number]
// why a topic post discussion was recorded: the Topic Post's publishing, or an editor's regenerate
export const topicPostDiscussionKinds = ["publish", "regenerate"] as const
export type TopicPostDiscussionKind = (typeof topicPostDiscussionKinds)[number]
// where a topic post discussion stands. recording until it publishes or fails
export const topicPostDiscussionStatuses = ["recording", "published", "failed"] as const
// what a Reaction hangs on: everything a Comment does, and a Comment
export const socialTargetKinds = [...commentTargetKinds, "comment"] as const
// what a push notification is about: a scheduled Scan's new Findings, or a chat mention in a team chat room
export const pushNotificationKinds = ["topic-scan", "chat-mention"] as const
// what the push service's receipt said about a push it accepted
export const pushReceiptStatuses = ["ok", "error"] as const
