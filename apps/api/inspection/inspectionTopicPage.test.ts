// an inspection Topic's page fields: the repository line with its workspaces for everyone, its reasons for an editor
// alone, and what a signed-in user may do, which the visitors' shared copy never holds and a member of a Team the Topic
// is only shared into never passes. the Inspection log, its podcast episodes, and the Binder's count go to every reader
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import type { InspectionLogEntry } from "@carlnotes/contracts/topics"
import {
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	stubConnectionPool,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import type { inspections } from "@carlnotes/db/schema/inspections"
import type { topics } from "@carlnotes/db/schema/topics"
import * as podcastHelpers from "../podcast/helpers"
import { loadPrivateInspectionNames, toStoredInspectionTopicName } from "./inspectionTopicNames"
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

// the Inspection log's two Inspections, newest first: a failed one with no podcast episode, and a succeeded one whose
// podcast episode published
const FINDING_COUNTS = { newCount: 2, fixedCount: 1, stillOpenCount: 3, reopenedCount: 0 }
const INSPECTION_LOG_ROWS = [
	[
		...["inspection-2", "2026-12-03T00:00:00.000Z", "failed", "unavailable", "abc1234"],
		...[toStoredText("Load the cart once"), null, "incremental", "0ff1ce0", [], null, 300, "customer", null, 2],
	],
	[
		...["inspection-1", "2026-12-01T00:00:00.000Z", "succeeded", null, "0ff1ce0", null, FINDING_COUNTS],
		...["full", null, ["first"], null, 0, "platform", "podcast-episode-1", 2],
	],
]

// owner-1 leads the owning team on Enterprise and member-1 is a member of it. shared-1 is on a team the Topic is only
// shared into and subscriber-1 on no team, both on the free plan. the Inspection Repository is paused, and its last
// Inspection failed at its pinned commit
let inspectionLogMetrics: Record<string, number> | null = null
let incompleteReport: Pick<typeof inspections.$inferSelect, "recoveryMetrics" | "reportCard"> | null = null
let mediaStage: "recording" | "rendering" | "done" | undefined
let savedFrequency: "monthly" | "weekly" | null
let repositoryKind: "performance" | "security" = "performance"
let isRetiredPublicRun = false
beforeEach(() => {
	// a Performance repository with no saved frequency, no retired public run, and no query sent yet
	inspectionLogMetrics = null
	mediaStage = undefined
	savedFrequency = null
	repositoryKind = "performance"
	isRetiredPublicRun = false
	sentQueryTexts = []

	// no incomplete report in place of the Inspections above
	incompleteReport = null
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
// field notes, the Inspection log, the paused Inspection Repository that reads two of five workspaces, and its failed
// last Inspection, or null for a query of another table
function toInspectionRows(text: string): unknown[][] | null {
	// the month's Inspection cost and the Binder's count
	if (text.includes("coalesce(sum(")) {
		return [["28.000000"]]
	}
	if (text.includes('"inspection_field_notes"')) {
		return [[4]]
	}

	// the Inspection of an incomplete report, as the Inspection log and the repository line read it
	if (incompleteReport && text.includes('from "inspections"')) {
		const { recoveryMetrics, reportCard } = incompleteReport
		const readReasons = ["model", "incomplete"]
		const inspectionLogRow = [
			...["inspection-1", "2027-01-01T00:00:00.000Z", "succeeded", null, "abc1234", null, FINDING_COUNTS, "full"],
			...[null, readReasons, null, 0, "platform", null, 1, recoveryMetrics, null, reportCard],
		]
		const lastInspectionRow = [
			...["abc1234", null, "succeeded", null, "full", null],
			...[readReasons, null, "done", recoveryMetrics, reportCard],
		]
		return [text.includes("count(*) over ()") ? inspectionLogRow : lastInspectionRow]
	}

	// the Inspection log and the counts
	if (text.includes("count(*) over ()")) {
		return INSPECTION_LOG_ROWS.map((inspectionLogRow) => [...inspectionLogRow, inspectionLogMetrics])
	}
	if (text.includes("count(")) {
		return [[text.includes('from "inspection_findings"') ? 7 : 3]]
	}

	// the Inspection Repository and the last Inspection
	if (text.includes('from "topic_repositories"')) {
		return [
			[
				"acme",
				"shop",
				["apps/api", "packages/db"],
				5,
				"second",
				"unavailable",
				"enterpriseGrowth",
				"user",
				repositoryKind,
				null,
				"public",
				isRetiredPublicRun,
				savedFrequency,
			],
		]
	}
	const lastInspectionRow = [
		"abc1234",
		toStoredText("Load the cart once"),
		mediaStage ? "succeeded" : "failed",
		mediaStage ? null : "unavailable",
		"incremental",
		"0ff1ce0",
		[],
		null,
		mediaStage,
	]
	return text.includes('from "inspections"') ? [lastInspectionRow] : null
}

// put the pool and every spy back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("a saved monthly schedule shows weekly as an option only to editors", async () => {
	// changing the frequency does not reveal the owner's plan to visitors
	savedFrequency = "monthly"
	const owner = await loadInspectionTopicPageFields("owner-1", INSPECTION_TOPIC)
	const visitor = await loadInspectionTopicPageFields(null, INSPECTION_TOPIC)
	expect(owner.inspectionRepository).toMatchObject({ frequency: "monthly", canScheduleWeekly: true })
	expect(visitor.inspectionRepository?.frequency).toBe("monthly")
	expect(visitor.inspectionRepository?.canScheduleWeekly).toBeUndefined()
})

test("a Growth Security Topic keeps its saved monthly choice and offers weekly", async () => {
	// a Security Topic that saved a monthly choice, with no GitHub App
	repositoryKind = "security"
	savedFrequency = "monthly"
	const ownerPageFields = await loadInspectionTopicPageFields("owner-1", INSPECTION_TOPIC)
	expect(ownerPageFields.inspectionRepository).toMatchObject({
		frequency: "monthly",
		canScheduleWeekly: true,
		canStartOnPush: false,
	})
})

test("the visitors' shared copy holds the repository line and the Inspection log with no reason and no permission", async () => {
	const inspectionTopicPageFields = await loadInspectionTopicPageFields(null, INSPECTION_TOPIC)
	expect(inspectionTopicPageFields).toEqual({
		inspectionKind: "performance",
		inspectionRepository: {
			githubOwner: "acme",
			githubName: "shop",
			modulePaths: ["apps/api", "packages/db"],
			moduleCount: 5,
			scheduledWeekOfMonth: "second",
			frequency: "weekly",
			readMode: "incremental",
			baseCommitSha: "0ff1ce0",
			readReasons: [],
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
				readMode: "incremental",
				baseCommitSha: "0ff1ce0",
				readReasons: [],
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
				readMode: "full",
				baseCommitSha: null,
				readReasons: ["first"],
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

test("the editor receives restricted visibility options for an active private repository", async () => {
	// A live installation lets the editor choose private or invite.
	restoreConnectionPool()
	stubConnectionPool(({ text }) =>
		text.includes('from "topic_repositories"')
			? [["acme", "shop", null, null, "second", null, "enterprise", "user", "performance", "grant-1", "private"]]
			: (toInspectionRows(text) ?? []),
	)
	const fields = await loadInspectionTopicPageFields("owner-1", { ...INSPECTION_TOPIC, visibility: "private" })
	expect(fields.inspectionRepository).toMatchObject({ isVisibilityLocked: false, isPrivateRepository: true })
})

test("only authorized generated names use the repository and inspection kind", async () => {
	// The previous default and today's neutral title resolve identically.
	restoreConnectionPool()
	stubConnectionPool(() => [["topic-1", "mapstore", "performance"]])
	for (const name of ["Private performance inspection", "Performance inspection"]) {
		const topic = { ...INSPECTION_TOPIC, visibility: "private" as const, name }
		expect((await loadPrivateInspectionNames([topic])).get(topic.id)).toBe("Mapstore Performance inspection")
		expect(await toStoredInspectionTopicName(topic, "Mapstore Performance inspection")).toBe(name)
		expect(await toStoredInspectionTopicName(topic, "Private store review")).toBe("Private store review")
	}
	// A custom title is never replaced. A missing grant cannot yield a repository name.
	expect(
		(await loadPrivateInspectionNames([{ ...INSPECTION_TOPIC, visibility: "private", name: "Private store review" }]))
			.size,
	).toBe(0)
	restoreConnectionPool()
	stubConnectionPool(() => [])
	expect(
		(
			await loadPrivateInspectionNames([
				{ ...INSPECTION_TOPIC, visibility: "private", name: "Private performance inspection" },
			])
		).size,
	).toBe(0)
})

test("an Inspection Repository that reads the whole repository has null module paths", async () => {
	restoreConnectionPool()
	stubConnectionPool(({ text }) =>
		text.includes('from "topic_repositories"')
			? [["acme", "shop", null, null, "second", null, "enterprise", "user", "performance", null, "public"]]
			: (toInspectionRows(text) ?? []),
	)
	const inspectionTopicPageFields = await loadInspectionTopicPageFields(null, INSPECTION_TOPIC)
	expect(inspectionTopicPageFields.inspectionRepository?.modulePaths).toBeNull()
})

test("an editor reads a failed Inspection's reason in the Inspection log, and each Inspection has its podcast episode", async () => {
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
		inspectionRepository: { pauseReason: null, failureReason: null },
		canReadFixPrompts: false,
		canUpdateInspectionFindings: false,
		canStartInspection: false,
	})
})

test("a subscriber reads no failure reason and no pause reason", async () => {
	const inspectionTopicPageFields = await loadInspectionTopicPageFields("subscriber-1", INSPECTION_TOPIC)
	expect(inspectionTopicPageFields.inspectionRepository).toMatchObject({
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

test("a retired public inspection shows a neutral pause without attributing it to GitHub", async () => {
	// The previous release stored this pause under the same reason as a deleted repository.
	isRetiredPublicRun = true
	const fields = await loadInspectionTopicPageFields("owner-1", INSPECTION_TOPIC)
	expect(fields.inspectionRepository?.pauseReason).toBe("unknown")
	expect(fields.inspectionRepository).not.toHaveProperty("legacyPublicInspection")
})

test("the owner and a member of the owning team read both reasons, the delete counts, and may do all three", async () => {
	for (const userId of ["owner-1", "member-1"]) {
		const inspectionTopicPageFields = await loadInspectionTopicPageFields(userId, INSPECTION_TOPIC)
		expect(inspectionTopicPageFields).toMatchObject({
			inspectionRepository: { pauseReason: "unavailable", failureReason: "unavailable", isVisibilityLocked: true },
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
		inspectionRepository: null,
	})
	expect(sentQueryTexts).toEqual([])
})

test("both Topic clients can read a successful report during recording and stop refreshing when media finishes", async () => {
	for (const stage of ["recording", "rendering", "done"] as const) {
		mediaStage = stage
		// compare the member and visitor reads consumed by web and mobile.
		for (const user of [null, "owner-1"]) {
			const { inspectionRepository } = await loadInspectionTopicPageFields(user, INSPECTION_TOPIC)
			expect(inspectionRepository?.inspectionStatus).toBe("succeeded")
			expect(inspectionRepository?.mediaStage).toBe(stage === "done" ? undefined : stage)
			expect(inspectionRepository?.failureReason).toBeNull()
		}
	}
})

test("the Inspection log reads only published coverage labels without loading encrypted file lists", async () => {
	// keep private evidence off the Topic page even for large partial reports
	inspectionLogMetrics = { partial_static: 1, partial_unrecognized: 1, postgresRetries: 3 }
	const { inspectionLog } = await loadInspectionTopicPageFields(null, INSPECTION_TOPIC)
	expect(sentQueryTexts.find((query) => query.includes("count(*) over ()"))).not.toContain("report_gaps")
	expect(inspectionLog?.[0]?.coverage).toBeUndefined()
	expect(inspectionLog?.[1]?.coverage).toEqual(["Static checks did not finish"])
})

test("the repository line and the Inspection log call a read partial only if it did not finish", async () => {
	// one report card of seven finished areas, and one with an unfinished area
	const finishedReadReportCard: StoredInspectionReportCard = {
		score: 60.61,
		isPartial: true,
		coverageLabel: "Partial: 7 of 7 areas",
		severityCounts: { critical: 0, high: 0, medium: 1, low: 0 },
		fixedCount: 0,
		dismissedCount: 0,
		subjects: [],
	}
	const ungradedSubjects = [{ subject: "hotPathIo" as const, reason: "incomplete" as const }]
	const unfinishedReadReportCard = { ...finishedReadReportCard, ungradedSubjects }

	// name what a finished read missed, an outage during its rechecks included. keep an outage during the read and an
	// older report partial
	const missedChecks = ["Some issues weren't double-checked", "Fix guidance incomplete"]
	const missedChecksInOutage = ["Some issues weren't double-checked", "Model service unavailable"]
	for (const [reportCard, recoveryMetrics, readReasons, coverage] of [
		[finishedReadReportCard, { partial_recheck: 1, partial_guidance: 1 }, ["model"], missedChecks],
		[finishedReadReportCard, { partial_recheck: 1, partial_outage: 1 }, ["model"], missedChecksInOutage],
		[unfinishedReadReportCard, { partial_outage: 1 }, ["model", "incomplete"], ["Model service unavailable"]],
		[finishedReadReportCard, null, ["model", "incomplete"], undefined],
	] as const) {
		incompleteReport = { recoveryMetrics, reportCard }
		const { inspectionRepository, inspectionLog } = await loadInspectionTopicPageFields(null, INSPECTION_TOPIC)

		// expect both places to agree, and the report card itself to stay out of the log
		expect(inspectionRepository?.readReasons).toEqual([...readReasons])
		expect(inspectionLog?.[0]?.readReasons).toEqual([...readReasons])
		expect(inspectionLog?.[0]?.coverage).toEqual(coverage && [...coverage])
		expect(inspectionLog?.[0]).not.toHaveProperty("reportCard")
	}

	// expect both queries to leave out the merged findings, which grow with the number of issues
	const inspectionQueryTexts = new Set(sentQueryTexts.filter((queryText) => queryText.includes('"recovery_metrics"')))
	expect(inspectionQueryTexts.size).toBe(2)
	for (const queryText of inspectionQueryTexts) {
		expect(queryText).toContain("- 'mergedFindings'")
	}
})
