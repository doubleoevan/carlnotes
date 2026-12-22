import { connectionPool } from "@carlnotes/db"
import {
	makeTeamPrivate,
	revokeTeamTopicShare,
	seedRecentUpdatesVideo,
	seedRecentUpdatesVideoBoundaries,
	seedTeamUpdates,
	toMinutesAgo,
	topicIds,
	toRunId,
	userIds,
} from "./newsSmokeFixtures"
import { readTopicUpdates } from "./readTopicUpdates"

type SmokeCheck = (label: string, passed: boolean, detail?: unknown) => void

// A Team reads every event kind from its held Topics. A film is selected by publication time.
export async function checkTeamRecentUpdatesVideo(check: SmokeCheck): Promise<void> {
	const target = { teamId: toRunId("team-shown"), userId: userIds.person }
	const before = await readTopicUpdates({ ...target, window: "week", page: 1 })
	check("team without a ready film has no recent updates video", before?.hasRecentUpdatesVideo === false)
	// seed playable clips for the team
	await seedRecentUpdatesVideo()
	const { loadRecentUpdatesVideoChapters } = await import("@carlnotes/db/recentUpdatesVideoChapters")
	// check each supported window
	for (const window of ["week", "day", "hour"] as const) {
		const first = await readTopicUpdates({ ...target, window, page: 1 })
		check("team has a playable " + window, !!first?.hasRecentUpdatesVideo && !!first.recentUpdatesVideoAnchor)
		check(
			"only held Topics appear",
			!!first?.newsEvents.every((event) => [topicIds.team, topicIds.ownPublic].includes(event.topicId)),
		)
		const second = await readTopicUpdates({ ...target, window, page: 2, cursor: first?.cursor })
		check(
			"next page retains the original window",
			!!first?.recentUpdatesVideoAnchor && second?.recentUpdatesVideoAnchor === first.recentUpdatesVideoAnchor,
		)
	}
	const rows = await loadRecentUpdatesVideoChapters({
		userId: userIds.person,
		topicIds: [topicIds.ownPublic],
		since: toMinutesAgo(60),
		until: new Date(),
	})
	check(
		"legacy trim uses the final chapter after its Finding disappeared",
		rows.length === 1 && rows[0]?.startSeconds === 60 && rows[0]?.endSeconds === 130,
		rows.map((row) => [row.startSeconds, row.endSeconds]),
	)
}

export async function checkTeamVisibility(check: SmokeCheck): Promise<void> {
	const target = { teamId: toRunId("team-shown"), window: "week" as const, page: 1, pageSize: 150 }
	await seedTeamUpdates()
	const member = await readTopicUpdates({ ...target, userId: userIds.person })
	const visitor = await readTopicUpdates({ ...target, userId: null })
	const kinds = new Set(member?.newsEvents.map((event) => event.kind))
	check("Team lists all five kinds", kinds.size === 5)
	check(
		"member-authored Topic Post appears once",
		member?.newsEvents.filter((event) => event.topicPostId === toRunId("team-post") && event.kind === "topicPost")
			.length === 1,
	)
	const reaction = member?.newsEvents.find(
		(event) => event.kind === "reaction" && event.path.includes(toRunId("held-topic-comment")),
	)
	const visitorReaction = visitor?.newsEvents.find(
		(event) => event.kind === "reaction" && event.path.includes(toRunId("held-topic-comment")),
	)
	check(
		"blocked reactions are excluded from the grouped Comment count and time",
		reaction?.reactionCount === 2 &&
			visitorReaction?.reactionCount === 3 &&
			String(reaction.occurredAt) < String(visitorReaction.occurredAt),
	)
	const findingReactions = member?.newsEvents.filter(
		(event) => event.kind === "reaction" && event.findingId === toRunId("tied-finding"),
	)
	check("both reactions directly on the Finding survive", findingReactions?.length === 2)
	await revokeTeamTopicShare()
	const lost = await readTopicUpdates({ ...target, userId: userIds.person })
	const oldWindow = await readTopicUpdates({ ...target, userId: userIds.person, page: 2, cursor: member?.cursor })
	check(
		"an old Team cursor loses Play after the share ends",
		oldWindow?.hasRecentUpdatesVideo === false && oldWindow.recentUpdatesVideoAnchor === undefined,
	)
	check(
		"revoking a Team share removes its film and events",
		lost?.hasRecentUpdatesVideo === false && !lost?.newsEvents.some((event) => event.topicId === topicIds.ownPublic),
	)
	await makeTeamPrivate()
	check(
		"a pending or unrelated reader cannot open private Team updates",
		(await readTopicUpdates({ ...target, userId: userIds.firstReactor })) === null,
	)
	check("a visitor cannot open private Team updates", (await readTopicUpdates({ ...target, userId: null })) === null)
	check(
		"an active member still opens the private Team",
		(await readTopicUpdates({ ...target, userId: userIds.person })) !== null,
	)
}

// Publication determines eligibility even when an older Finding is narrated again.
export async function checkRecentUpdatesVideoBoundaries(check: SmokeCheck): Promise<void> {
	const { loadRecentUpdatesVideoChapters, hasRecentUpdatesVideo } = await import(
		"@carlnotes/db/recentUpdatesVideoChapters"
	)
	// seed clips around a fixed hour
	const until = toMinutesAgo(1)
	const since = toMinutesAgo(61)
	await seedRecentUpdatesVideoBoundaries(until, since)
	const window = { since, until, topicIds: [topicIds.team], userId: userIds.person }
	// compare in-window and out-of-window reads
	const chapters = await loadRecentUpdatesVideoChapters(window)
	const requested = await loadRecentUpdatesVideoChapters(window, toRunId("bounds-upper"))
	const outside = await loadRecentUpdatesVideoChapters(window, toRunId("bounds-lower"))
	check(
		"a media request reads only its Finding's eligible narrations",
		requested.length === 1 && requested[0]?.chapterId === toRunId("bounds-upper") && outside.length === 0,
	)
	check(
		"upper edge includes the older Finding; lower edge, removed episode and filtered Finding are excluded",
		chapters.length === 1 &&
			chapters[0]?.chapterId === toRunId("bounds-upper") &&
			chapters[0]?.startSeconds === 4 &&
			chapters[0]?.endSeconds === 7,
	)
	const invite = { ...window, topicIds: [topicIds.invite], since: toMinutesAgo(150) }
	const invited = await loadRecentUpdatesVideoChapters(invite)
	check(
		"invite access starts at subscription activation",
		invited.length === 1 && invited[0]?.chapterId === toRunId("bounds-invite-after-joining"),
	)
	check("the same invite film is unavailable to a visitor", !(await hasRecentUpdatesVideo({ ...invite, userId: null })))
}

// Record actual plans and counts for the same existence query that runs on an uncached first page.
export async function checkRecentUpdatesVideoPlans(check: SmokeCheck): Promise<void> {
	const { recentUpdatesVideoExistenceQuery } = await import("@carlnotes/db/recentUpdatesVideoChapters")
	const { runWithQueryCount, readRequestCounts } = await import("@carlnotes/db/queryTracing")
	for (const [label, ids] of [
		["no match", [topicIds.subscribed]],
		["late match", [topicIds.subscribed, topicIds.ownPublic]],
		["busy week", Object.values(topicIds)],
	] as const) {
		const statement = recentUpdatesVideoExistenceQuery({
			topicIds: [...ids],
			userId: userIds.person,
			since: toMinutesAgo(7 * 24 * 60),
			until: new Date(),
		}).toSQL()
		const result = await connectionPool.query(
			"explain (analyze, buffers, format json) " + statement.sql,
			statement.params,
		)
		const plan = result.rows[0]["QUERY PLAN"][0]
		console.log(
			"Recent updates video plan",
			label,
			JSON.stringify({
				node: plan.Plan["Node Type"],
				rows: plan.Plan["Actual Rows"],
				hits: plan.Plan["Shared Hit Blocks"],
				executionMs: plan["Execution Time"],
			}),
		)
		check("existence stops at one for " + label, plan.Plan["Node Type"] === "Limit" && plan.Plan["Actual Rows"] <= 1)
	}
	await runWithQueryCount(undefined, async () => {
		const result = await readTopicUpdates({
			teamId: toRunId("team-shown"),
			userId: userIds.person,
			window: "week",
			page: 1,
		})
		const first = readRequestCounts().queryCount
		await readTopicUpdates({
			teamId: toRunId("team-shown"),
			userId: userIds.person,
			window: "week",
			page: 2,
			cursor: result?.cursor,
		})
		console.log("Team updates statements", JSON.stringify({ first, second: readRequestCounts().queryCount - first }))
	})
}
