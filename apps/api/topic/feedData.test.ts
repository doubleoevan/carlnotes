// the feed card's read of each topic's last succeeded scan: the schedule's columns from the latest one, and the recap
// from the newest one that wrote a recap, and the byline's owning team, which a private team shows only to its members
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { loadLastSucceededScanRows, loadTopicFeedData } from "./feedData"

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

// a scan that reviewed nothing writes no recap, and the card keeps the note of the scan before it
test("the feed card reads the newest recap that was written beside the latest succeeded scan", async () => {
	// one topic whose latest succeeded scan started and finished a minute apart
	const startedAt = new Date("2026-11-19T09:00:00Z")
	const finishedAt = new Date("2026-11-19T09:01:00Z")
	const sentQueries = stubConnectionPool(() => [
		["topic-1", startedAt, finishedAt, "Two new grinders this week.", "0.11"],
	])
	expect(await loadLastSucceededScanRows(["topic-1"])).toEqual([
		{ topicId: "topic-1", startedAt, finishedAt, scanSummary: "Two new grinders this week.", cost: "0.11" },
	])

	// the recap is its own read of the topic's succeeded scans, newest first, past every empty one, and runs once on
	// each topic instead of on every succeeded scan
	const [{ text } = { text: "" }] = sentQueries
	expect(text).toContain(
		`(select "recap_scans"."scan_summary" from "scans" "recap_scans" where "recap_scans"."topic_id" = "topics"."id" and "recap_scans"."status" = 'succeeded' and "recap_scans"."scan_summary" <> '' order by "recap_scans"."started_at" desc limit 1)`,
	)

	// the other columns are each topic's latest succeeded scan's, its cost with what it led to, from a lateral read
	// stopped at one row
	expect(text).toStartWith('select "topics"."id", "latest_scans"."started_at", "latest_scans"."finished_at", (select')
	expect(text).toContain(
		'from "topics" inner join lateral (select "started_at", "finished_at", ("scans"."cost" + coalesce(',
	)
	expect(text).toContain('as "cost" from "scans" where ("scans"."topic_id" = "topics"."id"')
	expect(text).toContain(
		'order by "scans"."started_at" desc limit $2) "latest_scans" on true where "topics"."id" in ($3)',
	)
})

// each topic's owning team as the feed's team query returns it: a public team, and a private team that the user is an
// active member of only if memberUserId is set
function toTeamRows(memberUserId: string | null): unknown[][] {
	return [
		["topic-public", "team-public", "Roasters", "teams/team-public/v1.png", true, null],
		["topic-private", "team-private", "Back room", null, false, memberUserId],
	]
}

// reads the feed data with the team query's rows and every other query empty, and returns the team links
async function readTeamLinkByTopic(
	userId: string | null,
	teamRows: unknown[][],
): Promise<Awaited<ReturnType<typeof loadTopicFeedData>>["teamLinkByTopic"]> {
	// the team query is the one that joins the owning team's row
	stubConnectionPool(({ text }) => (text.includes('inner join "teams"') ? teamRows : []))
	const topicRows = [{ id: "topic-public" }, { id: "topic-private" }] as Parameters<typeof loadTopicFeedData>[0]
	return (await loadTopicFeedData(topicRows, userId)).teamLinkByTopic
}

// a public team is named to anyone, and a private team only to its active members
test("the feed byline names a public team for anyone and a private team for its active members alone", async () => {
	// a signed-out visitor sees the public team alone
	const visitorTeamLinks = await readTeamLinkByTopic(null, toTeamRows(null))
	expect([...visitorTeamLinks]).toEqual([
		["topic-public", { teamId: "team-public", name: "Roasters", avatarVersion: "v1" }],
	])

	// an active member of the private team sees both teams
	const memberTeamLinks = await readTeamLinkByTopic("user-1", toTeamRows("user-1"))
	expect([...memberTeamLinks]).toEqual([
		["topic-public", { teamId: "team-public", name: "Roasters", avatarVersion: "v1" }],
		["topic-private", { teamId: "team-private", name: "Back room", avatarVersion: null }],
	])
})
