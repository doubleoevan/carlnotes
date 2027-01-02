// the report card route over a stubbed pool: the latest report card with its scores and its trend against the one
// before, Fix all for a member only, a Topic with no report card yet, and not found for a Topic the caller may not view or
// one that runs Scans
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import {
	inspectionReportCardResponse,
	type StoredInspectionReportCard,
} from "@carlnotes/contracts/inspectionReportCards"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import * as dbAuthorization from "@carlnotes/db/authorization"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { inspections } from "@carlnotes/db/schema/inspections"
import type { topics } from "@carlnotes/db/schema/topics"
import { canSeeTopic } from "@carlnotes/db/topicPermissions"
import { toInspectionReportCard } from "@carlnotes/pipeline/inspections/inspectionReportCard"
import { runTestPerformanceChecks } from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { toToolHandler, VISITOR } from "../mcp/toolTestFixtures"
import { toSignedInApp } from "../testSession"
import * as accessibleFindings from "../topic/accessibleFindings"
import * as inspectionPackageChanges from "./inspectionPackageChanges"
import { inspectionReportCardRoute } from "./inspectionReportCardRoute"

// a stored report card of a score, with one subject at the same score
function toStoredReportCard(score: number): StoredInspectionReportCard {
	const severityCounts = { critical: 1, high: 0, medium: 2, low: 0 }
	return {
		score,
		severityCounts,
		fixedCount: 2,
		dismissedCount: 1,
		subjects: [{ subject: "databaseQueries", score, severityCounts }],
	}
}

// a public inspection Topic, a Topic that runs Scans, and the path of each's report card
const INSPECTION_TOPIC = { id: "topic-1", ownerId: "owner-1", visibility: "public", inspectionKind: "performance" }
const SCAN_TOPIC = { ...INSPECTION_TOPIC, id: "topic-2", inspectionKind: null }
const REPORT_CARD_PATH = "/topics/topic-1/inspection-report-card"

// the Topic's graded Inspections as the read selects them, the latest first
let gradedInspectionRows: unknown[][]
let latestCoverage: unknown[][] = []
let encryptedUse: unknown = null
let published: unknown[][] = []

// two graded Inspections, a Topic an outsider may not view, and the gate, which only the member passes
beforeEach(() => {
	latestCoverage = []
	encryptedUse = null
	published = []
	gradedInspectionRows = [
		[toStoredReportCard(88), 48_210, "2026-12-05 12:00:00+00", "inspection-88"],
		[toStoredReportCard(80), 47_900, "2026-12-01 12:00:00+00", "inspection-80"],
	]
	stubConnectionPool(({ text }) =>
		text.startsWith('select "id", "report_gaps"')
			? latestCoverage
			: text.includes('from "inspections"') && text.includes('"report_card" is not null')
				? gradedInspectionRows.map(([card, ...rest], index) => [card, index === 0 ? encryptedUse : null, ...rest])
				: text.includes('from "package_skills"')
					? published
					: [],
	)

	// the Topics, and the gate
	spyOn(accessibleFindings, "loadViewableTopic").mockImplementation(async (userId, topicId) => {
		if (userId === "outsider") {
			return null
		}
		return (topicId === SCAN_TOPIC.id ? SCAN_TOPIC : INSPECTION_TOPIC) as typeof topics.$inferSelect
	})
	spyOn(dbAuthorization, "isAllowed").mockImplementation(
		async (userId, capability) => userId === "member-1" && capability === "fixPrompt:read",
	)
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a read of the report card as a user, or as a visitor, and its status and body
async function readReportCard(userId: string | null, path = REPORT_CARD_PATH): Promise<[number, unknown]> {
	const app = userId ? toSignedInApp(inspectionReportCardRoute, userId) : inspectionReportCardRoute
	const response = await app.request(path)
	return [response.status, await response.json()]
}

test("a member reads the latest report card with its scores, its score up 8 points, and Fix all", async () => {
	const [status, body] = await readReportCard("member-1")
	expect(status).toBe(200)
	const { reportCard, canFixAll } = inspectionReportCardResponse.parse(body)
	expect(canFixAll).toBe(true)
	expect(reportCard).toMatchObject({ score: 88, scoreChange: 8, openCount: 3, inspectedLineCount: 48_210 })
	expect(reportCard?.subjects).toEqual([
		{ subject: "databaseQueries", score: 88, severityCounts: { critical: 1, high: 0, medium: 2, low: 0 } },
	])
})

test("a subscriber and a visitor read the same report card with no Fix all", async () => {
	for (const userId of ["subscriber-1", null]) {
		const [status, body] = await readReportCard(userId)
		expect(status).toBe(200)
		const { reportCard, canFixAll } = inspectionReportCardResponse.parse(body)
		expect([reportCard?.score, canFixAll]).toEqual([88, false])
	}
})

test("a lower score falls, one Inspection has no change, and no graded Inspection reads no report card", async () => {
	// the score down 8 points against a higher score before
	gradedInspectionRows = [gradedInspectionRows[1] ?? [], gradedInspectionRows[0] ?? []]
	const [, downBody] = await readReportCard("member-1")
	expect(inspectionReportCardResponse.parse(downBody).reportCard?.scoreChange).toBe(-8)

	// no change with no Inspection before
	gradedInspectionRows = gradedInspectionRows.slice(0, 1)
	const [, onlyBody] = await readReportCard("member-1")
	expect(inspectionReportCardResponse.parse(onlyBody).reportCard?.scoreChange).toBeNull()

	// no report card yet
	gradedInspectionRows = []
	const [, emptyBody] = await readReportCard("member-1")
	expect(inspectionReportCardResponse.parse(emptyBody)).toEqual({ reportCard: null, canFixAll: true })
})

test("an outsider and a Topic that runs Scans read not found", async () => {
	expect(await readReportCard("outsider")).toEqual([404, { error: "not found" }])
	expect(await readReportCard("member-1", "/topics/topic-2/inspection-report-card")).toEqual([
		404,
		{ error: "not found" },
	])
})

test("the Tech Stack report carries specific incomplete checks and respects Topic access", async () => {
	// A reader without Topic access cannot request the stored coverage details.
	const packageCoverageGaps = [{ packageName: "pages", packageCoverageReason: "The npm metadata request timed out." }]
	const lookup = spyOn(inspectionPackageChanges, "readInspectionPackageCoverage").mockResolvedValue({
		isPackageCoverageIncomplete: true,
		packageCoverageGaps,
	})
	spyOn(accessibleFindings, "loadViewableTopic").mockImplementation(async (userId) =>
		userId === "outsider" ? null : ({ ...INSPECTION_TOPIC, inspectionKind: "upgrades" } as typeof topics.$inferSelect),
	)
	expect((await readReportCard("outsider"))[0]).toBe(404)
	expect(lookup).not.toHaveBeenCalled()

	// A visitor sees the report and the same package reasons as a member.
	const [status, body] = await readReportCard(null)
	expect(status).toBe(200)
	expect(inspectionReportCardResponse.parse(body).packageCoverageGaps).toEqual(packageCoverageGaps)
	expect(lookup).toHaveBeenCalledWith("topic-1", "inspection-88")
})

test("a Security report card stays inside its Topic, and a visitor and an outsider get the missing Topic's response", async () => {
	// an invite-only Security Topic that member-1 owns, behind the real view rule
	const securityTopic = {
		...INSPECTION_TOPIC,
		ownerId: "member-1",
		visibility: "invite",
		teamId: null,
		inspectionKind: "security",
	} as typeof topics.$inferSelect
	spyOn(accessibleFindings, "loadViewableTopic").mockImplementation(async (userId, topicId) =>
		topicId === securityTopic.id && (await canSeeTopic(userId, securityTopic)) ? securityTopic : null,
	)

	// a signed-out visitor and an outsider read what a missing Topic reads
	const missingTopicRead = await readReportCard(null, "/topics/missing/inspection-report-card")
	expect(missingTopicRead).toEqual([404, { error: "not found" }])
	expect(await readReportCard(null)).toEqual(missingTopicRead)
	expect(await readReportCard("outsider-1")).toEqual(missingTopicRead)

	// the member reads the six Security rows with Fix all
	const severityCounts = { critical: 0, high: 1, medium: 0, low: 0 }
	const securitySubjects = INSPECTION_KINDS.security.subjects
	const securityCard = {
		...toStoredReportCard(91),
		fixedCount: 2,
		fixedWithProofTestCount: 1,
		subjects: securitySubjects.map((inspectionSubject) => ({ subject: inspectionSubject, score: 91, severityCounts })),
	}
	// Verify the count survives the authorized read with the same grade.
	gradedInspectionRows = [[securityCard, 12_000, "2026-12-05 12:00:00+00", "inspection-91"]]
	const [status, body] = await readReportCard("member-1")
	expect(status).toBe(200)
	const { reportCard, canFixAll } = inspectionReportCardResponse.parse(body)
	expect(canFixAll).toBe(true)
	expect(reportCard?.subjects.map(({ subject }) => subject)).toEqual([...securitySubjects])
	expect(reportCard?.fixedWithProofTestCount).toBe(1)
})

test("ungraded subjects survive the report read and do not change the previous score or gate", async () => {
	const latestReportCard = {
		...toStoredReportCard(88),
		ungradedSubjects: [
			{ subject: "aiCalls", reason: "noEvidence" },
			{ subject: "capacityAndDeploys", reason: "incomplete" },
		],
	}
	gradedInspectionRows[0] = [latestReportCard, 48210, "2026-12-05 12:00:00+00", "inspection-88"]
	// read the card as a member and as a visitor
	for (const user of ["member-1", null]) {
		const [, body] = await readReportCard(user)
		const { reportCard, canFixAll } = inspectionReportCardResponse.parse(body)
		// check the score and fix permission
		expect(reportCard).toMatchObject({ ...latestReportCard, openCount: 3, scoreChange: null })
		expect(canFixAll).toBe(!!user)
	}
})

test("the route and MCP read the same stored five rows, seven grades and config-only recovery", async () => {
	// keep both operations unchanged across the proxy update
	const files = new Map([
		["ask.ts", "generateText(options)"],
		["job.ts", "new Worker(queue)"],
		["proxy.yml", "budget: null"],
	])
	const options = {
		inspectionKind: "performance" as const,
		subjectsWithInspectionFindingCandidates: new Set(runTestPerformanceChecks(files).keys()),
		inspectedLineCount: 10000,
		fixedCount: 0,
	}
	const cleanReportCard = toInspectionReportCard({ ...options, findings: [] })
	const legacyReportCard = { ...cleanReportCard, subjects: cleanReportCard.subjects.slice(0, 5) }
	const modelSpendInspectionFinding = {
		findingType: "unboundedModelSpend",
		subject: "aiCalls",
		status: "open",
		severity: "medium",
		isOnHotPath: true,
		isNotInspected: false,
	} as const
	const sharedWorkerInspectionFinding = {
		findingType: "sharedWorkerPool",
		subject: "capacityAndDeploys",
		status: "open",
		severity: "high",
		isOnHotPath: false,
		isNotInspected: false,
	} as const
	const fullReportCard = toInspectionReportCard({
		...options,
		findings: [modelSpendInspectionFinding, sharedWorkerInspectionFinding],
	})

	// model the confirmed proxy fix on the next report card
	files.set("proxy.yml", "budget: 10")
	const incrementalReportCard = toInspectionReportCard({
		...options,
		subjectsWithInspectionFindingCandidates: new Set(runTestPerformanceChecks(files).keys()),
		findings: [{ ...modelSpendInspectionFinding, status: "fixed" }, sharedWorkerInspectionFinding],
		fixedCount: 1,
	})
	const readTool = toToolHandler("read_inspection_report_card", VISITOR)
	gradedInspectionRows = []
	for (const [card, scoreChange, openCount] of [
		[legacyReportCard, null, 0],
		[fullReportCard, null, 2],
		[incrementalReportCard, 4.07, 1],
	] as const) {
		// insert the graded row and read the card
		gradedInspectionRows.unshift([card, 10000, "2026-12-14 12:00:00+00", `inspection-${openCount}`])
		const [, body] = await readReportCard(null)
		const readReportToolResult = await readTool({ topic_id: "topic-1" })
		// compare the tool response with the route
		expect(readReportToolResult.structuredContent).toEqual(body)
		const read = inspectionReportCardResponse.parse(body)
		expect(read.canFixAll).toBe(false)
		expect(read.reportCard).toMatchObject({ ...card, scoreChange, openCount })
	}
	// check the incremental report
	expect(incrementalReportCard.subjects.at(-2)?.score).toBe(100)
	expect(incrementalReportCard.subjects.at(-1)?.score).toBe(92.31)
})

test("coverage is authorized, paged and independent of the last complete grade and trend", async () => {
	const restore = saveEnvSettings(["ENCRYPTION_KEYS"])
	try {
		// Assign an omitted file to each position in a three-page read.
		Bun.env.ENCRYPTION_KEYS = `1:${Buffer.alloc(32, 7).toString("base64")}`
		const items = Array.from({ length: 56 }, (_, index) => `omitted/${index}.ts`)
		const gaps = inspections.reportGaps.mapToDriverValue([{ reason: "size", items }])
		latestCoverage = [["latest", gaps, false, null]]
		const paths: string[] = []
		// read the entire list through the bounded endpoint.
		for (const offset of [0, 25, 50]) {
			const path = `${REPORT_CARD_PATH}?offset=${offset}`
			const [status, body] = await readReportCard("member-1", path)
			expect(status).toBe(200)
			const { reportCard, coverage } = inspectionReportCardResponse.parse(body)
			expect(reportCard?.score).toBe(88)
			expect(reportCard?.scoreChange).toBe(8)
			// check the page size and viewer permissions.
			expect(coverage?.total).toBe(56)
			expect(coverage?.lines.length).toBeLessThanOrEqual(25)
			paths.push(...(coverage?.lines.flatMap((line) => (line.item ? [line.item] : [])) ?? []))
			expect((await readReportCard("outsider", path))[0]).toBe(404)
		}
		// preserve the first partial report even without a baseline.
		expect(paths).toEqual(items)
		gradedInspectionRows = []
		const [, body] = await readReportCard(null)
		expect(inspectionReportCardResponse.parse(body).coverage?.total).toBe(56)
		expect(inspectionReportCardResponse.parse(body).reportCard).toBeNull()
		// reject invalid offsets before reading coverage.
		expect((await readReportCard(null, `${REPORT_CARD_PATH}?offset=-1`))[0]).toBe(400)
	} finally {
		restore()
	}
})

test("the route and MCP name the missed checks of a finished read and call only an unfinished one partial", async () => {
	const restore = saveEnvSettings(["ENCRYPTION_KEYS"])
	try {
		// publish two incomplete reports of the same area, so that the latest has a score change
		Bun.env.ENCRYPTION_KEYS = `1:${Buffer.alloc(32, 7).toString("base64")}`
		const partialFields = { isPartial: true, coverageLabel: "Partial: 1 of 1 areas", issueCount: 3 }
		const recoveryMetrics = { partial_recheck: 1, partial_guidance: 1 }
		const storedReportGaps = inspections.reportGaps.mapToDriverValue([{ reason: "recheck" }, { reason: "guidance" }])
		latestCoverage = [["inspection-88", storedReportGaps, false, ["model", "incomplete"]]]
		gradedInspectionRows = gradedInspectionRows.map(([reportCard, ...reportFields]) => [
			{ ...(reportCard as StoredInspectionReportCard), ...partialFields },
			...reportFields,
			recoveryMetrics,
		])

		// read a report that misses only follow-up checks
		const readTool = toToolHandler("read_inspection_report_card", VISITOR)
		const [, finishedReadBody] = await readReportCard(null)
		const finishedReadResponse = inspectionReportCardResponse.parse(finishedReadBody)
		expect(finishedReadResponse.reportCard).toMatchObject({ score: 88, scoreChange: 8, openCount: 3 })
		expect(finishedReadResponse.reportCard?.isPartial).toBeUndefined()
		expect(finishedReadResponse.reportCard?.coverageLabel).toBeUndefined()

		// expect the missed checks by name, and the same read over MCP
		const missedChecks = ["Some issues weren't double-checked", "Fix guidance incomplete"]
		expect(finishedReadResponse.coverage?.lines.map(({ reason }) => reason)).toEqual(missedChecks)
		expect((await readTool({ topic_id: "topic-1" })).structuredContent).toEqual(finishedReadBody)

		// read the same report with an unfinished area beside the missed checks
		const [latestInspectionRow = []] = gradedInspectionRows
		const ungradedSubjects = [{ subject: "hotPathIo", reason: "incomplete" }]
		gradedInspectionRows[0] = [
			{ ...(latestInspectionRow[0] as object), ungradedSubjects },
			...latestInspectionRow.slice(1),
		]
		const [, unfinishedReadBody] = await readReportCard(null)

		// expect the partial label, over MCP too
		expect(inspectionReportCardResponse.parse(unfinishedReadBody).reportCard).toMatchObject(partialFields)
		expect((await readTool({ topic_id: "topic-1" })).structuredContent).toEqual(unfinishedReadBody)
	} finally {
		restore()
	}
})

test("leads without a verdict stand on their own, or above the areas that Carl didn't finish", async () => {
	for (const [coverage, expectedLines] of [
		["read", [{ reason: "3 leads due for another check" }]],
		[
			"incomplete",
			[
				{ reason: "Areas Carl didn't finish", item: "3 leads due for another check" },
				{ reason: "Areas Carl didn't finish", item: "Hot-path I/O: 4 of 5 files" },
			],
		],
	] as const) {
		// read a report without a recorded gap that left three leads undecided
		const findingUsage = { unresolvedLeads: 3, bySubject: { hotPathIo: { coverage, filesRead: 4, scopeFiles: 5 } } }
		latestCoverage = [["inspection-88", null, false, ["model"], findingUsage]]
		const [, body] = await readReportCard(null)
		expect(inspectionReportCardResponse.parse(body).coverage).toEqual({
			id: "inspection-88",
			lines: [...expectedLines],
			offset: 0,
			total: expectedLines.length,
		})
	}
})

for (const { isPassStoppedAtBudget, readReasons } of [
	{ isPassStoppedAtBudget: false, readReasons: ["incomplete"] },
	{ isPassStoppedAtBudget: false, readReasons: null },
	{ isPassStoppedAtBudget: true, readReasons: null },
]) {
	test(`saved recheck counts explain a historical read with budget stop ${isPassStoppedAtBudget} and reasons ${readReasons}`, async () => {
		// Prefer recorded checks even when an old flag is missing or less specific.
		const recoveryMetrics = { partial_recheck: 1 }
		latestCoverage = [["previous", null, isPassStoppedAtBudget, readReasons, null, "succeeded", null, recoveryMetrics]]
		const [, body] = await readReportCard(null)
		expect(inspectionReportCardResponse.parse(body).coverage?.lines).toEqual([
			{ reason: "Some issues weren't double-checked" },
		])
	})
}

test("pre-change budget stops still explain missing coverage", async () => {
	latestCoverage = [["previous", null, true, null]]
	const [, body] = await readReportCard("member-1")
	expect(inspectionReportCardResponse.parse(body).coverage?.lines[0]?.reason).toContain("Budget")
})

test("serve encrypted Skill history through both authorized reads and link only the same public assignment", async () => {
	const restore = saveEnvSettings(["ENCRYPTION_KEYS"])
	try {
		// Publish one historical use with a link that must be checked again.
		Bun.env.ENCRYPTION_KEYS = `1:${Buffer.alloc(32, 7).toString("base64")}`
		const skill = {
			registry: "npm",
			packageName: "hono",
			skillTopicId: "topic-hono",
			skillName: "hono",
			installedPackageVersion: "5.0.6",
			commit: "a".repeat(40),
		}
		encryptedUse = inspections.skillsUsed.mapToDriverValue({
			skills: [
				{ ...skill, installedPackageVersion: "10.0.0" },
				{ ...skill, skillTopicUrl: "https://invalid.example" },
			],
			unknownVersions: 2,
			incomplete: true,
		})
		const tool = toToolHandler("read_inspection_report_card", VISITOR)
		for (const name of ["hono", "another", null]) {
			// Check withdrawn and reassigned links on both surfaces.
			published = name ? [["topic-hono", { registry: "npm", name }, name]] : []
			const [, body] = await readReportCard(null)
			const mcp = await tool({ topic_id: "topic-1" })
			expect(mcp.structuredContent).toEqual(body)
			// Retain historical evidence even when the link goes away.
			const card = inspectionReportCardResponse.parse(body).reportCard
			expect(card).toMatchObject({
				incompleteSkillReview: true,
				unknownPackageVersions: 2,
				skillsUsed: [skill, { ...skill, installedPackageVersion: "10.0.0" }],
			})
			expect(card?.skillsUsed?.[0]?.skillTopicUrl).toEqual(
				name === "hono" ? expect.stringMatching(/\/topics\/topic-hono$/) : undefined,
			)
		}
	} finally {
		restore()
	}
})
