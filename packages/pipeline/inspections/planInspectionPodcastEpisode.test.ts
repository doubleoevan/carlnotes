// an Inspection's podcast episode plan: one chapter for each finding for 2, 3, and 20 findings, the architecture
// chapter alone for none, the order inside one impact, the counts after the Topic's first inspection podcast episode,
// and a plan that reads no podcast cutoff
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test"
import type { InspectionFindingImpact } from "@carlnotes/contracts/inspectionFindings"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import type { InspectionCheckpointStore } from "./inspectionCheckpoint"
import * as inspectionStages from "./inspectionStages"
import * as measureRepository from "./measureRepository"
import {
	type InspectionPodcastEpisodePlan,
	type PlanInspectionFinding,
	planInspectionPodcastEpisode,
	toInspectionPodcastEpisodePlan,
} from "./planInspectionPodcastEpisode"

// the comparison's counts on the Inspection's row
const COUNTS = { newCount: 2, fixedCount: 1, stillOpenCount: 1, reopenedCount: 0 }

// an open finding of the given impact that Carl did not rank
const toNewInspectionFinding = (
	inspectionFindingId: string,
	impact: InspectionFindingImpact,
): PlanInspectionFinding => ({
	inspectionFindingId,
	impact,
	status: "open",
	severityRank: null,
})

// the plan of the given findings, with nothing else to tell
const toPlan = (inspectionFindings: PlanInspectionFinding[]): InspectionPodcastEpisodePlan =>
	toInspectionPodcastEpisodePlan({
		inspectionKind: "performance",
		inspectionFindings,
		dismissedMentionFindingIds: [],
		counts: null,
		leftOutModulePaths: [],
		riskPlaces: [],
	})

// put the query and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

describe("the plan's chapters", () => {
	test("a quiet incremental week reports outstanding work without repeating earlier chapters", () => {
		const counts = { newCount: 0, reopenedCount: 0, stillOpenCount: 1, fixedCount: 1 }
		const plan = toInspectionPodcastEpisodePlan({
			inspectionKind: "performance",
			inspectionFindings: [toNewInspectionFinding("prior", "high")],
			counts,
			readMode: "incremental",
			dismissedMentionFindingIds: [],
			leftOutModulePaths: [],
			riskPlaces: [],
		})
		expect(plan.chapters).toEqual([{ chapterKind: "architecture", minutes: 1 }])
		expect(plan.counts).toEqual(counts)
	})

	test("an Inspection with no finding to narrate is the architecture chapter alone at its longest", () => {
		const plan = toPlan([])
		expect(plan.chapters).toEqual([{ chapterKind: "architecture", minutes: 5 }])
		expect(plan.leftOutFindingCount).toBe(0)
	})

	test("three findings are three chapters by impact and nothing else", () => {
		const plan = toPlan([
			toNewInspectionFinding("low-1", "low"),
			toNewInspectionFinding("high-1", "high"),
			toNewInspectionFinding("medium-1", "medium"),
		])
		expect(plan.chapters).toEqual([
			{ chapterKind: "finding", minutes: 5, inspectionFindingId: "high-1" },
			{ chapterKind: "finding", minutes: 3, inspectionFindingId: "medium-1" },
			{ chapterKind: "finding", minutes: 2, inspectionFindingId: "low-1" },
		])
	})

	test("the inifinichat Inspection's two findings are two chapters, the high one first", () => {
		// a medium finding and a high one, found by the same Inspection in the order the comparison wrote them
		const plan = toPlan([
			toNewInspectionFinding("migrateAppointments", "medium"),
			toNewInspectionFinding("readAppointments", "high"),
		])
		expect(plan.chapters).toEqual([
			{ chapterKind: "finding", minutes: 5, inspectionFindingId: "readAppointments" },
			{ chapterKind: "finding", minutes: 3, inspectionFindingId: "migrateAppointments" },
		])
		expect(plan.leftOutFindingCount).toBe(0)
	})

	test("forty low findings stop at 30 finding chapters and count the other 10 as left out", () => {
		const inspectionFindings = Array.from({ length: 40 }, (_, i) => toNewInspectionFinding(`low-${i + 1}`, "low"))
		const plan = toPlan(inspectionFindings)
		expect(plan.chapters.filter((chapter) => chapter.chapterKind === "finding")).toHaveLength(30)
		expect(plan.leftOutFindingCount).toBe(10)
	})

	test("thirty high findings fill the 150 planned minutes, and one more is left out", () => {
		// the 150 minutes hold 30 high chapters of 5
		const inspectionFindings = Array.from({ length: 31 }, (_, i) => toNewInspectionFinding(`high-${i + 1}`, "high"))
		const plan = toPlan(inspectionFindings)
		const plannedMinutes = plan.chapters.reduce((minutes, chapter) => minutes + chapter.minutes, 0)
		expect(plan.chapters.filter((chapter) => chapter.chapterKind === "finding")).toHaveLength(30)
		expect(plannedMinutes).toBe(150)
		expect(plan.leftOutFindingCount).toBe(1)
	})

	test("Carl's ranks come first whatever the impact, then the unranked findings by impact in their given order", () => {
		// a low finding Carl ranked first, a high one he ranked second, and unranked ones, with a fixed and a dismissed
		// finding that get no chapter
		const plan = toPlan([
			toNewInspectionFinding("unranked-medium", "medium"),
			{ inspectionFindingId: "second", impact: "high", status: "reopened", severityRank: 2 },
			{ inspectionFindingId: "fixed", impact: "high", status: "fixed", severityRank: null },
			{ inspectionFindingId: "dismissed", impact: "high", status: "dismissed", severityRank: null },
			toNewInspectionFinding("unranked-high", "high"),
			{ inspectionFindingId: "first", impact: "low", status: "open", severityRank: 1 },
		])
		const findingIds = plan.chapters.flatMap((chapter) =>
			chapter.chapterKind === "finding" ? [chapter.inspectionFindingId] : [],
		)
		expect(findingIds).toEqual(["first", "second", "unranked-high", "unranked-medium"])
	})
})

// stub the pinned Inspection, its checkpoint, the module measure, and the queries. the Topic has published the given
// number of inspection podcast episodes, and its findings are one new high, one reopened low, and one dismissed
// finding this Inspection saw
function stubPlanReads(publishedCount: number): SentQuery[] {
	// the pinned Inspection reads one of two modules
	spyOn(inspectionStages, "loadPinnedInspection").mockResolvedValue({
		cost: "0",
		inspectionId: "inspection-2",
		topicId: "topic-1",
		ownerId: "owner-1",
		inspectionKind: "performance",
		commitSha: "a".repeat(40),
		modulePaths: ["apps/api"],
		startedAt: new Date(),
		repository: { githubRepositoryId: 1, githubOwner: "acme", githubName: "shop", visibility: "public" },
	})
	spyOn(measureRepository, "measureRepository").mockResolvedValue({
		modules: [
			{ path: "apps/api", inspectableBytes: 10 },
			{ path: "apps/web", inspectableBytes: 10 },
		],
		inspectableBytes: 10,
		treeBytes: 20,
		supportsPackageChanges: true,
		unknownModulePaths: [],
	})

	// the checkpoint's architecture read with one risk place
	const riskPlace = { path: "apps/api/orders.ts", description: "the order list" }
	const architecture = { read: { components: [], edges: [], groups: [], riskPlaces: [riskPlace] } }
	spyOn(inspectionStages, "toPinnedCheckpointStore").mockReturnValue({
		read: async () => ({ architecture }),
	} as unknown as InspectionCheckpointStore)

	// each query's rows by the table it reads
	return stubConnectionPool(({ text }) => {
		if (text.startsWith('select "owner_id", "github_grant_id"')) {
			return [["owner-1", null, "public", 42]]
		}
		if (text.startsWith('select "trigger"')) {
			return [["scheduled", COUNTS]]
		}

		// the open, reopened, and dismissed Inspection Findings
		if (text.includes('from "inspection_findings"')) {
			return [
				["high-1", "high", "open", 2, "inspection-2"],
				["low-1", "low", "reopened", 1, "inspection-2"],
				["dismissed-1", "medium", "dismissed", null, "inspection-2"],
			]
		}
		if (text.startsWith("select count(*)")) {
			return [[publishedCount]]
		}
		return text.startsWith('insert into "episodes"') ? [["podcast-episode-2"]] : []
	})
}

describe("the plan's reads", () => {
	test("the Topic's first inspection podcast episode opens with no counts", async () => {
		stubPlanReads(0)
		const plannedPodcastEpisode = await planInspectionPodcastEpisode("inspection-2")
		expect(plannedPodcastEpisode.plan.counts).toBeNull()
	})

	test("a second Inspection's podcast episode opens with its counts", async () => {
		stubPlanReads(1)
		const plannedPodcastEpisode = await planInspectionPodcastEpisode("inspection-2")
		expect(plannedPodcastEpisode.plan.counts).toEqual(COUNTS)
	})

	test("the plan reads the modules left out, the risk places, the dismissed mention, and the Flex tier", async () => {
		stubPlanReads(1)
		const { plan, speechTier, podcastEpisodeId, billedUserId } = await planInspectionPodcastEpisode("inspection-2")
		expect(plan.leftOutModulePaths).toEqual(["apps/web"])
		expect(plan.riskPlaces).toEqual([{ path: "apps/api/orders.ts", description: "the order list" }])
		expect(plan.dismissedMentionFindingIds).toEqual(["dismissed-1"])
		expect({ speechTier, podcastEpisodeId, billedUserId }).toEqual({
			speechTier: "flex",
			podcastEpisodeId: "podcast-episode-2",
			billedUserId: "owner-1",
		})
	})

	test("an Inspection records its podcast episode with the podcast switch off and gives its script no Comment", async () => {
		// the plan reads neither the Topic's podcast switch nor any Comment
		const sentQueries = stubPlanReads(1)
		const { podcastEpisodeId } = await planInspectionPodcastEpisode("inspection-2")
		expect(podcastEpisodeId).toBe("podcast-episode-2")
		const sentQueryTexts = sentQueries.map((sentQuery) => sentQuery.text)
		expect(sentQueryTexts.filter((queryText) => /is_podcast_enabled|"comments"/.test(queryText))).toEqual([])
	})

	test("an owner past the Podcast Episodes cutoff still gets the whole plan, because no cutoff is read", async () => {
		// the stubbed reads hold no spend at all, and the plan reads none
		const sentQueries = stubPlanReads(1)
		const { plan } = await planInspectionPodcastEpisode("inspection-2")
		const readTables = sentQueries.map((sentQuery) => sentQuery.text.match(/(?:from|into) "(\w+)"/)?.[1])
		expect(new Set(readTables)).toEqual(
			new Set(["inspections", "inspection_findings", "episodes", "topic_repositories"]),
		)
		expect(plan.chapters.map((chapter) => chapter.chapterKind)).toEqual(["finding", "finding"])
	})

	test("the plan reads each finding's rank and puts Carl's first rank first", async () => {
		stubPlanReads(1)
		const { plan } = await planInspectionPodcastEpisode("inspection-2")
		expect(plan.chapters).toEqual([
			{ chapterKind: "finding", minutes: 2, inspectionFindingId: "low-1" },
			{ chapterKind: "finding", minutes: 5, inspectionFindingId: "high-1" },
		])
	})
})

test.each(["upgrades", "security"] as const)(
	"a quiet %s inspection has one short chapter even on a full read",
	(inspectionKind) => {
		const podcastEpisodePlan = toInspectionPodcastEpisodePlan({
			inspectionKind,
			readMode: "full",
			inspectionFindings: [toNewInspectionFinding("previous-adoption", "high")],
			counts: { newCount: 0, reopenedCount: 0, stillOpenCount: 1, fixedCount: 0 },
			dismissedMentionFindingIds: [],
			leftOutModulePaths: [],
			riskPlaces: [],
		})
		expect(podcastEpisodePlan.chapters).toEqual([{ chapterKind: "architecture", minutes: 1 }])
	},
)

test("an incremental Security inspection with fixed and open issues narrates the open ones in rank order after its counts", () => {
	// one issue fixed since the last success, one new, and one still open, ranked second
	const findingCounts = { newCount: 1, fixedCount: 1, stillOpenCount: 1, reopenedCount: 0 }
	const plan = toInspectionPodcastEpisodePlan({
		inspectionKind: "security",
		readMode: "incremental",
		inspectionFindings: [
			{ ...toNewInspectionFinding("still-open", "high"), severityRank: 2 },
			{ ...toNewInspectionFinding("new", "medium"), severityRank: 1 },
			{ ...toNewInspectionFinding("fixed", "high"), status: "fixed" },
		],
		counts: findingCounts,
		dismissedMentionFindingIds: [],
		leftOutModulePaths: [],
		riskPlaces: [],
	})

	// the counts open the podcast episode, and each open issue gets its chapter in rank order
	expect(plan.counts).toEqual(findingCounts)
	expect(plan.chapters).toEqual([
		{ chapterKind: "finding", minutes: 3, inspectionFindingId: "new" },
		{ chapterKind: "finding", minutes: 5, inspectionFindingId: "still-open" },
	])
})
