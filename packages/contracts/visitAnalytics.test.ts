import { expect, test } from "bun:test"
import { toPlayerVisitEvent, toPublicPodcastEpisodeProperties, toReportedEvent, toVisitRef } from "./visitAnalytics"

// keep protected identifiers out of playback and feed analytics on both platforms
test("podcast analytics attribute only public episodes", () => {
	const episode = { id: "episode", topicId: "topic" }
	expect(toPublicPodcastEpisodeProperties({ ...episode, topicVisibility: "public" })).toEqual({
		episodeId: "episode",
		topicId: "topic",
	})
	for (const topicVisibility of ["private", "invite"] as const) {
		expect(toPublicPodcastEpisodeProperties({ ...episode, topicVisibility })).toEqual({})
	}
})

// a discussion in the player reports its own play, and nothing as a podcast episode
test("a Topic Post Discussion's play is its own event by ids, and its finish uses a separate event", () => {
	const discussion = { id: "topic-post-discussion:post-1:discussion-1", topicId: "topic-1" }
	expect(toPlayerVisitEvent("visit_episode_played", { ...discussion, topicVisibility: "public" })).toEqual({
		event: "social_topic_post_discussion_play",
		properties: { objectId: "post-1", topicId: "topic-1" },
	})
	expect(toPlayerVisitEvent("visit_episode_completed", { ...discussion, topicVisibility: "public" })).toEqual({
		event: "visit_topic_post_discussion_completed",
		properties: { objectId: "post-1", topicId: "topic-1" },
	})

	// a private Topic's discussion reports its play with no ids
	expect(toPlayerVisitEvent("visit_episode_played", { ...discussion, topicVisibility: "private" })).toEqual({
		event: "social_topic_post_discussion_play",
		properties: {},
	})

	// a podcast episode keeps its own events
	const episode = { id: "episode-1", topicId: "topic-1", topicVisibility: "public" as const }
	expect(toPlayerVisitEvent("visit_episode_completed", episode)).toEqual({
		event: "visit_episode_completed",
		properties: { episodeId: "episode-1", topicId: "topic-1" },
	})
})

test("a page view reports a known ref alone", () => {
	expect(toVisitRef("?ref=topic-widget")).toBe("topic-widget")
	expect(toVisitRef("?theme=dark&ref=topic-widget")).toBe("topic-widget")
	expect(toVisitRef("?ref=somewhere-else")).toBeUndefined()
	expect(toVisitRef("")).toBeUndefined()
})

test("a widget ref's landing url reports no query string", () => {
	const reportedEvent = toReportedEvent({
		properties: { $current_url: "https://carlnotes.com/topics/topic-1/coffee?ref=topic-widget", ref: "topic-widget" },
	})
	expect(reportedEvent?.properties).toEqual({
		$current_url: "https://carlnotes.com/topics/:id/:slug",
		ref: "topic-widget",
	})
})

test("nested visit fields, credentials and search terms cannot escape", () => {
	const visitPropertiesInput: Record<string, unknown> = {
		$current_url: "https://secret@example.com/code",
		$referrer: "https://external.org/secret",
		$pathname: "/topics/secret/secret/posts/secret/secret",
		query: "secret",
		utm_source: "secret",
		$set: { email: "secret" },
		$web_vitals_INP_event: { name: "INP", value: 12, attribution: "secret" },
	}
	expect(toReportedEvent({ properties: visitPropertiesInput })?.properties).toEqual({
		$referrer: "external.org",
		$pathname: "/topics/:id/:slug/posts/:postId/:postSlug",
		$web_vitals_INP_event: { name: "INP", value: 12 },
	})
})

test("query words, menu labels and arbitrary short kinds cannot enter a settled action", () => {
	// allow zero and recognized controls while dropping extra action fields
	const visitPropertiesInput: Record<string, unknown> = {
		resultCount: 0,
		kind: "private",
		row: "private",
		query: "private",
		source: "private",
		count: 42,
	}
	expect(toReportedEvent({ event: "visit_search_run", properties: visitPropertiesInput })?.properties).toEqual({
		resultCount: 0,
	})
	expect(toReportedEvent({ event: "visit_share_row_selected", properties: visitPropertiesInput })?.properties).toEqual(
		{},
	)
	expect(
		toReportedEvent({ event: "visit_search_result_opened", properties: visitPropertiesInput })?.properties,
	).toEqual({})
	expect(
		toReportedEvent({ event: "visit_search_result_opened", properties: { kind: "finding", rank: 1 } })?.properties,
	).toEqual({ kind: "finding", rank: 1 })
	for (const shareMenuRow of [
		"x_com",
		"bluesky",
		"linkedin",
		"reddit",
		"text",
		"email",
		"invite",
		"copy-link",
		"share-sheet",
		"rss",
		"topic-widget",
		"topic",
		"topicImage",
	]) {
		expect(
			toReportedEvent({ event: "visit_share_row_selected", properties: { row: shareMenuRow } })?.properties,
		).toEqual({ row: shareMenuRow })
	}
})
