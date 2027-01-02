// Topic updates list a window's News Events in pages on Home, profiles and Teams.
import { z } from "zod"
import { inspectionKinds, reactionTypes, scheduleChangeKinds, topicKinds } from "./enums"
import { findingSearchTopic, topicFinding } from "./findings"
import { packageSkill } from "./packageSkills"
import { podcastEpisode } from "./podcast"
import { profileQuery } from "./profiles"
import { displayEnum } from "./tolerantReads"
import { topicImageUrls } from "./topicImages"
import type { TopicKindFields } from "./topicKinds"

// The Topic updates windows in picker order.
export const topicUpdatesWindows = ["week", "day", "hour"] as const

export type TopicUpdatesWindow = (typeof topicUpdatesWindows)[number]
export type TopicUpdatesPageQuery = { window: TopicUpdatesWindow; page: number; cursor?: string }

// the window of a read that names none
export const DEFAULT_TOPIC_UPDATES_WINDOW: TopicUpdatesWindow = "week"

// how far back each window reaches, in milliseconds
export const TOPIC_UPDATES_WINDOW_MILLISECONDS: Record<TopicUpdatesWindow, number> = {
	week: 7 * 24 * 60 * 60_000,
	day: 24 * 60 * 60_000,
	hour: 60 * 60_000,
}

// each window as the picker names it
export const TOPIC_UPDATES_WINDOW_LABELS: Record<TopicUpdatesWindow, string> = {
	week: "Week",
	day: "Day",
	hour: "Hour",
}

// The title shown on Home, profiles and Teams.
export const TOPIC_UPDATES_TITLE = "Brews News"

// The number of News Events on each page.
export const TOPIC_UPDATES_PAGE_SIZE = 5

// what a list that failed to load reads as
export const TOPIC_UPDATES_FAILED_TEXT = "Carl couldn't get the news. He'll try again if you ask."

// The surface that opened the Topic updates list.
export type TopicUpdatesPlace = "home" | "profile" | "team"

// the kinds of News Event, in the order that rows of one time read
export const newsEventKinds = [
	"podcastEpisode",
	"topicPost",
	"comment",
	"reaction",
	"finding",
	"scheduleChange",
] as const

export type NewsEventKind = (typeof newsEventKinds)[number]

// a person a row names: who wrote, posted, or reacted, or whose Comment the reactions are on
const newsEventUser = z.object({ userId: z.string(), username: z.string() })

// what a Schedule Change's row changed: a move of one slot to its new start, a skip of one slot by its date in the
// Topic's time zone, or a move of them all with the schedule sentence it set
const newsEventScheduleChange = z.object({
	kind: z.enum(scheduleChangeKinds),
	movedTo: z.string().nullable(),
	scheduledSlotDate: z.string().nullable(),
	scheduleSentence: z.string().nullable(),
})

export type NewsEventScheduleChange = z.infer<typeof newsEventScheduleChange>

// one row of the news. the id is unique in a read, and the path opens the row's page, Finding, Comment, or the
// calendar for a Schedule Change
const newsEvent = z.object({
	id: z.string(),
	kind: z.enum(newsEventKinds),
	occurredAt: z.string(),
	topicId: z.string(),
	topicName: z.string(),
	// the Topic's inspection kind, null for a Topic that is no inspection
	topicInspectionKind: z.enum(inspectionKinds).nullable().optional(),
	topicPackageSkill: packageSkill.nullable().optional(),
	topicKind: displayEnum(topicKinds).optional(),
	// the image of the Podcast Episode or the published Topic Post the row is about, or of its Topic. null for a Topic
	// with no image yet
	image: topicImageUrls.nullable(),
	path: z.string(),
	// the Finding and the Podcast Episode the row is about, if it is about one, which its play button reads
	findingId: z.string().nullable(),
	// A Finding row carries the same popup data and reader permissions as a search result.
	findingDetails: z.object({ finding: topicFinding, topic: findingSearchTopic }).optional(),
	podcastEpisodeId: z.string().nullable(),
	// the Topic Post the row is about, or that its Comment or reaction hangs on, which a Topic Post's row opens the
	// info popup of
	topicPostId: z.string().nullable(),
	// how many people listened to the row's Podcast Episode. null for every other kind of row
	listenerCount: z.number().nullable(),
	// who did it. null for a Podcast Episode, a Finding, a Comment by Carl, and the reactions on one Comment
	actor: newsEventUser.nullable(),
	// the title of the Podcast Episode, Topic Post, or Finding the row is about. null for the Topic itself
	title: z.string().nullable(),
	// a Comment's first line as plain text
	text: z.string().nullable(),
	// a single reaction's type, or the count of the reactions on one Comment with that Comment's author
	reactionType: z.enum(reactionTypes).nullable(),
	reactionCount: z.number().nullable(),
	commentAuthor: newsEventUser.nullable(),
	// a Schedule Change's row's change. absent on every other kind of row
	scheduleChange: newsEventScheduleChange.optional(),
})

export type NewsEvent = z.infer<typeof newsEvent>

/**
 * Returns the fields of a News Event that say its Topic's kind.
 */
export function toNewsEventTopicKindFields(newsEvent: NewsEvent): TopicKindFields {
	return {
		topicKind: newsEvent.topicKind,
		inspectionKind: newsEvent.topicInspectionKind,
		packageSkill: newsEvent.topicPackageSkill,
	}
}

// one numbered page of a window's news: its rows, the Podcast Episodes those rows play, the window's row count, and
// the window's cursor, which a read of another page passes back so every page reads the same rows
export const topicUpdatesResponse = z.object({
	hasRecentUpdatesVideo: z.boolean().optional(),
	recentUpdatesVideoAnchor: z.string().optional(),
	newsEvents: z.array(newsEvent),
	podcastEpisodes: z.array(podcastEpisode),
	total: z.number(),
	cursor: z.string(),
})

export type TopicUpdatesResponse = z.infer<typeof topicUpdatesResponse>

// the most pages a news read opens, far past what a week of one person's Topics holds
const TOPIC_UPDATES_MAX_PAGE = 10_000

// a news read's query: the window, the page, and the cursor an earlier page of the window returned
export const topicUpdatesQuery = z.object({
	window: z.enum(topicUpdatesWindows).default(DEFAULT_TOPIC_UPDATES_WINDOW),
	page: z.coerce.number().int().min(1).max(TOPIC_UPDATES_MAX_PAGE).default(1),
	cursor: z.string().max(512).optional(),
})

// Only a profile or Team page can ask for its selected window’s note.
export const topicUpdatesRecapQuery = profileQuery.extend({
	place: z.enum(["profile", "team"]),
	targetId: z.string().min(1).max(128),
	window: z.enum(topicUpdatesWindows),
})
export type TopicUpdatesRecapQuery = z.infer<typeof topicUpdatesRecapQuery>

// A profile's Topic updates query also names its audience.
export const profileTopicUpdatesQuery = topicUpdatesQuery.extend(profileQuery.shape)

/**
 * Returns what a window with no News Event reads as.
 */
export function toEmptyTopicUpdatesText(window: TopicUpdatesWindow): string {
	return `A quiet ${window}. Carl kept the kettle on.`
}
