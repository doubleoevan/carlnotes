import { expect, spyOn, test } from "bun:test"
import type { topics } from "@carlnotes/db/schema/topics"
import * as fixPromptRead from "../inspection/fixPromptRead"
import * as packageChangeReader from "../inspection/inspectionPackageChanges"
import * as accessibleFindings from "../topic/accessibleFindings"
import {
	callTool,
	FORGED_MODULE_PATH,
	INSPECTION_TOPIC,
	setUpInspectionToolTests,
	toFixPrompt,
	toStructured,
} from "./inspectionToolTestFixtures"
import { BOUND_SERVER_TEXT, MCP_PAGE_MAX_CHARS } from "./results"
import { toResultText, USER } from "./toolTestFixtures"

setUpInspectionToolTests()

// model a published list with more than one page and an incomplete upstream read.
function stubPackageChangeList(firstSummary?: string): {
	loadViewableTopicSpy: ReturnType<typeof spyOn<typeof accessibleFindings, "loadViewableTopic">>
	readInspectionPackageChangesSpy: ReturnType<typeof spyOn<typeof packageChangeReader, "readInspectionPackageChanges">>
} {
	const topic = { ...INSPECTION_TOPIC, inspectionKind: "upgrades" } as typeof topics.$inferSelect
	const loadViewableTopicSpy = spyOn(accessibleFindings, "loadViewableTopic").mockResolvedValue(topic)
	const inspectionPackageChanges = Array.from({ length: 12 }, (_, index) => ({
		packageName: "page-kit",
		installedPackageVersion: "1.0.0",
		latestStablePackageVersion: "1.1.0",
		targetPackageVersion: "1.1.0",
		packageVersionPublishedAt: "2026-11-11",
		declaringWorkspacePaths: [FORGED_MODULE_PATH],
		packageCallSites: [],
		packageChangeKinds: ["New features" as const],
		packageChangeReason: "Cited call",
		packageChangeSummary: index === 0 && firstSummary ? firstSummary : `Page option ${index}`,
		packageEvidenceUrl: "https://github.com/fixture/pages/releases/tag/v1.1.0",
		packageRepositoryUrl: "https://github.com/fixture/pages",
		packageChangeImpactScore: 12 - index,
		isPackageMigrationPlanRequired: false,
		inspectionFindingId: `finding-${index}`,
		...(index === 1 ? { ecosystem: "go" as const } : {}),
		...(index === 2 ? { ecosystem: "maven" as const, isDeclaredPackageVersion: true } : {}),
	}))
	const readInspectionPackageChangesSpy = spyOn(packageChangeReader, "readInspectionPackageChanges").mockResolvedValue({
		inspectionPackageChanges,
		isPackageCoverageIncomplete: true,
	})
	return { loadViewableTopicSpy, readInspectionPackageChangesSpy }
}

test("a large first Tech Stack change keeps a bounded page and a usable offset", async () => {
	// Fill the response budget with one change and check the next offset.
	stubPackageChangeList("X".repeat(MCP_PAGE_MAX_CHARS))
	const page = await callTool("read_inspection_upgrades", { topic_id: "topic-1" }, USER)
	expect(toResultText(page).length).toBeLessThanOrEqual(MCP_PAGE_MAX_CHARS)
	expect(toStructured(page).items).toMatchObject([
		expect.objectContaining({ inspectionFindingId: "finding-0", isTruncated: true }),
	])
	expect(toStructured(page).nextOffset).toBe(1)
})

test("Tech Stack pages respect the bound Topic, response budget and current access on every request", async () => {
	// the first page fences each repository string
	const { loadViewableTopicSpy, readInspectionPackageChangesSpy } = stubPackageChangeList()
	const first = await callTool("read_inspection_upgrades", { topic_id: "topic-1", search: "PAGE" }, USER)
	expect(toStructured(first)).toMatchObject({ nextOffset: 10, isPackageCoverageIncomplete: true })
	expect(toStructured(first).items).toHaveLength(10)
	const versionedPackageChanges = toStructured(first).items as {
		ecosystem?: string
		currentPackageVersionLabel: string
	}[]
	expect(versionedPackageChanges.slice(0, 3)).toMatchObject([
		{ currentPackageVersionLabel: "Installed 1.0.0" },
		{ ecosystem: "go", currentPackageVersionLabel: "Installed 1.0.0" },
		{ ecosystem: "maven", currentPackageVersionLabel: "Declared 1.0.0" },
	])
	expect(versionedPackageChanges[0]).not.toHaveProperty("ecosystem")

	// the first package change's name and urls, each fenced
	const [firstPackageChange] = toStructured(first).items as {
		packageName: string
		packageEvidenceUrl: string
		packageRepositoryUrl: string
	}[]
	expect(firstPackageChange?.packageName).toMatch(/^<untrusted-data-[\w-]+>\npage-kit\n/)
	expect(firstPackageChange?.packageRepositoryUrl).toMatch(
		/^<untrusted-data-[\w-]+>\nhttps:\/\/github.com\/fixture\/pages\n/,
	)
	expect(firstPackageChange?.packageEvidenceUrl).toMatch(
		/^<untrusted-data-[\w-]+>\nhttps:\/\/github.com\/fixture\/pages\//,
	)
	expect(toResultText(first).length).toBeLessThanOrEqual(MCP_PAGE_MAX_CHARS)

	// the second page on the bound route, and another Topic there
	const second = await callTool("read_inspection_upgrades", { offset: 10 }, USER, "topic-1")
	expect(toStructured(second).items).toHaveLength(2)
	expect(toStructured(second).nextOffset).toBeNull()
	const mismatch = await callTool("read_inspection_upgrades", { topic_id: "topic-2" }, USER, "topic-1")
	expect(toResultText(mismatch)).toBe(BOUND_SERVER_TEXT)

	// a view revoked since the first page reads nothing
	loadViewableTopicSpy.mockResolvedValue(null)
	const revoked = await callTool("read_inspection_upgrades", { offset: 10 }, USER, "topic-1")
	expect(toResultText(revoked)).not.toContain("page-kit")
	expect(readInspectionPackageChangesSpy).toHaveBeenCalledTimes(2)
})

test("package change Fix Prompts require a current action and visible Topic for both formats", async () => {
	// Authorize both prompt formats for the current finding.
	const { loadViewableTopicSpy } = stubPackageChangeList()
	const readFixPromptSpy = spyOn(fixPromptRead, "readFixPrompt").mockResolvedValue({
		outcome: "returned",
		fixPrompt: toFixPrompt(),
	})
	// Request the same finding in both supported formats.
	for (const format of ["githubIssue", "agentPrompt"]) {
		const fixPromptResult = await callTool(
			"read_upgrade_fix_prompt",
			{ inspection_finding_id: "finding-1", format },
			USER,
			"topic-1",
		)
		expect(toStructured(fixPromptResult).format).toBe(format)
	}
	// Deny a missing finding and revoked access before reading the prompt.
	await callTool("read_upgrade_fix_prompt", { inspection_finding_id: "finding-99" }, USER, "topic-1")
	loadViewableTopicSpy.mockResolvedValue(null)
	await callTool("read_upgrade_fix_prompt", { inspection_finding_id: "finding-1" }, USER)
	expect(readFixPromptSpy).toHaveBeenCalledTimes(2)
})

test("a package change prompt on a shared issue requires the matching action ID", async () => {
	// Set up two different actions on one finding.
	const { readInspectionPackageChangesSpy } = stubPackageChangeList()
	const publication = await packageChangeReader.readInspectionPackageChanges("topic-1")
	const packageChange = publication.inspectionPackageChanges[0]
	if (!packageChange) {
		throw new Error("Missing action")
	}
	// Associate a distinct ID with each action.
	const actionId = "b".repeat(64)
	readInspectionPackageChangesSpy.mockResolvedValue({
		...publication,
		inspectionPackageChanges: [
			{ ...packageChange, packageChangeActionId: "a".repeat(64) },
			{ ...packageChange, packageChangeActionId: actionId },
		],
	})
	const readFixPromptSpy = spyOn(fixPromptRead, "readFixPrompt").mockResolvedValue({
		outcome: "returned",
		fixPrompt: toFixPrompt(),
	})
	// Reject missing and unknown action IDs under both supported spellings.
	const toolArguments = { inspection_finding_id: "finding-0" }
	await callTool("read_upgrade_fix_prompt", toolArguments, USER)
	await callTool("read_upgrade_fix_prompt", { ...toolArguments, package_change_action_id: "c".repeat(64) }, USER)
	await callTool("read_upgrade_fix_prompt", { ...toolArguments, upgrade_action_id: "c".repeat(64) }, USER)
	expect(readFixPromptSpy).not.toHaveBeenCalled()
	// Read the selected action alone.
	await callTool("read_upgrade_fix_prompt", { ...toolArguments, package_change_action_id: actionId }, USER)
	expect(readFixPromptSpy).toHaveBeenCalledWith(
		expect.objectContaining({ inspectionFindingId: "finding-0", packageChangeActionId: actionId }),
	)
})
