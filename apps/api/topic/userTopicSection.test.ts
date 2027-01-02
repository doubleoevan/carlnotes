// tests for one page of the topic feed's own or followed section
import { afterEach, expect, test } from "bun:test"
import { TOPIC_CHOICES_LIMIT, TOPICS_PER_PAGE } from "@carlnotes/contracts/topics"
import { restoreConnectionPool, type SentQuery, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import { topics } from "@carlnotes/db/schema/topics"
import { eq } from "drizzle-orm"
import { loadUserTopicSection } from "./userTopicSection"

const sectionFilter = eq(topics.ownerId, "owner-1")

afterEach(restoreConnectionPool)

// the section's page of topics, its tags, and its choices, out of the given number of matching topics
function toSectionRows(totalCount: number): (sentQuery: SentQuery) => unknown[] {
	return ({ text }) => {
		if (text.includes("over ()")) {
			return [[...toTableRow(topics, { id: "topic-1", tags: [] }), totalCount, 0]]
		}
		return text.includes("unnest") ? [["coffee"], ["tea"]] : [["topic-1", "Coffee", "public", null]]
	}
}

test("a section reads one page of matching topics, every tag, and a limited number of choices", async () => {
	const sentQueries = stubConnectionPool(toSectionRows(1500))
	const userTopicSection = await loadUserTopicSection({
		sectionFilter,
		page: 2,
		topicFeedQuery: { yours: 2, subscribed: 0, tags: ["coffee"], tagMatchMode: "all", topicFeedKindsQuery: "topics" },
	})
	expect(userTopicSection.pagePosition).toEqual({ page: 2, totalCount: 1500 })
	expect(userTopicSection.allTags).toEqual(["coffee", "tea"])
	expect(userTopicSection.topicChoices).toEqual([{ id: "topic-1", name: "Coffee" }])

	// the page and the choices filter by tag and kind in the database, each with its own limit
	const [pageQuery, tagsQuery, choicesQuery] = sentQueries
	for (const { text, values } of [pageQuery, choicesQuery] as SentQuery[]) {
		expect(text).toContain('"topics"."tags" @> ')
		expect(text).toMatch(/"topics"\."topic_kind" in \(\$\d+\)/)
		expect(values).toContain("topic")
	}
	expect(pageQuery?.values.slice(-2)).toEqual([TOPICS_PER_PAGE, 2 * TOPICS_PER_PAGE])
	expect(choicesQuery?.values.at(-1)).toBe(TOPIC_CHOICES_LIMIT)

	// the tags cover the whole section, whatever the feed's choices
	expect(tagsQuery?.text).not.toContain("@>")
})

test("a section that one page holds names no choices", async () => {
	stubConnectionPool(toSectionRows(TOPICS_PER_PAGE))
	expect((await loadUserTopicSection({ sectionFilter })).topicChoices).toBeUndefined()
})
