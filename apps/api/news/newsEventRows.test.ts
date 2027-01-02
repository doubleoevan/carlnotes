// news event row tests: an admin's own news opens every Topic that runs Scans, and no inspection by the admin role.
// another reader's read of the same news opens only public Topics
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { toTopicIdsByUpdatesGroup } from "@carlnotes/db/topicUpdatesGroups"
import { type LoadNewsEventRowsOptions, loadNewsEventRows } from "./newsEventRows"

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

// the own group's first page of a week, read by the person whose news it is
const ownNewsRead: LoadNewsEventRowsOptions = {
	group: "own",
	topicIds: toTopicIdsByUpdatesGroup({ profileUserId: "person-1", profileReadAccess: "person" }),
	profileUserId: "person-1",
	readerUserId: "person-1",
	profileReadAccess: "person",
	since: new Date("2026-11-02T00:00:00Z"),
	until: new Date("2026-11-09T00:00:00Z"),
	limit: 20,
	offset: 0,
	isWindowCounted: true,
}

// the filter for whether a user is an admin, as the news read's text writes it
const ADMIN_FILTER_PATTERN =
	/exists \(select "id" from "users" where \("users"\."id" = \$\d+ and "users"\."role" = \$\d+\)\)/g

// counts how often the news read that the options send holds a filter
async function countFilters(options: LoadNewsEventRowsOptions, filterPattern: RegExp): Promise<number> {
	const sentQueries = stubConnectionPool(() => [])
	await loadNewsEventRows(options)
	restoreConnectionPool()
	return sentQueries[0]?.text.match(filterPattern)?.length ?? 0
}

// the person's own read adds an admin filter to the Topic Post, Comment, reaction, and Comment reaction reads, and
// another reader's read adds none
test("a person's own news opens the Topics an admin may open, and another reader's read does not", async () => {
	const ownAdminFilterCount = await countFilters(ownNewsRead, ADMIN_FILTER_PATTERN)
	const otherReaderRead = { ...ownNewsRead, readerUserId: "reader-1" }
	const otherReaderAdminFilterCount = await countFilters(otherReaderRead, ADMIN_FILTER_PATTERN)
	expect(ownAdminFilterCount - otherReaderAdminFilterCount).toBe(4)
})

// each of the four reads opens a Topic by the admin role only if the Topic runs Scans
test("the admin role opens no inspection in a person's own news", async () => {
	const scanTopicByRolePattern = /"topics"\."topic_kind" in \([^)]*\) and exists \(select "id" from "users"/g
	expect(await countFilters(ownNewsRead, scanTopicByRolePattern)).toBe(4)
})

// each of the four reads leaves out the person's inspections, because an admin reads the news as the person
test("an admin's read of somebody else's news leaves out the inspections that aren't public", async () => {
	const inspectionPattern = /\("topics"\."topic_kind" in \([^)]*\) or "topics"\."visibility" = \$\d+\)/g
	expect(await countFilters(ownNewsRead, inspectionPattern)).toBe(0)
	expect(await countFilters({ ...ownNewsRead, profileReadAccess: "admin" }, inspectionPattern)).toBe(4)
})
