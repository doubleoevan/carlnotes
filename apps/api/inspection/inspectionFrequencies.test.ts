// how often inspection Topics run: the saved choice where the owner's plan, role and GitHub App allow it
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toNamedRow } from "@carlnotes/db/connectionPoolStub"
import { loadInspectionFrequencies } from "./inspectionFrequencies"

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

test("each inspection Topic runs at its saved frequency where its owner's plan, role and GitHub App allow it", async () => {
	// a Topic with no saved choice, a saved weekly one, and saved pushes that the plan allows, refuses, and an admin tests
	const inspectionRepositoryRows = [
		{ topic_id: "plan-topic", inspection_kind: "performance", plan: "enterprise" },
		{ topic_id: "weekly-topic", inspection_kind: "quality", plan: "enterpriseGrowth", scheduled_frequency: "weekly" },
		{ topic_id: "push-topic", plan: "enterpriseScale", scheduled_frequency: "push", github_grant_id: "grant-1" },
		{ topic_id: "refused-topic", plan: "enterprise", scheduled_frequency: "push", github_grant_id: "grant-2" },
		{ topic_id: "admin-topic", plan: "free", role: "admin", scheduled_frequency: "push", github_grant_id: "grant-3" },
	]
	const sentQueries = stubConnectionPool(({ text }) =>
		inspectionRepositoryRows.map((repositoryRow) =>
			toNamedRow(text, { inspection_kind: "security", ...repositoryRow }),
		),
	)
	const topicIds = [...inspectionRepositoryRows.map((repositoryRow) => repositoryRow.topic_id), "scan-topic"]
	expect(await loadInspectionFrequencies(topicIds)).toEqual(
		new Map([
			["plan-topic", "monthly"],
			["weekly-topic", "weekly"],
			["push-topic", "push"],
			["refused-topic", "monthly"],
			["admin-topic", "push"],
		]),
	)

	// one read asks for every Topic, and a list with no Topics reads nothing
	expect(sentQueries.map(({ values }) => values)).toEqual([topicIds])
	expect(await loadInspectionFrequencies([])).toEqual(new Map())
	expect(sentQueries).toHaveLength(1)
})
