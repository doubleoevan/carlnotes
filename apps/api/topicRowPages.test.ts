// topic row page tests: the either-topic filter reads each filter's topic ids as one list, and a missing filter adds
// no topic
import { expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { eq } from "drizzle-orm"
import { toEitherTopicFilter } from "./topicRowPages"

// the sql that a select of the topics under the either-topic filter renders
function toEitherTopicQuerySql(eitherTopicFilter: ReturnType<typeof toEitherTopicFilter>): string {
	return db.select({ id: topics.id }).from(topics).where(eitherTopicFilter).toSQL().sql
}

// both filters read their own topic ids, and the two lists join with union all instead of an or
test("the either-topic filter reads both filters' topic ids as one list", () => {
	const eitherTopicQuerySql = toEitherTopicQuerySql(
		toEitherTopicFilter({ topicFilter: eq(topics.ownerId, "user-1"), otherTopicFilter: eq(topics.teamId, "team-1") }),
	)
	expect(eitherTopicQuerySql).toContain('"topics"."id" in ((select "id" from "topics" where "topics"."owner_id" = $1)')
	expect(eitherTopicQuerySql).toContain('union all (select "id" from "topics" where "topics"."team_id" = $2))')
	expect(eitherTopicQuerySql).not.toContain(" or ")
})

// a missing filter adds no topic, as it would add none to an or, instead of reading every topic
test("a missing filter adds no topic to the either-topic filter", () => {
	const eitherTopicQuerySql = toEitherTopicQuerySql(
		toEitherTopicFilter({ topicFilter: eq(topics.ownerId, "user-1"), otherTopicFilter: undefined }),
	)
	expect(eitherTopicQuerySql).toContain('union all (select "id" from "topics" where false))')
})
