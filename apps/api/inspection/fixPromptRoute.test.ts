// the Fix Prompt route tests cover a member who reads each format with nothing written, a repository that is gone,
// the export, the access check and the gate, a missing finding, a status that the list does not offer and a visitor
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { fixPromptExportResponse, fixPromptResponse } from "@carlnotes/contracts/fixPrompts"
import * as fixPromptModelRecommendations from "@carlnotes/db/fixPromptModelRecommendations"
import type { topics } from "@carlnotes/db/schema/topics"
import * as inspectionRepositoryPause from "@carlnotes/pipeline/inspections/inspectionRepositoryPause"
import { Hono } from "hono"
import type { AppEnv } from "../currentUser"
import * as accessibleFindings from "../topic/accessibleFindings"
import { UNTRUSTED_DATA_PARAGRAPH } from "./assembleFixPrompt"
import * as fixPromptFindingsRead from "./fixPromptFindingsRead"
import { fixPromptRoute } from "./fixPromptRoute"
import {
	FINDING,
	FIX_PROMPT_EXPORT_PATH,
	FIX_PROMPT_PATH,
	INSPECTION_TOPIC,
	LAST_SEEN_COMMIT_SHA,
	LAST_SEEN_COMMIT_SUBJECT,
	MODEL_LINE,
	requestFixPrompt,
	restoreFixPromptRoute,
	stubbedFixPromptRead,
	stubFixPromptRoute,
} from "./fixPromptRouteTestFixtures"
import * as inspectionPackageChanges from "./inspectionPackageChanges"

// a finding with a fix sketch, a member who may read Fix Prompts, and the model line
beforeEach(stubFixPromptRoute)

// put the pool and the spies back
afterEach(restoreFixPromptRoute)

test("a member reads each format from the finding at its last seen commit with its fix effort's lines, and nothing is written", async () => {
	// the commit, its subject, both formats, and the model line
	const [status, body] = await requestFixPrompt("member-1")
	expect(status).toBe(200)
	const fixPrompt = fixPromptResponse.parse(body)
	expect(fixPrompt.commitSha).toBe(LAST_SEEN_COMMIT_SHA)
	expect(fixPrompt.commitSubject).toBe(LAST_SEEN_COMMIT_SUBJECT)
	expect(fixPrompt.formats.map(({ format }) => format)).toEqual(["agentPrompt", "githubIssue"])
	expect(fixPrompt.modelLines).toEqual([MODEL_LINE])
	expect(fixPromptModelRecommendations.loadFixPromptModelLines).toHaveBeenCalledWith({
		inspectionKind: "performance",
		caseName: "default",
		fixEffort: "small",
	})

	// each format opens with the untrusted data paragraph and holds the finding's words, its link to the lines its
	// code label names, and its sketch
	const permalink = "https://github.com/acme/shop/blob/1f9e8d7c6b5a/src/orders.ts#L40-L60"
	for (const { text } of fixPrompt.formats) {
		expect(text.startsWith(UNTRUSTED_DATA_PARAGRAPH)).toBe(true)
		for (const findingText of [FINDING.mechanism, FINDING.fix, permalink, LAST_SEEN_COMMIT_SHA]) {
			expect(text).toContain(findingText)
		}
		expect(text).toContain("```typescript\nconst customers = await loadCustomers(customerIds)\n```")
	}

	// the read sent selects alone
	expect(stubbedFixPromptRead.sentQueries.every(({ text }) => text.startsWith("select"))).toBe(true)
})

test("a Fix Prompt of a repository that is gone shows from the database, and nothing pauses its repository", async () => {
	// the repository was deleted after its last Inspection. every request to GitHub would fail
	const fetchSpy = spyOn(globalThis, "fetch").mockRejectedValue(new Error("the repository is gone"))
	const pauseSpy = spyOn(inspectionRepositoryPause, "pauseInspectionRepository")
	const [status, body] = await requestFixPrompt("member-1")

	// the Fix Prompt shows with no request sent, no pause and no write
	expect(status).toBe(200)
	expect(fixPromptResponse.parse(body).commitSha).toBe(LAST_SEEN_COMMIT_SHA)
	expect(fetchSpy).not.toHaveBeenCalled()
	expect(pauseSpy).not.toHaveBeenCalled()
	expect(stubbedFixPromptRead.sentQueries.every(({ text }) => text.startsWith("select"))).toBe(true)
})

test("a member of no team the Topic belongs to gets a 403, and an outsider gets a 404", async () => {
	expect((await requestFixPrompt("subscriber-1"))[0]).toBe(403)
	expect(await requestFixPrompt("outsider")).toEqual([404, { error: "not found" }])
})

test("a finding the Topic does not hold gets a 404", async () => {
	stubbedFixPromptRead.finding = null
	expect(await requestFixPrompt("member-1")).toEqual([404, { error: "not found" }])
})

test("a visitor is refused before any read", async () => {
	const response = await new Hono<AppEnv>().route("/", fixPromptRoute).request(FIX_PROMPT_PATH)
	expect(response.status).toBe(401)
	expect(stubbedFixPromptRead.sentQueries).toEqual([])
})

test("a member reads the export of the list's statuses as one agent prompt in file order with its hardest issue's lines", async () => {
	// both issues in order with the model line
	const [status, body] = await requestFixPrompt("member-1", FIX_PROMPT_EXPORT_PATH)
	expect(status).toBe(200)
	const fixPromptExport = fixPromptExportResponse.parse(body)
	expect(fixPromptExport.issueCount).toBe(2)
	expect(fixPromptExport.modelLines).toEqual([MODEL_LINE])
	expect(fixPromptModelRecommendations.loadFixPromptModelLines).toHaveBeenCalledWith({
		inspectionKind: "performance",
		caseName: "default",
		fixEffort: "medium",
	})
	const { text } = fixPromptExport
	expect(text.startsWith(UNTRUSTED_DATA_PARAGRAPH)).toBe(true)
	expect(text.indexOf("## Issue 1: Every cart line priced alone")).toBeLessThan(
		text.indexOf("## Issue 2: One select per order"),
	)

	// the read asked for the list's statuses within the export's limit, and sent selects alone
	expect(fixPromptFindingsRead.readFixPromptFindings).toHaveBeenCalledWith({
		topicId: "topic-1",
		userId: "member-1",
		statuses: ["open", "reopened"],
		isInspected: false,
		limit: 500,
	})
	expect(stubbedFixPromptRead.sentQueries.every(({ text: queryText }) => queryText.startsWith("select"))).toBe(true)
})

test("a report card row's Fix all exports one subject's inspected open issues in severity order, and an unknown subject gets a 400", async () => {
	// the read asked for the row's subject in severity order, only the findings the latest Inspection read
	const subjectPath =
		"/topics/topic-1/fix-prompt?statuses=reopened,open&subject=databaseQueries&order=severity&isInspected=true"
	expect((await requestFixPrompt("member-1", subjectPath))[0]).toBe(200)
	for (const subject of ["aiCalls", "capacityAndDeploys"]) {
		expect((await requestFixPrompt("member-1", subjectPath.replace("databaseQueries", subject)))[0]).toBe(200)
		expect(fixPromptFindingsRead.readFixPromptFindings).toHaveBeenCalledWith(
			expect.objectContaining({ subject, order: "severity", isInspected: true }),
		)
	}
	expect(fixPromptFindingsRead.readFixPromptFindings).toHaveBeenCalledWith({
		topicId: "topic-1",
		userId: "member-1",
		statuses: ["reopened", "open"],
		subject: "databaseQueries",
		order: "severity",
		isInspected: true,
		limit: 500,
	})

	// a subject or an order the export does not know
	expect((await requestFixPrompt("member-1", "/topics/topic-1/fix-prompt?subject=dropTables"))[0]).toBe(400)
	expect((await requestFixPrompt("member-1", "/topics/topic-1/fix-prompt?order=newest"))[0]).toBe(400)
	expect((await requestFixPrompt("member-1", "/topics/topic-1/fix-prompt?isInspected=yes"))[0]).toBe(400)
})

test("Quality Fix all keeps the most severe issues first and counts a Rule and Sweep pair as one inspected issue", async () => {
	// A Quality Topic uses the same gate and export route even when the caller requests severity order.
	spyOn(accessibleFindings, "loadViewableTopic").mockResolvedValue({
		...INSPECTION_TOPIC,
		inspectionKind: "quality",
	} as typeof topics.$inferSelect)
	spyOn(fixPromptFindingsRead, "readFixPromptFindings").mockResolvedValue([
		{
			finding: { ...FINDING, findingType: "moduleNamingAndComments", title: "Two names for a receipt" },
			fixGuidance: "## Rule\nDefine receipt in AGENTS.md.\n## Sweep\nRename bill in orders.",
			fixSketch: null,
			fixEffort: "medium",
		},
	])

	// Authorization comes before any findings read. The latest selection still applies when the caller omits it.
	const path = `${FIX_PROMPT_EXPORT_PATH}&subject=namingAndComments&order=severity`
	expect((await requestFixPrompt("subscriber-1", path))[0]).toBe(403)
	expect(fixPromptFindingsRead.readFixPromptFindings).not.toHaveBeenCalled()
	const [status, body] = await requestFixPrompt("member-1", path)
	expect(status).toBe(200)
	expect(fixPromptFindingsRead.readFixPromptFindings).toHaveBeenCalledWith({
		topicId: "topic-1",
		userId: "member-1",
		statuses: ["open", "reopened"],
		subject: "namingAndComments",
		order: "list",
		isInspected: true,
		limit: 500,
	})

	// Both sections belong to one issue and the read incurs no writes.
	const result = fixPromptExportResponse.parse(body)
	expect(result.issueCount).toBe(1)
	expect(result.text.match(/Define receipt/g)).toHaveLength(1)
	expect(result.text.match(/Rename bill/g)).toHaveLength(1)
	expect(stubbedFixPromptRead.sentQueries.every(({ text }) => text.startsWith("select"))).toBe(true)
})

test("the export refuses as the read does, and a status the list does not offer gets a 400", async () => {
	expect((await requestFixPrompt("subscriber-1", FIX_PROMPT_EXPORT_PATH))[0]).toBe(403)
	expect(await requestFixPrompt("outsider", FIX_PROMPT_EXPORT_PATH)).toEqual([404, { error: "not found" }])
	expect((await requestFixPrompt("member-1", "/topics/topic-1/fix-prompt?statuses=closed"))[0]).toBe(400)
	const visitorResponse = await new Hono<AppEnv>().route("/", fixPromptRoute).request(FIX_PROMPT_EXPORT_PATH)
	expect(visitorResponse.status).toBe(401)
})

test("Tech Stack Fix all filters before the limit, deduplicates actions and preserves migration approval", async () => {
	spyOn(accessibleFindings, "loadViewableTopic").mockResolvedValue({
		...INSPECTION_TOPIC,
		inspectionKind: "upgrades",
	} as typeof topics.$inferSelect)
	const row = {
		packageName: "page-kit",
		installedPackageVersion: "1.0.0",
		latestStablePackageVersion: "2.0.0",
		targetPackageVersion: "2.0.0",
		packageVersionPublishedAt: "2026-11-11",
		declaringWorkspacePaths: ["."],
		packageCallSites: [],
		packageChangeKinds: ["New features" as const],
		packageChangeReason: "Page export",
		packageChangeSummary: "Add iteration",
		packageEvidenceUrl: "https://www.npmjs.com/package/page-kit",
		packageChangeImpactScore: 2,
		isPackageMigrationPlanRequired: true,
		inspectionFindingId: "finding-2",
	}
	spyOn(inspectionPackageChanges, "readPublishedPackageChangeData").mockResolvedValue({
		fixGuidanceByPackageChangeActionId: {},
		commitSubject: null,
		page: {
			inspectionPackageChanges: [
				{ ...row, packageName: "other", inspectionFindingId: "excluded" },
				row,
				row,
				{ ...row, packageChangeImpactScore: 1, inspectionFindingId: "finding-1" },
			],
			isPackageCoverageIncomplete: false,
		},
	})
	const readFixPromptFindingsSpy = spyOn(fixPromptFindingsRead, "readFixPromptFindings").mockResolvedValue([
		{ finding: FINDING, fixSketch: null, fixEffort: "small" },
		{ finding: { ...FINDING, id: "finding-2", title: "Upgrade pages" }, fixSketch: null, fixEffort: "large" },
	])
	const [status, body] = await requestFixPrompt(
		"member-1",
		FIX_PROMPT_EXPORT_PATH.concat("&packageNameSearch=page&packageChangeFilters=New%20features&isInspected=true"),
	)
	expect(status).toBe(200)
	expect(readFixPromptFindingsSpy).toHaveBeenCalledWith(
		expect.objectContaining({ selectedIds: ["finding-2", "finding-1"], limit: 500 }),
	)
	const result = fixPromptExportResponse.parse(body)
	expect(result.text).toContain("Wait for approval before editing code")
	expect(result.text).toContain("## Issue 1: Upgrade pages")
	expect(fixPromptModelRecommendations.loadFixPromptModelLines).toHaveBeenCalledWith(
		expect.objectContaining({ fixEffort: "large" }),
	)
})

test("one issue keeps separate adoption and migration prompts and counts once in the filtered export", async () => {
	// The published list can lag the newest comparison. Both actions share their issue’s status and anchor.
	spyOn(accessibleFindings, "loadViewableTopic").mockResolvedValue({
		...INSPECTION_TOPIC,
		inspectionKind: "upgrades",
	} as typeof topics.$inferSelect)
	const adoptionId = "a".repeat(64)
	const migrationId = "b".repeat(64)
	const action = {
		packageName: "page-kit",
		installedPackageVersion: "1.0.0",
		latestStablePackageVersion: "2.0.0",
		targetPackageVersion: "1.1.0",
		packageVersionPublishedAt: "2026-11-11",
		declaringWorkspacePaths: ["."],
		packageCallSites: [{ filePath: FINDING.filePath, symbolName: FINDING.symbolName, api: "page", line: 10 }],
		packageChangeKinds: ["New features" as const],
		packageChangeReason: "Export orders",
		packageChangeSummary: "Page iteration",
		packageEvidenceUrl: "https://www.npmjs.com/package/page-kit",
		packageChangeImpactScore: 2,
		isPackageMigrationPlanRequired: false,
		inspectionFindingId: FINDING.id,
		packageChangeActionId: adoptionId,
	}
	const packageMigration = {
		...action,
		migrationEntries: [
			{
				id: "move",
				skillTopicId: "skill",
				skillName: "page-kit",
				packageName: "page-kit",
				installedPackageVersion: "1.0.0",
				registry: "npm",
				commit: "a".repeat(40),
				revision: "new",
				api: "page",
				source: "https://example.org/page-kit",
				range: ">=2.0.0 <3.0.0",
				why: "The export moved.",
				fix: "Change the import.",
				complete: true,
				sites: [{ filePath: "src/secondary.ts", line: 27, api: "page", symbolName: "readOrders" }],
			},
		],
		packageChangeSummary: "Change the export",
		targetPackageVersion: "2.0.0",
		isPackageMigrationPlanRequired: true,
		packageChangeImpactScore: 1,
		packageChangeActionId: migrationId,
		packageChangeKinds: ["New features" as const, "Breaking changes" as const],
	}
	const readPublication = spyOn(inspectionPackageChanges, "readPublishedPackageChangeData").mockResolvedValue({
		page: {
			inspectionPackageChanges: [action, packageMigration, action],
			packageInspectionSnapshot: { commitSha: "1111111", date: "2026-11-11" },
			isPackageCoverageIncomplete: false,
		},
		fixGuidanceByPackageChangeActionId: { [adoptionId]: "Use the page iterator", [migrationId]: "Migrate the export" },
		commitSubject: "Published change",
	})

	// The single read chooses its action’s evidence and effort. A missing or unauthorized action reveals nothing.
	const url = `${FIX_PROMPT_PATH}?packageChangeActionId=`
	expect((await requestFixPrompt("subscriber-1", url + adoptionId))[0]).toBe(403)
	expect(readPublication).not.toHaveBeenCalled()
	expect((await requestFixPrompt("member-1", url + "c".repeat(64)))[0]).toBe(404)
	expect((await requestFixPrompt("member-1", `${url}bad`))[0]).toBe(400)

	// the adoption's own fix, at its published commit and call site, with no migration step
	const [, single] = await requestFixPrompt("member-1", url + adoptionId)
	const prompt = fixPromptResponse.parse(single)
	expect(prompt.commitSha).toBe("1111111")
	expect(prompt.commitSubject).toBe("Published change")

	// each format holds the adoption's fix and link alone
	for (const format of prompt.formats) {
		expect(format.text).toContain("Use the page iterator")
		expect(format.text).toContain("/blob/1111111/src/orders.ts#L10-L10")
		expect(format.text).not.toContain("Migrate the export")
		expect(format.text).not.toContain("Wait for approval")
	}
	// Retain impact order and count a shared issue once, even if the same citation occurs twice.
	const exportPath = `${FIX_PROMPT_EXPORT_PATH}&packageNameSearch=page`
	const [, all] = await requestFixPrompt("member-1", exportPath)
	const combined = fixPromptExportResponse.parse(all)
	expect(combined.issueCount).toBe(1)
	expect(combined.text.match(/Use the page iterator/g)).toHaveLength(1)
	expect(combined.text.indexOf("Use the page iterator")).toBeLessThan(combined.text.indexOf("Migrate the export"))
	expect(combined.text).toContain("Wait for approval")

	// Require both the unfiltered export and the selected migration to carry its own crossed sites.
	const [, unfiltered] = await requestFixPrompt("member-1", FIX_PROMPT_EXPORT_PATH)
	const exportText = fixPromptExportResponse.parse(unfiltered).text
	expect(exportText).toContain("src/secondary.ts:27")
	expect(combined.text).toContain("https://example.org/page-kit")
	expect(combined.text).toContain("src/secondary.ts:27")
	// the Breaking changes filter keeps the migration alone
	const [, filtered] = await requestFixPrompt("member-1", `${exportPath}&packageChangeFilters=Breaking%20changes`)
	const filteredText = fixPromptExportResponse.parse(filtered).text
	expect(filteredText).toContain("Migrate the export")
	expect(filteredText).not.toContain("Use the page iterator")
})
