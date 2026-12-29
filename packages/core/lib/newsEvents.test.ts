// what a row of the news says, what its play button plays, and which row has the Video button
import { expect, test } from "bun:test"
import { toCommentFirstLine } from "@carlnotes/contracts/socialText"
import { type NewsEvent, toEmptyTopicUpdatesText } from "@carlnotes/contracts/topicUpdates"
import {
	toNewsEventDetailsTexts,
	toNewsEventPodcastEpisode,
	toNewsEventText,
	toPublishedTopicUpdate,
} from "./newsEvents"
import { PODCAST_STORY_EPISODE, PODCAST_STORY_FILM_EPISODE } from "./podcastEpisodeStories"
import { toTopicUpdatesStoryPage } from "./topicUpdatesStories"

// the story's week of seven pages. the first page holds one row of each kind, and the week's last row is a Schedule
// Change
const STORY_ROWS = Array.from({ length: 7 }, (_, i) => toTopicUpdatesStoryPage(i + 1).newsEvents).flat()

// the story's row of a kind
const toStoryRow = (kind: NewsEvent["kind"]): NewsEvent => {
	const storyRow = STORY_ROWS.find((newsEvent) => newsEvent.kind === kind)
	if (!storyRow) {
		throw new Error(`the story holds no ${kind} row`)
	}
	return storyRow
}

test("each kind of row reads as its own line", () => {
	expect(toNewsEventText(toStoryRow("podcastEpisode"), null)).toBe("Grinders, scales, and the pour")
	expect(toNewsEventText(toStoryRow("topicPost"), null)).toBe("Evan posted Why I weigh every shot")
	expect(toNewsEventText(toStoryRow("finding"), null)).toBe("Why pressure profiling changes espresso")
	expect(toNewsEventText(toStoryRow("comment"), null)).toStartWith("RoastFan: https://example.com/burrs says")
})

test("a Schedule Change names who made it, its Topic, and what changed", () => {
	// a move on the device's clock, built from local parts so any time zone reads Friday at 2:00 PM
	const scheduleChangeRow = { ...toStoryRow("scheduleChange"), topicName: "AI News" }
	const movedTo = new Date(2026, 11, 11, 14, 0).toISOString()
	const move = { kind: "move" as const, movedTo, scheduledSlotDate: "2026-12-10", scheduleSentence: null }
	expect(toNewsEventText({ ...scheduleChangeRow, scheduleChange: move }, null)).toBe(
		"maria moved AI News's brew to Friday at 2:00 PM",
	)

	// a skip names its slot's weekday, and an inspection Topic says inspection
	const skip = { kind: "skip" as const, movedTo: null, scheduledSlotDate: "2026-12-11", scheduleSentence: null }
	expect(toNewsEventText({ ...scheduleChangeRow, scheduleChange: skip }, null)).toBe(
		"maria skipped AI News's Friday brew",
	)
	const inspectionRow = { ...scheduleChangeRow, topicInspectionKind: "quality" as const, scheduleChange: skip }
	expect(toNewsEventText(inspectionRow, null)).toBe("maria skipped AI News's Friday inspection")

	// a move of them all names its schedule, and a deleted account reads as Someone
	expect(toNewsEventText(scheduleChangeRow, null)).toBe("maria rescheduled AI News: Daily at 2:00 PM PT")
	expect(toNewsEventText({ ...scheduleChangeRow, actor: null }, null)).toBe(
		"Someone rescheduled AI News: Daily at 2:00 PM PT",
	)
})

test("a Podcast Episode's line is its search result's, and every other row names its Topic", () => {
	const podcastEpisodeRow = toStoryRow("podcastEpisode")
	expect(toNewsEventDetailsTexts(podcastEpisodeRow, "2 hours ago")).toEqual(["Podcast", "2 hours ago", "14 listeners"])
	expect(toNewsEventDetailsTexts({ ...podcastEpisodeRow, listenerCount: 1 }, "just now")).toEqual([
		"Podcast",
		"just now",
		"1 listener",
	])
	expect(toNewsEventDetailsTexts(toStoryRow("finding"), "2 hours ago")).toEqual(["Home espresso", "2 hours ago"])
})

test("an inspection Topic's podcast episode reads Inspection in place of Podcast", () => {
	const inspectionRow = { ...toStoryRow("podcastEpisode"), topicInspectionKind: "performance" as const }
	expect(toNewsEventDetailsTexts(inspectionRow, "2 hours ago")[0]).toBe("Inspection")

	// the published row carries the inspection kind that its details line reads
	expect(toPublishedTopicUpdate(inspectionRow, null, "home")?.topic.inspectionKind).toBe("performance")
})

test("a Comment with no user is Carl's", () => {
	expect(toNewsEventText({ ...toStoryRow("comment"), actor: null, text: "Noted." }, null)).toBe("Carl: Noted.")
})

test("the reactions on the reader's own Comment read as theirs, and on another's by name", () => {
	const commentReactionsRow = toStoryRow("reaction")
	expect(toNewsEventText(commentReactionsRow, "user-evan")).toBe("12 reactions on your hot take")
	expect(toNewsEventText(commentReactionsRow, "user-roastfan")).toBe("12 reactions on Evan's hot take")
	expect(toNewsEventText({ ...commentReactionsRow, reactionCount: 1 }, null)).toBe("1 reaction on Evan's hot take")
})

test("one reaction names who reacted and what to", () => {
	const reactionRow = {
		...toStoryRow("reaction"),
		reactionCount: null,
		reactionType: "like" as const,
		actor: { userId: "user-roastfan", username: "RoastFan" },
	}
	expect(toNewsEventText(reactionRow, null)).toBe("RoastFan reacted to Home espresso")
	expect(toNewsEventText({ ...reactionRow, title: "Dialing in" }, null)).toBe("RoastFan reacted to Dialing in")
})

test("a Podcast Episode's row plays its own episode, and a Finding's row the episode that narrates it", () => {
	const podcastEpisodes = [PODCAST_STORY_EPISODE]
	expect(toNewsEventPodcastEpisode(toStoryRow("podcastEpisode"), podcastEpisodes)).toBe(PODCAST_STORY_EPISODE)
	expect(toNewsEventPodcastEpisode(toStoryRow("finding"), podcastEpisodes)).toBe(PODCAST_STORY_EPISODE)

	// a Finding no chapter narrates, and a row of any other kind, play nothing
	const unnarratedFindingRow = { ...toStoryRow("finding"), findingId: "finding-with-no-chapter" }
	expect(toNewsEventPodcastEpisode(unnarratedFindingRow, podcastEpisodes)).toBeNull()
	expect(toNewsEventPodcastEpisode(toStoryRow("comment"), podcastEpisodes)).toBeNull()
})

test("published episodes retain their film and report the list that opened it", () => {
	const event = toStoryRow("podcastEpisode")
	expect(toPublishedTopicUpdate(event, PODCAST_STORY_FILM_EPISODE, "home")).toMatchObject({
		kind: "podcastEpisode",
		podcastEpisode: PODCAST_STORY_FILM_EPISODE,
		videoSurface: "home-news",
	})
	expect(toPublishedTopicUpdate(event, PODCAST_STORY_EPISODE, "profile")?.videoSurface).toBe("profile-news")
	expect(toPublishedTopicUpdate(toStoryRow("finding"), PODCAST_STORY_FILM_EPISODE, "team")).toBeNull()
})

test("the news's words: an empty window and a Comment's first line", () => {
	expect(toEmptyTopicUpdatesText("hour")).toBe("A quiet hour. Carl kept the kettle on.")
	expect(toCommentFirstLine("first line\nsecond line")).toBe("first line")
	expect(toCommentFirstLine("a".repeat(200))).toHaveLength(140)
})

test("published Skill updates carry the package to the episode thumbnail", () => {
	// Check both the news line and the shared search row.
	const topicPackageSkill = { registry: "go" as const, name: "example.com/demo" }
	const row = { ...toStoryRow("podcastEpisode"), topicPackageSkill }
	expect(toPublishedTopicUpdate(row, null, "home")?.topic.packageSkill).toEqual(topicPackageSkill)
	expect(toNewsEventDetailsTexts(row, "2 hours ago")[0]).toContain("Skill")
})
