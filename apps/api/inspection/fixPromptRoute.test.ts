// the Fix Prompt routes over a stubbed pool and stubbed finding reads: a member reads each format assembled from the
// finding with nothing written, the export of the list's statuses, the access check and the gate, a missing finding, a
// status the list does not offer, and a visitor
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { fixPromptExportResponse, fixPromptResponse } from "@carlnotes/contracts/fixPrompts"
import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import * as dbAuthorization from "@carlnotes/db/authorization"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import * as fixPromptModelRecommendations from "@carlnotes/db/fixPromptModelRecommendations"
import type { topics } from "@carlnotes/db/schema/topics"
import { Hono } from "hono"
import type { AppEnv } from "../currentUser"
import { toSignedInApp } from "../testSession"
import * as accessibleFindings from "../topic/accessibleFindings"
import { PRIVATE_TRACKING_LINE, UNTRUSTED_DATA_PARAGRAPH } from "./assembleFixPrompt"
import * as fixPromptFindingsRead from "./fixPromptFindingsRead"
import { fixPromptRoute } from "./fixPromptRoute"
import * as inspectionFindingsRead from "./inspectionFindingsRead"
import * as inspectionPackageChanges from "./inspectionPackageChanges"

// the commit of the Inspection that last saw the finding, and its subject
const LAST_SEEN_COMMIT_SHA = "1f9e8d7c6b5a"
const LAST_SEEN_COMMIT_SUBJECT = "Load the cart once"

// the finding as the page read returns it
const FINDING: InspectionFinding = {
	id: "finding-1",
	findingType: "nPlusOneQuery",
	filePath: "src/orders.ts",
	symbolName: "OrderService.listOrders",
	startLine: 40,
	endLine: 60,
	focusLine: 52,
	mechanism: "Each order on the page loads its customer with its own select.",
	fix: "Load every customer of the page in one select.",
	impact: "high",
	status: "open",
	issueDismissalReason: null,
	note: null,
	isNotInspected: false,
	isNew: false,
	lastSeenCommitSha: LAST_SEEN_COMMIT_SHA,
	lastSeenCommitSubject: LAST_SEEN_COMMIT_SUBJECT,
	lastSeenAt: "2026-12-01T00:00:00.000Z",
	permalink: "https://github.com/acme/shop/blob/1f9e8d7c6b5a/src/orders.ts#L40-L60",
	title: "One select per order",
}

// the model line the table holds
const MODEL_LINE = { codingAgent: "Claude Code", modelName: "Fable 5.2", modelEffortName: "high", note: null }

// a public inspection Topic, which a user named outsider may not view
const INSPECTION_TOPIC = { id: "topic-1", ownerId: "owner-1", visibility: "public", inspectionKind: "performance" }

// the path of the read, and of the export of the open and reopened issues
const FIX_PROMPT_PATH = "/topics/topic-1/inspection-findings/finding-1/fix-prompt"
const FIX_PROMPT_EXPORT_PATH = "/topics/topic-1/fix-prompt?statuses=open,reopened"

// the finding the read returns, null for none, and the queries the pool was sent
let finding: InspectionFinding | null
let sentQueries: SentQuery[]

// a finding with a fix sketch, a member who may read Fix Prompts, and the model line
beforeEach(() => {
	finding = FINDING
	const fixSketchRow = [toStoredText("const customers = await loadCustomers(customerIds)"), "small", null]
	sentQueries = stubConnectionPool(({ text }) => (text.startsWith('select "fix_sketch"') ? [fixSketchRow] : []))

	// the Topic, which an outsider may not view, and the gate, which only the member passes
	spyOn(accessibleFindings, "loadViewableTopic").mockImplementation(async (userId) =>
		userId === "outsider" ? null : (INSPECTION_TOPIC as typeof topics.$inferSelect),
	)
	spyOn(dbAuthorization, "isAllowed").mockImplementation(
		async (userId, capability) => userId === "member-1" && capability === "fixPrompt:read",
	)

	// the finding reads and the model lines
	spyOn(inspectionFindingsRead, "readInspectionFinding").mockImplementation(async () => finding)
	spyOn(fixPromptFindingsRead, "readFixPromptFindings").mockResolvedValue([
		{ finding: FINDING, fixSketch: "const customers = await loadCustomers(customerIds)", fixEffort: "small" },
		{
			finding: { ...FINDING, id: "finding-2", title: "Every cart line priced alone", fix: "Batch cart pricing." },
			fixSketch: null,
			fixEffort: "medium",
		},
	])
	spyOn(fixPromptModelRecommendations, "loadFixPromptModelLines").mockResolvedValue([MODEL_LINE])
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a read of the Fix Prompt, or of another path, as a user, and its status and body
async function requestFixPrompt(userId: string, path = FIX_PROMPT_PATH): Promise<[number, unknown]> {
	const response = await toSignedInApp(fixPromptRoute, userId).request(path)
	return [response.status, await response.json()]
}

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

	// each format opens with the untrusted data paragraph and holds the finding's words, its link, and its sketch
	for (const { text } of fixPrompt.formats) {
		expect(text.startsWith(UNTRUSTED_DATA_PARAGRAPH)).toBe(true)
		for (const findingText of [FINDING.mechanism, FINDING.fix, FINDING.permalink, LAST_SEEN_COMMIT_SHA]) {
			expect(text).toContain(findingText)
		}
		expect(text).toContain("```typescript\nconst customers = await loadCustomers(customerIds)\n```")
	}

	// the read sent selects alone
	expect(sentQueries.every(({ text }) => text.startsWith("select"))).toBe(true)
})

test("a member of no team the Topic belongs to gets a 403, and an outsider gets a 404", async () => {
	expect((await requestFixPrompt("subscriber-1"))[0]).toBe(403)
	expect(await requestFixPrompt("outsider")).toEqual([404, { error: "not found" }])
})

test("a finding the Topic does not hold gets a 404", async () => {
	finding = null
	expect(await requestFixPrompt("member-1")).toEqual([404, { error: "not found" }])
})

test("a visitor is refused before any read", async () => {
	const response = await new Hono<AppEnv>().route("/", fixPromptRoute).request(FIX_PROMPT_PATH)
	expect(response.status).toBe(401)
	expect(sentQueries).toEqual([])
})

test("a member reads the export of the list's statuses as one agent prompt in the read's order with its hardest issue's lines", async () => {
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
	expect(text.indexOf("## Issue 1: One select per order")).toBeLessThan(
		text.indexOf("## Issue 2: Every cart line priced alone"),
	)

	// the read asked for the list's statuses within the export's limit, and sent selects alone
	expect(fixPromptFindingsRead.readFixPromptFindings).toHaveBeenCalledWith({
		topicId: "topic-1",
		userId: "member-1",
		statuses: ["open", "reopened"],
		isInspected: false,
		limit: 500,
	})
	expect(sentQueries.every(({ text: queryText }) => queryText.startsWith("select"))).toBe(true)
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
	expect(sentQueries.every(({ text }) => text.startsWith("select"))).toBe(true)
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

	// the Breaking changes filter keeps the migration alone
	const [, filtered] = await requestFixPrompt("member-1", `${exportPath}&packageChangeFilters=Breaking%20changes`)
	const filteredText = fixPromptExportResponse.parse(filtered).text
	expect(filteredText).toContain("Migrate the export")
	expect(filteredText).not.toContain("Use the page iterator")
})

// a Security Topic's ranked Access control issues, the first exposed, as the Fix Prompt read returns them
const SECURITY_FINDINGS: InspectionFinding[] = [
	{
		...FINDING,
		id: "finding-7",
		findingType: "insecureDirectObjectReference",
		title: "Any account's invoice by its id",
		mechanism: "getInvoice returns the invoice its id names, and no check ties it to the session's account.",
		fix: "Read the invoice by its id and the session's account.",
	},
	{
		...FINDING,
		id: "finding-3",
		findingType: "missingAuthorization",
		title: "The user export has no admin check",
		mechanism: "exportAllUsers returns every user, and no role check guards the route.",
		fix: "Require the admin role on the route.",
	},
]

// the Claude Code line Security's rows hold
const SECURITY_MODEL_LINE = { codingAgent: "Claude Code", modelName: "Opus 5.5", modelEffortName: "high", note: null }

// a Security Topic, its Fix Prompt reads, its model line, and a spy on every outbound request
function stubSecurityTopic(): ReturnType<typeof spyOn> {
	spyOn(accessibleFindings, "loadViewableTopic").mockResolvedValue({
		...INSPECTION_TOPIC,
		visibility: "invite",
		inspectionKind: "security",
	} as typeof topics.$inferSelect)
	spyOn(fixPromptFindingsRead, "readFixPromptFindings").mockResolvedValue(
		SECURITY_FINDINGS.map((securityFinding) => ({ finding: securityFinding, fixSketch: null, fixEffort: "medium" })),
	)
	spyOn(fixPromptModelRecommendations, "loadFixPromptModelLines").mockResolvedValue([SECURITY_MODEL_LINE])
	return spyOn(globalThis, "fetch")
}

test("Security Fix all exports one subject's ranked inspected issues once each, test first, with no model call", async () => {
	// a subject row's Fix all reads the ranked order of the latest read's open issues within the limit
	const fetchSpy = stubSecurityTopic()
	const fixPromptExportPath = `${FIX_PROMPT_EXPORT_PATH}&subject=accessControl&order=severity&isInspected=true`
	const [status, body] = await requestFixPrompt("member-1", fixPromptExportPath)
	expect(status).toBe(200)
	expect(fixPromptFindingsRead.readFixPromptFindings).toHaveBeenCalledWith({
		topicId: "topic-1",
		userId: "member-1",
		statuses: ["open", "reopened"],
		subject: "accessControl",
		order: "list",
		isInspected: true,
		limit: 500,
	})

	// each issue once in the ranked order, under the test-first steps, with Security's Claude Code line
	const { issueCount, text, modelLines } = fixPromptExportResponse.parse(body)
	expect(issueCount).toBe(2)
	expect(text.indexOf("## Issue 1: Any account")).toBeLessThan(text.indexOf("## Issue 2: The user export"))
	expect(text.match(/Write a test that shows the weakness/g)).toHaveLength(1)
	expect(modelLines).toEqual([SECURITY_MODEL_LINE])
	expect(fixPromptModelRecommendations.loadFixPromptModelLines).toHaveBeenCalledWith({
		inspectionKind: "security",
		caseName: "default",
		fixEffort: "medium",
	})

	// the export sent selects alone and no outbound request, so no model call, GitHub read, or charge
	expect(sentQueries.every(({ text: queryText }) => queryText.startsWith("select"))).toBe(true)
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("a Security Fix Prompt's GitHub issue says to track it privately, and its read makes no model call", async () => {
	// the read of a Security finding with Security's Claude Code line
	const fetchSpy = stubSecurityTopic()
	finding = SECURITY_FINDINGS[0] ?? null
	const [status, body] = await requestFixPrompt("member-1")
	expect(status).toBe(200)
	const { formats, modelLines } = fixPromptResponse.parse(body)
	expect(modelLines).toEqual([SECURITY_MODEL_LINE])

	// the GitHub issue opens with the private tracking line, and the agent prompt gives the test-first steps
	const issueText = formats.find(({ format }) => format === "githubIssue")?.text ?? ""
	expect(issueText.startsWith(`${UNTRUSTED_DATA_PARAGRAPH}\n\n${PRIVATE_TRACKING_LINE}\n\n`)).toBe(true)
	const agentText = formats.find(({ format }) => format === "agentPrompt")?.text ?? ""
	expect(agentText).toContain("2. Write a test that shows the weakness")

	// the read sent selects alone and no outbound request
	expect(sentQueries.every(({ text }) => text.startsWith("select"))).toBe(true)
	expect(fetchSpy).not.toHaveBeenCalled()
})
