// an inspection Topic's page fields: the repository line with its workspaces for everyone, its reasons for an editor
// alone, and what a signed-in user may do, which the visitors' shared copy never holds and a member of a Team the Topic
// is only shared into never passes. the Audit log, its podcast episodes, and the Binder's count go to every reader
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionLogEntry } from "@carlnotes/contracts/topics"
import {
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	stubConnectionPool,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import type { topics } from "@carlnotes/db/schema/topics"
import * as podcastHelpers from "../podcast/helpers"
import { loadInspectionTopicPageFields } from "./inspectionTopicPage"

// an inspection Topic of the owning team, and the same Topic as one that runs Scans
const INSPECTION_TOPIC = {
	id: "topic-1",
	ownerId: "owner-1",
	visibility: "public",
	teamId: "team-1",
	inspectionKind: "performance",
} as typeof topics.$inferSelect
const SCAN_TOPIC = { ...INSPECTION_TOPIC, inspectionKind: null } as typeof topics.$inferSelect

// the queries each test sent
let sentQueryTexts: string[]

// the Audit log's two Inspections, newest first: a failed one with no podcast episode, and a succeeded one whose
// podcast episode published
const FINDING_COUNTS = { newCount: 2, fixedCount: 1, stillOpenCount: 3, reopenedCount: 0 }
const INSPECTION_LOG_ROWS = [
	[
		...["inspection-2", "2026-12-03T00:00:00.000Z", "failed", "unavailable", "abc1234"],
		...[toStoredText("Load the cart once"), null, null, 2],
	],
	[
		...["inspection-1", "2026-12-01T00:00:00.000Z", "succeeded", null, "0ff1ce0", null, FINDING_COUNTS],
		...["podcast-episode-1", 2],
	],
]

// owner-1 leads the owning team on Enterprise and member-1 is a member of it. shared-1 is on a team the Topic is only
// shared into and subscriber-1 on no team, both on the free plan. the Topic Repository is paused, and its last
// Inspection failed at its pinned commit
beforeEach(() => {
	sentQueryTexts = []
	stubConnectionPool(({ text, values }) => {
		sentQueryTexts.push(text)

		// an inspection table's rows
		const inspectionRows = toInspectionRows(text)
		if (inspectionRows) {
			return inspectionRows
		}

		// the owning team's members, and each user's access row
		if (text.includes('from "team_members"')) {
			return values.includes("member-1")
				? [
						["member-1", "member"],
						["owner-1", "leader"],
					]
				: [["owner-1", "leader"]]
		}
		return values.includes("owner-1") ? [["user", "enterprise", null]] : [FREE_USER_ACCESS_ROW]
	})
})

// an editor's counts of 7 Inspection Findings and 3 Inspections, the month's $28.00 of Inspection cost, the Binder's 4
// field notes, the Audit log, the paused Topic Repository that reads two of five workspaces, and its failed
// last Inspection, or null for a query of another table
function toInspectionRows(text: string): unknown[][] | null {
	// the month's Inspection cost and the Binder's count
	if (text.includes("coalesce(sum(")) {
		return [["28.000000"]]
	}
	if (text.includes('"inspection_field_notes"')) {
		return [[4]]
	}

	// the Audit log and the counts
	if (text.includes("count(*) over ()")) {
		return INSPECTION_LOG_ROWS
	}
	if (text.includes("count(")) {
		return [[text.includes('from "inspection_findings"') ? 7 : 3]]
	}

	// the Topic Repository and the last Inspection
	if (text.includes('from "topic_repositories"')) {
		return [["acme", "shop", ["apps/api", "packages/db"], 5, "second", "unavailable"]]
	}
	const lastInspectionRow = ["abc1234", toStoredText("Load the cart once"), "failed", "unavailable"]
	return text.includes('from "inspections"') ? [lastInspectionRow] : null
}

// put the pool and every spy back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("the visitors' shared copy holds the repository line and the Audit log with no reason and no permission", async () => {
	const inspectionTopicPageFields = await loadInspectionTopicPageFields(null, INSPECTION_TOPIC)
	expect(inspectionTopicPageFields).toEqual({
		inspectionKind: "performance",
		topicRepository: {
			githubOwner: "acme",
			githubName: "shop",
			modulePaths: ["apps/api", "packages/db"],
			moduleCount: 5,
			scheduledWeekOfMonth: "second",
			commitSha: "abc1234",
			commitSubject: "Load the cart once",
			inspectionStatus: "failed",
			pauseReason: null,
			failureReason: null,
		},
		monthCostDollars: null,
		inspectionLog: [
			{
				id: "inspection-2",
				startedAt: "2026-12-03T00:00:00.000Z",
				status: "failed",
				failureReason: null,
				commitSha: "abc1234",
				commitSubject: "Load the cart once",
				findingCounts: null,
				podcastEpisode: null,
			},
			{
				id: "inspection-1",
				startedAt: "2026-12-01T00:00:00.000Z",
				status: "succeeded",
				failureReason: null,
				commitSha: "0ff1ce0",
				commitSubject: null,
				findingCounts: FINDING_COUNTS,
				podcastEpisode: null,
			},
		],
		inspectionLogCount: 2,
		topicMemoryCount: 4,
		canRateTopicMemories: false,
	})
})

test("a Topic Repository that reads the whole repository has null module paths", async () => {
	restoreConnectionPool()
	stubConnectionPool(({ text }) =>
		text.includes('from "topic_repositories"') ? [["acme", "shop", null, null]] : (toInspectionRows(text) ?? []),
	)
	const inspectionTopicPageFields = await loadInspectionTopicPageFields(null, INSPECTION_TOPIC)
	expect(inspectionTopicPageFields.topicRepository?.modulePaths).toBeNull()
})

test("an editor reads a failed Inspection's reason in the Audit log, and each Inspection has its podcast episode", async () => {
	// the reader may listen to the succeeded Inspection's published podcast episode
	const podcastEpisode = { id: "podcast-episode-1", season: 1, episodeNumber: 2 } as NonNullable<
		InspectionLogEntry["podcastEpisode"]
	>
	const listenSpy = spyOn(podcastHelpers, "loadListenablePodcastEpisodes").mockResolvedValue(
		new Map([["podcast-episode-1", podcastEpisode]]),
	)
	const { inspectionLog } = await loadInspectionTopicPageFields("owner-1", INSPECTION_TOPIC)

	// the failure reason and the podcast episode on their Inspections, read for the log's one podcast episode
	expect(inspectionLog?.map(({ failureReason, podcastEpisode }) => ({ failureReason, podcastEpisode }))).toEqual([
		{ failureReason: "unavailable", podcastEpisode: null },
		{ failureReason: null, podcastEpisode },
	])
	expect(listenSpy).toHaveBeenCalledWith({
		topic: INSPECTION_TOPIC,
		userId: "owner-1",
		podcastEpisodeIds: new Set(["podcast-episode-1"]),
	})
})

test("a member of a Team the Topic is only shared into may do none of the three and reads no reason", async () => {
	const inspectionTopicPageFields = await loadInspectionTopicPageFields("shared-1", INSPECTION_TOPIC)
	expect(inspectionTopicPageFields).toMatchObject({
		topicRepository: { pauseReason: null, failureReason: null },
		canReadFixPrompts: false,
		canUpdateInspectionFindings: false,
		canStartInspection: false,
	})
})

test("a subscriber reads no failure reason and no pause reason", async () => {
	const inspectionTopicPageFields = await loadInspectionTopicPageFields("subscriber-1", INSPECTION_TOPIC)
	expect(inspectionTopicPageFields.topicRepository).toMatchObject({
		commitSha: "abc1234",
		inspectionStatus: "failed",
		pauseReason: null,
		failureReason: null,
	})
	expect(inspectionTopicPageFields.canReadFixPrompts).toBe(false)
	expect(inspectionTopicPageFields.canStartInspection).toBe(false)
	expect(inspectionTopicPageFields.inspectionCounts).toBeUndefined()
	expect(inspectionTopicPageFields.monthCostDollars).toBeNull()
})

test("the owner and a member of the owning team read both reasons, the delete counts, and may do all three", async () => {
	for (const userId of ["owner-1", "member-1"]) {
		const inspectionTopicPageFields = await loadInspectionTopicPageFields(userId, INSPECTION_TOPIC)
		expect(inspectionTopicPageFields).toMatchObject({
			topicRepository: { pauseReason: "unavailable", failureReason: "unavailable" },
			canReadFixPrompts: true,
			canUpdateInspectionFindings: true,
			canStartInspection: true,
			inspectionCounts: { inspectionFindingCount: 7, inspectionCount: 3 },
		})
	}
})

test("the owner reads the month's Inspection cost, and a member of the owning team does not", async () => {
	expect((await loadInspectionTopicPageFields("owner-1", INSPECTION_TOPIC)).monthCostDollars).toBe(28)
	expect((await loadInspectionTopicPageFields("member-1", INSPECTION_TOPIC)).monthCostDollars).toBeNull()
})

test("a Topic that runs Scans has no inspection fields and sends no query", async () => {
	expect(await loadInspectionTopicPageFields("owner-1", SCAN_TOPIC)).toEqual({
		inspectionKind: null,
		topicRepository: null,
	})
	expect(sentQueryTexts).toEqual([])
})
