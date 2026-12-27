// the Schedule column of the owned topics table: how often a scan topic or an inspection topic runs
import { expect, test } from "bun:test"
import type { OwnerTopic } from "@carlnotes/contracts/activity"
import { TEST_INSPECTION_OWNER_TOPICS, TEST_OWNER_TOPICS } from "@carlnotes/contracts/activityTestFixtures"
import { ownerTopicSortValues, toOwnerTopicsTableColumns } from "./ownerTopicsTableColumns"

test("the Schedule column shows, counts and sorts by how often each topic runs", () => {
	// two scan topics, then two inspection topics
	const topics = [...TEST_OWNER_TOPICS, ...TEST_INSPECTION_OWNER_TOPICS]
	const scheduleColumn = toOwnerTopicsTableColumns({
		topics,
		renderText: (text) => text,
		renderName: () => null,
		renderSubscribers: () => null,
		renderVisibility: () => null,
		renderEmail: () => null,
		renderCost: () => null,
	}).find((column) => column.key === "schedule")

	// each topic's label, and only the scan topic counts as daily
	const toScheduleLabels = (labeledTopics: OwnerTopic[]): unknown[] =>
		labeledTopics.map((topic) => scheduleColumn?.render(topic))
	expect(toScheduleLabels(topics)).toEqual(["Daily", "Weekly", "Monthly", "On push"])
	expect(scheduleColumn?.footer).toBe("1 daily")

	// the sort runs from the most frequent to the least
	const sortedTopics = topics.toSorted(
		(first, second) => ownerTopicSortValues.schedule(first) - ownerTopicSortValues.schedule(second),
	)
	expect(toScheduleLabels(sortedTopics)).toEqual(["On push", "Daily", "Weekly", "Monthly"])
})
