// the week both component browsers show the Scan Calendar in: Wednesday, December 9 2026 at 9:00 AM Pacific, with an
// owned daily Topic, a Team's weekdays Topic a teammate moved, a followed weekly Topic, and a monthly inspection Topic
// whose Inspection failed and waits for its retry

import type { ScanCalendarEntry, ScanCalendarResponse, ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { toTestScanCalendarTopic } from "@carlnotes/contracts/scanCalendarTestFixtures"
import type { ScanCalendarFeed } from "../hooks/useScanCalendarFeed"
import { PODCAST_STORY_FILM_EPISODE } from "./podcastEpisodeStories"
import { STORY_TOPIC_IMAGE } from "./storyFixtures"

// the teammate who moved and skipped the story slots
const STORY_AUTHOR = { userId: "user-maria", username: "maria", avatarSource: null, avatarVersion: null }

/** The clock every calendar story reads. */
export const SCAN_CALENDAR_STORY_NOW = new Date("2026-12-09T17:00:00.000Z")

// the fields every story Topic shares, then each Topic
const STORY_TOPIC = toTestScanCalendarTopic({
	id: "topic-coffee",
	name: "Coffee science",
	image: STORY_TOPIC_IMAGE,
	viewerCount: 4,
	subscriberCount: 2,
	latestPodcastEpisode: PODCAST_STORY_FILM_EPISODE,
	scheduledDayOfWeek: "wednesday",
	nextStartsAt: "2026-12-10T17:00:00.000Z",
})
const STORY_TOPICS: ScanCalendarTopic[] = [
	STORY_TOPIC,
	{
		...STORY_TOPIC,
		id: "topic-ai",
		name: "AI news",
		frequency: "weekdays",
		scheduledTime: "07:30",
		scheduledTimeZone: "America/New_York",
		slotFrequency: "weekdays",
		nextStartsAt: "2026-12-10T15:00:00.000Z",
	},
	{
		...STORY_TOPIC,
		id: "topic-espresso",
		name: "Espresso gear",
		image: null,
		frequency: "weekly",
		scheduledTime: "12:00",
		scheduledDayOfWeek: "friday",
		slotFrequency: "weekly",
		canEdit: false,
		nextStartsAt: "2026-12-11T20:00:00.000Z",
	},
	{
		...STORY_TOPIC,
		id: "topic-inspection",
		name: "carlnotes/carlnotes",
		inspectionKind: "quality",
		image: null,
		frequency: "weekly",
		scheduledTime: "10:00",
		scheduledDayOfWeek: "monday",
		scheduledFrequency: "monthly",
		slotFrequency: "monthly",
		canScheduleWeekly: true,
		canStartOnPush: true,
		nextStartsAt: "2026-12-10T18:00:00.000Z",
	},
	{
		...STORY_TOPIC,
		id: "topic-latte",
		name: "Latte art",
		image: STORY_TOPIC_IMAGE,
		frequency: "weekly",
		scheduledTime: "08:00",
		scheduledDayOfWeek: "thursday",
		slotFrequency: "weekly",
		isSchedulePaused: true,
		nextStartsAt: null,
	},
]

// an entry of a Topic at an instant, with no Scan and no change unless given
function toStoryEntry(
	entry: Partial<ScanCalendarEntry> & Pick<ScanCalendarEntry, "id" | "topicId" | "state" | "startsAt">,
): ScanCalendarEntry {
	return { kind: "scan" as const, scanId: null, scheduledSlotDate: null, scheduleChange: null, ...entry }
}

// the week's entries: past Scans and Inspections, the running Scan, the upcoming slots, a skip, a move, an
// Inspection's retry, and a paused schedule's slot
const STORY_ENTRIES: ScanCalendarEntry[] = [
	// the owned daily Topic
	toStoryEntry({
		id: "scan-1",
		topicId: "topic-coffee",
		state: "succeeded",
		startsAt: "2026-12-07T17:00:00.000Z",
		scanId: "scan-1",
	}),
	toStoryEntry({
		id: "scan-2",
		topicId: "topic-coffee",
		state: "failed",
		startsAt: "2026-12-08T17:00:00.000Z",
		scanId: "scan-2",
	}),
	toStoryEntry({
		id: "scan-3",
		topicId: "topic-coffee",
		state: "running",
		startsAt: "2026-12-09T17:00:00.000Z",
		scanId: "scan-3",
	}),
	toStoryEntry({
		id: "topic-coffee:2026-12-10",
		topicId: "topic-coffee",
		state: "scheduled",
		startsAt: "2026-12-10T17:00:00.000Z",
		scheduledSlotDate: "2026-12-10",
	}),
	toStoryEntry({
		id: "topic-coffee:2026-12-11",
		topicId: "topic-coffee",
		state: "skipped",
		startsAt: "2026-12-11T17:00:00.000Z",
		scheduledSlotDate: "2026-12-11",
		scheduleChange: { id: "change-skip", kind: "skip", username: STORY_AUTHOR.username, author: STORY_AUTHOR },
	}),
	toStoryEntry({
		id: "topic-coffee:2026-12-12",
		topicId: "topic-coffee",
		state: "scheduled",
		startsAt: "2026-12-12T17:00:00.000Z",
		scheduledSlotDate: "2026-12-12",
	}),

	// the Team's weekdays Topic, whose Thursday maria moved to 10:00 AM Eastern
	toStoryEntry({
		id: "scan-4",
		topicId: "topic-ai",
		state: "succeeded",
		startsAt: "2026-12-08T12:30:00.000Z",
		scanId: "scan-4",
	}),
	toStoryEntry({
		id: "scan-5",
		topicId: "topic-ai",
		state: "succeeded",
		startsAt: "2026-12-09T12:30:00.000Z",
		scanId: "scan-5",
	}),
	toStoryEntry({
		id: "topic-ai:2026-12-10",
		topicId: "topic-ai",
		state: "scheduled",
		startsAt: "2026-12-10T15:00:00.000Z",
		scheduledSlotDate: "2026-12-10",
		scheduleChange: { id: "change-move", kind: "move", username: STORY_AUTHOR.username, author: STORY_AUTHOR },
	}),
	toStoryEntry({
		id: "topic-ai:2026-12-11",
		topicId: "topic-ai",
		state: "scheduled",
		startsAt: "2026-12-11T12:30:00.000Z",
		scheduledSlotDate: "2026-12-11",
	}),

	// the followed weekly Topic
	toStoryEntry({
		id: "topic-espresso:2026-12-11",
		topicId: "topic-espresso",
		state: "scheduled",
		startsAt: "2026-12-11T20:00:00.000Z",
		scheduledSlotDate: "2026-12-11",
	}),

	// the inspection Topic's failed Inspection and its retry
	toStoryEntry({
		id: "inspection-1",
		topicId: "topic-inspection",
		kind: "inspection",
		state: "failed",
		startsAt: "2026-12-07T18:00:00.000Z",
	}),
	toStoryEntry({
		id: "topic-inspection:retry",
		topicId: "topic-inspection",
		kind: "inspection",
		state: "retry",
		startsAt: "2026-12-10T18:00:00.000Z",
	}),

	// the paused weekly Topic's slot
	toStoryEntry({
		id: "topic-latte:2026-12-10",
		topicId: "topic-latte",
		state: "paused",
		startsAt: "2026-12-10T16:00:00.000Z",
		scheduledSlotDate: "2026-12-10",
	}),
]

/**
 * The calendar read every loaded story shows: each Topic with its first upcoming slot, and the estimate of the two
 * Topics the user pays for.
 */
export const SCAN_CALENDAR_STORY_RESPONSE: ScanCalendarResponse = {
	entries: STORY_ENTRIES,
	topics: STORY_TOPICS.map((topic) => ({
		...topic,
		nextEntry:
			STORY_ENTRIES.find(
				(entry) =>
					entry.topicId === topic.id &&
					entry.scheduledSlotDate !== null &&
					(entry.state === "scheduled" || entry.state === "skipped") &&
					new Date(entry.startsAt) > SCAN_CALENDAR_STORY_NOW,
			) ?? null,
	})),
	scansLeftCount: 38,
	inspectionsLeftCount: 1,
	estimate: {
		monthCostCents: 1262,
		forecastCents: 3174,
		monthEstimateCents: 4436,
		topics: [
			{
				topicId: "topic-coffee",
				monthCostCents: 812,
				scheduledLeftCount: 22,
				monthEstimateCents: 3848,
			},
			{
				topicId: "topic-inspection",
				monthCostCents: 450,
				scheduledLeftCount: 1,
				monthEstimateCents: 588,
			},
		],
	},
}

// the same week with a Releases Topic in place of the first Topic, whose update is running
const SCAN_CALENDAR_STORY_RELEASES_TOPIC: ScanCalendarTopic = {
	...(SCAN_CALENDAR_STORY_RESPONSE.topics[0] as ScanCalendarTopic),
	name: "Open Source Releases",
	topicKind: "releases",
	frequency: "weekly",
	slotFrequency: "weekly",
}
const SCAN_CALENDAR_STORY_RELEASES_RESPONSE: ScanCalendarResponse = {
	...SCAN_CALENDAR_STORY_RESPONSE,
	topics: [SCAN_CALENDAR_STORY_RELEASES_TOPIC, ...SCAN_CALENDAR_STORY_RESPONSE.topics.slice(1)],
	remainingCountsByTopicKind: { topic: 34, inspection: 1, releases: 4 },
}

/**
 * Each page state that a story shows in place of the poll: loaded, loaded with a Releases Topic, loaded for a teammate
 * who pays for no Topic, loading, failed, and no Topics.
 */
export const SCAN_CALENDAR_STORY_STATES = {
	loaded: { scanCalendar: SCAN_CALENDAR_STORY_RESPONSE, isLoading: false, isFailed: false },
	withReleasesTopic: { scanCalendar: SCAN_CALENDAR_STORY_RELEASES_RESPONSE, isLoading: false, isFailed: false },
	noEstimate: { scanCalendar: { ...SCAN_CALENDAR_STORY_RESPONSE, estimate: null }, isLoading: false, isFailed: false },
	loading: { scanCalendar: null, isLoading: true, isFailed: false },
	failed: { scanCalendar: null, isLoading: false, isFailed: true },
	empty: {
		scanCalendar: {
			entries: [],
			topics: [],
			scansLeftCount: 0,
			inspectionsLeftCount: 0,
			estimate: null,
		},
		isLoading: false,
		isFailed: false,
	},
}

/** The feed dialog's state with its url read, for the feed's stories. */
export const SCAN_CALENDAR_STORY_FEED: ScanCalendarFeed = {
	userId: "user-1",
	feedUrl: "https://example.test/api/calendar-feeds/fictional-calendar-token.ics",
	isLoading: false,
	isResetting: false,
	isConfirmingReset: false,
	message: null,
	showMessage: () => {},
	confirmReset: () => {},
	cancelReset: () => {},
	reset: async () => {},
}

/** The story Topics by name, for the schedule card's stories. */
export const SCAN_CALENDAR_STORY_TOPICS = {
	owned: SCAN_CALENDAR_STORY_RESPONSE.topics[0] as ScanCalendarTopic,
	team: SCAN_CALENDAR_STORY_RESPONSE.topics[1] as ScanCalendarTopic,
	followed: SCAN_CALENDAR_STORY_RESPONSE.topics[2] as ScanCalendarTopic,
	inspection: SCAN_CALENDAR_STORY_RESPONSE.topics[3] as ScanCalendarTopic,
	paused: SCAN_CALENDAR_STORY_RESPONSE.topics[4] as ScanCalendarTopic,
	releases: SCAN_CALENDAR_STORY_RELEASES_TOPIC,
}

/**
 * The story entries the schedule card's stories load: a past Scan, an upcoming slot, a teammate's skip, a followed
 * slot, a retry, and a paused schedule's slot.
 */
export const SCAN_CALENDAR_STORY_ENTRIES = {
	pastScan: STORY_ENTRIES[0] as ScanCalendarEntry,
	scheduled: STORY_ENTRIES[3] as ScanCalendarEntry,
	skipped: STORY_ENTRIES[4] as ScanCalendarEntry,
	followed: STORY_ENTRIES[10] as ScanCalendarEntry,
	inspection: STORY_ENTRIES[12] as ScanCalendarEntry,
	paused: STORY_ENTRIES[13] as ScanCalendarEntry,
}
