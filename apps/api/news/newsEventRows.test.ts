// news event row tests: a person's own news opens every Topic to an admin, and another reader's read of it does not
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
	topicIds: toTopicIdsByUpdatesGroup(["topic-1"], [], []),
	profileUserId: "person-1",
	readerUserId: "person-1",
	since: new Date("2026-11-02T00:00:00Z"),
	until: new Date("2026-11-09T00:00:00Z"),
	limit: 20,
	offset: 0,
	isWindowCounted: true,
}

// the filter for whether a user is an admin, as the news read's text writes it
const ADMIN_FILTER_PATTERN =
	/exists \(select "id" from "users" where \("users"\."id" = \$\d+ and "users"\."role" = \$\d+\)\)/g

// counts the admin filters in the news read that the options send
async function countAdminFilters(options: LoadNewsEventRowsOptions): Promise<number> {
	const sentQueries = stubConnectionPool(() => [])
	await loadNewsEventRows(options)
	return sentQueries[0]?.text.match(ADMIN_FILTER_PATTERN)?.length ?? 0
}

// the person's own read adds an admin filter to the Topic Post, Comment, reaction, and Comment reaction reads, and
// another reader's read adds none
test("a person's own news opens the Topics an admin may open, and another reader's read does not", async () => {
	const ownAdminFilterCount = await countAdminFilters(ownNewsRead)
	restoreConnectionPool()
	const otherReaderAdminFilterCount = await countAdminFilters({ ...ownNewsRead, readerUserId: "reader-1" })
	expect(ownAdminFilterCount - otherReaderAdminFilterCount).toBe(4)
})
