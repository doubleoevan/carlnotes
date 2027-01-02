import type { AnalyticsEventProperties, VisitAnalyticsEvent } from "./analyticsEvents"
import { topicKinds, type Visibility } from "./enums"
import type { PodcastEpisodeFormat } from "./podcast"
import { publicHostname } from "./publicHostname"
import { toReportedPath } from "./reportedPath"
import type { SearchRow } from "./search"
import { safeProperties } from "./telemetryPrivacy"
import { toDiscussionTopicPostId } from "./topicPostDiscussions"
import { transferPageReaders } from "./topicTransfers"
import { TOPIC_WIDGET_REF } from "./topicWidgets"

// the refs a page view reports, each naming where the link that opened the page came from
const VISIT_REFS: ReadonlySet<string> = new Set([TOPIC_WIDGET_REF, "inspection-badge"])

/**
 * Returns the ref a page's query names if it is a known one, for its page view to report.
 */
export function toVisitRef(search: string): string | undefined {
	const ref = new URLSearchParams(search).get("ref")
	return ref && VISIT_REFS.has(ref) ? ref : undefined
}

/**
 * Shapes recognized route IDs and slugs and removes query strings and fragments from reported paths and URLs.
 */
export function toReportedEvent<CapturedEvent extends { event?: string; properties?: Record<string, unknown> }>(
	capturedEvent: CapturedEvent | null,
): CapturedEvent | null {
	if (!capturedEvent?.properties) {
		return capturedEvent
	}

	// rebuild from typed product fields plus the minimum needed by the transport
	const capturedProperties = capturedEvent.properties
	const reportedProperties: Record<string, unknown> = visitProperties(capturedEvent.event, capturedProperties)
	for (const [propertyName, propertyValue] of Object.entries(capturedProperties)) {
		// filter fields inside each web vital separately
		if (
			/^\$web_vitals_(LCP|INP|CLS|FCP)_event$/.test(propertyName) &&
			propertyValue &&
			typeof propertyValue === "object"
		) {
			// filter each nested web vital field separately
			const webVitalFields: Record<string, unknown> = {}
			for (const [webVitalField, webVitalValue] of Object.entries(propertyValue)) {
				addVisitField(webVitalFields, webVitalField, webVitalValue)
			}

			// retain the metric under its original name
			reportedProperties[propertyName] = webVitalFields
		} else {
			addVisitField(reportedProperties, propertyName, propertyValue)
		}
	}

	// replace the incoming properties with the sanitized fields
	capturedEvent.properties = reportedProperties
	return capturedEvent
}

function addVisitField(
	reportedProperties: Record<string, unknown>,
	propertyName: string,
	propertyValue: unknown,
): void {
	// disable person profiles on anonymous visits
	if (propertyName === "$process_person_profile") {
		reportedProperties[propertyName] = false
	}

	// retain only finite durations and vital measurements
	if (
		typeof propertyValue === "number" &&
		Number.isFinite(propertyValue) &&
		/^(?:value|delta|\$duration|\$web_vitals_(LCP|INP|CLS|FCP)_value)$/.test(propertyName)
	) {
		reportedProperties[propertyName] = propertyValue
	}

	// check metric names and transport identifiers separately
	if (typeof propertyValue !== "string") {
		return
	}
	if (propertyName === "name" && ["LCP", "INP", "CLS", "FCP"].includes(propertyValue)) {
		reportedProperties[propertyName] = propertyValue
	}

	// preserve the fields required for delivery
	if (propertyName === "token" || propertyName === "distinct_id") {
		reportedProperties[propertyName] = propertyValue
	}

	// replace dynamic path segments in page and screen names
	if (["$pathname", "$prev_pageview_pathname", "$screen_name"].includes(propertyName)) {
		reportedProperties[propertyName] = toReportedPath(propertyValue)
	}

	// reduce external URLs to public hostnames
	if (["$current_url", "$referrer", "$session_entry_url", "navigationURL"].includes(propertyName)) {
		const referrerHostname = publicHostname(propertyValue)
		// retain a route only for the CarlNotes host
		if (referrerHostname) {
			reportedProperties[propertyName] =
				referrerHostname === "carlnotes.com"
					? `https://carlnotes.com${toReportedPath(new URL(propertyValue).pathname)}`
					: referrerHostname
		}
	}
}

// where a press opens the Video dialog. the play button labelled "Play film" on a film card of the home's featured
// films, of its newest films, of a profile's featured films, of a team's films, and of a topic page's films. the
// Video button on a podcast episode's row of the news on the home and on a profile
export type TopicVideoDialogSurface =
	| "home-videos"
	| "newest-videos"
	| "profile-videos"
	| "team-videos"
	| "topic-videos"
	// the Video button on a podcast episode's row of the news
	| "home-news"
	| "profile-news"
	| "team-news"
	// the film button on a podcast episode's chapter pill
	| "chapter"
	// the play button over the film's poster in a topic's info
	| "topic-info"
	// the film button of a Skill in a Finding's popup
	| "finding-info"
	// the Video button on a podcast episode's search result, and the film button on a Topic's search result
	| "search"
	// the Video pill before a podcast episode's pill in a Topic's Brew diary or Inspection log
	| "history"
	// the film button on the Topic row of the Scan Calendar's schedule card
	| "calendar"

// the film visit events, each with only the ids and short codes it holds
export type FilmVisitEvents = {
	visit_episode_format_switched: { podcastEpisodeId: string; format: PodcastEpisodeFormat }
	visit_episode_video_section_toggled: { topicId: string; isOpen: boolean }
	visit_episode_video_dialog_opened: { podcastEpisodeId: string; surface: TopicVideoDialogSurface }
}

/**
 * Includes a Topic ID only when the Topic is public.
 */
export function toPublicTopicProperties(topic: { id: string; visibility: Visibility }): AnalyticsEventProperties {
	return topic.visibility === "public" ? { topicId: topic.id } : {}
}

/**
 * Includes episode and Topic attribution only for public podcast episodes.
 */
export function toPublicPodcastEpisodeProperties(episode: {
	id: string
	topicId: string
	topicVisibility: Visibility
}): AnalyticsEventProperties {
	return episode.topicVisibility === "public" ? { episodeId: episode.id, topicId: episode.topicId } : {}
}

// what a play or a finish in the podcast player reports: the event and its properties
type PlayerVisitEvent = { event: VisitAnalyticsEvent; properties: AnalyticsEventProperties }

/**
 * Returns what a play or a finish in the podcast player reports: a podcast episode's own event, a Topic Post
 * Discussion's play and finish with its post and its Topic if the Topic is public.
 */
export function toPlayerVisitEvent(
	episodeVisitEvent: "visit_episode_played" | "visit_episode_completed",
	episode: { id: string; topicId: string; topicVisibility: Visibility },
): PlayerVisitEvent | null {
	// a podcast episode reports its own event
	const discussionTopicPostId = toDiscussionTopicPostId(episode.id)
	if (!discussionTopicPostId) {
		return { event: episodeVisitEvent, properties: toPublicPodcastEpisodeProperties(episode) }
	}

	// identify discussions by their public IDs
	return {
		event:
			episodeVisitEvent === "visit_episode_played"
				? "social_topic_post_discussion_play"
				: "visit_topic_post_discussion_completed",
		properties:
			episode.topicVisibility === "public" ? { objectId: discussionTopicPostId, topicId: episode.topicId } : {},
	}
}

// use the same actions for platform menus, SDK queueing and final delivery
const shareMenuRows = [
	"x_com",
	"bluesky",
	"linkedin",
	"reddit",
	"text",
	"email",
	"share-sheet",
	"copy-link",
	"invite",
	"rss",
	"topic-widget",
	"topic",
	"topicImage",
] as const
const searchResultKinds = [
	"finding",
	"topic",
	"team",
	"user",
	"topicPost",
	"podcastEpisode",
] as const satisfies readonly SearchRow["kind"][]

// define the permitted fields for search, sharing and exports
type VisitEventFields = {
	visit_search_run: { resultCount: number }
	visit_search_result_opened: { kind: SearchRow["kind"]; rank: number }
	visit_share_row_selected: { row: (typeof shareMenuRows)[number] }
	visit_fix_prompt_exported: { action: "share" | "download" }
	visit_topic_widget_copied: { format: "HTML" | "Embed_URL" | "Prompt" }
	visit_inspection_badge_copied: { format: "HTML" | "Image_URL" | "Prompt" | "Markdown" }
}

// require a validation rule for every declared field
type VisitFieldRules = {
	[VisitEventName in keyof VisitEventFields]: {
		[VisitFieldName in keyof VisitEventFields[VisitEventName]]: VisitEventFields[VisitEventName][VisitFieldName] extends number
			? "count"
			: readonly VisitEventFields[VisitEventName][VisitFieldName][]
	}
}

// constrain each value to the choices offered by its control
const visitFieldRules: VisitFieldRules = {
	visit_search_run: { resultCount: "count" },
	visit_search_result_opened: { kind: searchResultKinds, rank: "count" },
	visit_share_row_selected: { row: shareMenuRows },
	visit_fix_prompt_exported: { action: ["download", "share"] },
	visit_topic_widget_copied: { format: ["HTML", "Embed_URL", "Prompt"] },
	visit_inspection_badge_copied: { format: ["HTML", "Image_URL", "Markdown", "Prompt"] },
}

/** Restrict high-risk actions to the exact fields each control owns. */
export function visitProperties(
	visitEventName: string | undefined,
	capturedProperties: Record<string, unknown>,
): AnalyticsEventProperties {
	// restrict completed discussions to their public identifiers
	if (visitEventName === "visit_topic_post_discussion_completed") {
		return safeProperties({ objectId: capturedProperties.objectId, topicId: capturedProperties.topicId })
	}

	// apply the rules for the selected action
	if (visitEventName && Object.hasOwn(visitActionFields, visitEventName)) {
		return actionProperties(visitActionFields[visitEventName as keyof typeof visitActionFields], capturedProperties)
	}

	// use the shared privacy filter for other events
	if (!visitEventName || !Object.hasOwn(visitFieldRules, visitEventName)) {
		return safeProperties(capturedProperties)
	}
	return actionProperties(visitFieldRules[visitEventName as keyof VisitEventFields], capturedProperties)
}

// accept only control values and exclude arbitrary actions, responses and labels
const badgeInspectionKinds = ["quality", "security", "performance", "upgrades", "unknown"] as const

// restrict landing metadata from both clients to the published Inspection kinds
export function badgeVisitKind(badgeKind: unknown): string {
	return badgeInspectionKinds.find((inspectionKind) => inspectionKind === badgeKind) ?? "unknown"
}

const dashboardWindows = ["day", "week"] as const
const authMethods = ["email", "apple", "google", "github"] as const
type VisitActionFields = Record<string, readonly string[] | "flag" | "count">
const visitActionFields = {
	visit_activity_opened: {},
	visit_admin_section_opened: {},
	visit_chat_opened: {},
	visit_fix_prompt_opened: {},
	visit_inspection_detail_opened: {},
	visit_inspection_estimate_shown: {},
	visit_invite_opened: {},
	visit_topic_transfer_viewed: { reader: transferPageReaders },
	visit_navigation_failed: {},
	visit_profile_section_selected: {},
	visit_push_disabled: {},
	visit_push_enabled: {},
	visit_push_opened: {},
	visit_recent_updates_video_completed: {},
	visit_recent_updates_video_opened: {},
	visit_recent_updates_video_played: {},
	visit_team_section_selected: {},
	visit_topic_section_selected: {},
	visit_topic_widget_link_clicked: {},
	visit_topic_widget_subscribe_clicked: {},
	visit_web_link_opened: {},
	visit_inspection_badge_clicked: { kind: badgeInspectionKinds },
	visit_account_section_opened: { kind: ["profile"] },
	visit_admin_action: { action: ["inspectionWeek"], isOpen: "flag" },
	visit_ai_agent_action: { action: ["update"] },
	visit_auth_action: { action: ["failed"], method: authMethods },
	visit_chat_action: { action: ["clear", "stop"] },
	visit_consent_choice: { isAccepted: "flag" },
	visit_editor_action: { action: ["done"] },
	visit_explainer_opened: { topicKind: topicKinds },
	visit_skill_action: { action: ["make", "create", "assign", "clear", "copy", "source", "folder", "filter", "retire"] },
	visit_email_link_opened: { kind: ["reset-password", "unsubscribe"] },
	visit_episode_control: { action: ["playToggle"] },
	visit_finding_action: { action: ["opened", "consumed", "rating", "bookmark"] },
	visit_fix_prompt_copied: {
		format: ["agentPrompt", "githubIssue"],
		part: ["Rule", "Sweep", "export"],
		fixGroupCount: "count",
	},
	visit_inspection_filter_changed: { kind: ["issueType", "status"] },
	visit_inspection_skill_opened: { kind: badgeInspectionKinds },
	visit_inspection_report_card_viewed: { kind: badgeInspectionKinds },
	visit_journal_opened: { kind: ["binder", "journal"] },
	visit_list_action: { action: ["page"], kind: ["journal"], page: "count" },
	visit_note_action: { action: ["link", "reload"] },
	visit_note_opened: { mode: ["read", "edit"] },
	visit_platform_dashboard_viewed: { window: dashboardWindows },
	visit_platform_dashboard_result_opened: { window: dashboardWindows },
	visit_platform_dashboard_selection_changed: {
		window: dashboardWindows,
		selection: ["topic", "finding", "topicPost", "video", "audio"],
		kind: ["bar", "pie", "wordCloud", "trend", "map"],
	},
	visit_scan_history_opened: { kind: ["inspection"] },
	visit_sign_in_method_selected: { method: authMethods },
	visit_sign_up_method_selected: { method: authMethods },
	visit_social_action: { action: ["reaction"] },
	visit_source_action: { action: ["add", "suggest"] },
	visit_store_action: { action: ["purchase", "restore", "manage"] },
	visit_topic_post_action: { action: ["publish"] },
	visit_topic_post_editor_opened: { kind: ["link", "written"] },
} as const satisfies Partial<Record<VisitAnalyticsEvent, VisitActionFields>>

function actionProperties(
	actionRules: VisitActionFields,
	capturedProperties: Record<string, unknown>,
): AnalyticsEventProperties {
	// read only the fields named by this action
	const allowedActionProperties: AnalyticsEventProperties = {}
	for (const [propertyName, fieldRule] of Object.entries(actionRules)) {
		const propertyValue = capturedProperties[propertyName]
		if (fieldRule === "flag" && typeof propertyValue === "boolean") {
			allowedActionProperties[propertyName] = propertyValue
		}

		// require whole nonnegative counts
		if (
			fieldRule === "count" &&
			typeof propertyValue === "number" &&
			Number.isSafeInteger(propertyValue) &&
			propertyValue >= 0
		) {
			allowedActionProperties[propertyName] = propertyValue
		}

		// accept only the choices declared for this control
		if (typeof fieldRule !== "string" && typeof propertyValue === "string" && fieldRule.includes(propertyValue)) {
			allowedActionProperties[propertyName] = propertyValue
		}
	}
	return allowedActionProperties
}
