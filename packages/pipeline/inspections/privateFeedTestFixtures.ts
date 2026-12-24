// a private package feed and one finding about it, as the tests of the server placeholders share them: the feed as its
// package file writes it, as a person reads it and as a model does, and the finding in each place that holds it
import { spyOn } from "bun:test"
import { stubConnectionPool, toNamedRow, toStoredJson, toStoredText } from "@carlnotes/db/connectionPoolStub"
import * as inspectionFieldNotes from "./inspectionFieldNotes"
import * as inspectionStages from "./inspectionStages"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { toPinnedInspection } from "./pinnedInspectionTestFixtures"
import { EMPTY_ARCHITECTURE, type InspectionArchitecture } from "./readInspectionArchitecture"
import { createServerPlaceholders } from "./serverPlaceholders"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the feed's address in each form, and the names that a finding about it stores
const { toServerPlaceholder, realNames } = createServerPlaceholders(PRIVATE_REPOSITORY.githubRepositoryId)
const placeholderAddress = `https://${toServerPlaceholder("private-server", "nuget.acme.example")}/${toServerPlaceholder("path", "v3/index.json")}`
export const PRIVATE_FEED = {
	writtenAddress: "https://feedreader:kettle@nuget.acme.example/v3/index.json",
	realAddress: "https://nuget.acme.example/v3/index.json",
	placeholderAddress,
	serverNames: Object.fromEntries(realNames),
}

// each part of the feed that no model may read, and a placeholder in any letter case, which no person should
export const PRIVATE_FEED_PATTERN = /nuget\.acme|v3\/index|feedreader|kettle/i
export const SERVER_PLACEHOLDER_PATTERN = /(?:private-server|path)-[\da-f]{8}/i

// the finding as the finder reports it
export const FEED_REPORT = {
	filePath: "nuget.config",
	symbolName: "packageSources",
	findingType: "nPlusOneQuery",
	startLine: 2,
	endLine: 4,
	focusLine: 3,
	mechanism: `Each restore asks ${placeholderAddress} for every package.`,
	fix: `Map the acme packages to ${placeholderAddress}.`,
	impact: "high",
	severity: "high",
	isOnHotPath: true,
	subject: "databaseQueries",
	fixEffort: "small",
} as const

// the finding as the checkpoint keeps it, with the real names that only a person reads
export const FEED_FINDING: VerifiedInspectionFinding = {
	...FEED_REPORT,
	fingerprint: "feed",
	fixSketch: `<add key="acme" value="${placeholderAddress}" />`,
	privateServerPlaceholders: PRIVATE_FEED.serverNames,
}

// an architecture whose texts name the feed
export const FEED_ARCHITECTURE: InspectionArchitecture = {
	...EMPTY_ARCHITECTURE,
	components: [{ name: "Restore", role: `reads packages from ${placeholderAddress}`, filePaths: ["nuget.config"] }],
	riskPlaces: [{ path: "nuget.config", description: `${placeholderAddress} has no lock file` }],
}

/**
 * Stubs the connection pool to return the feed's finding from each select of findings, as many times as asked, and the
 * rows that a test gives for every other query. A step that selects the names' column receives the real names.
 */
export function stubFeedFindingRows(
	toRowsOfOtherQueries: (queryText: string) => unknown[][] = () => [],
	findingCount = 1,
): ReturnType<typeof stubConnectionPool> {
	const findingRow = toFeedFindingRow()
	return stubConnectionPool(({ text: queryText }) =>
		queryText.startsWith("select") && queryText.includes('from "inspection_findings"')
			? Array.from({ length: findingCount }, () => toNamedRow(queryText, findingRow))
			: toRowsOfOtherQueries(queryText),
	)
}

/**
 * Stubs the pinned Inspection of the private repository, the architecture in its checkpoint, and a field note that
 * names the feed.
 */
export function stubPinnedFeedInspection(): void {
	spyOn(inspectionStages, "loadPinnedInspection").mockResolvedValue(
		toPinnedInspection({ repository: { ...PRIVATE_REPOSITORY, githubOwner: "acme", githubName: "shop" } }),
	)
	const savedArchitecture = { read: FEED_ARCHITECTURE, dollars: 0, sharedLimitDollars: 2 }
	spyOn(inspectionStages, "toPinnedCheckpointStore").mockReturnValue({
		read: async () => ({ pass: {}, architecture: savedArchitecture, rechecks: null }),
	} as never)

	// one field note, for the script and for the next notes
	const fieldNoteText = `Packages come from ${placeholderAddress}.`
	spyOn(inspectionFieldNotes, "loadInspectionFieldNoteTexts").mockResolvedValue([fieldNoteText])
	spyOn(inspectionFieldNotes, "loadActiveInspectionFieldNotes").mockResolvedValue([
		{ id: "note-1", text: fieldNoteText, correction: null, feedback: [] },
	])
	spyOn(inspectionFieldNotes, "loadRejectedInspectionFieldNoteTexts").mockResolvedValue([])
}

// the finding's stored row by its columns' names in the database, encrypted with the running test's key
function toFeedFindingRow(): Record<string, unknown> {
	return {
		id: "finding-1",
		fingerprint: FEED_FINDING.fingerprint,
		finding_type: FEED_REPORT.findingType,
		subject: FEED_REPORT.subject,
		status: "open",
		impact: FEED_REPORT.impact,
		severity: FEED_REPORT.severity,
		is_not_inspected: false,
		file_path: toStoredText(FEED_REPORT.filePath),
		symbol_name: toStoredText(FEED_REPORT.symbolName),
		start_line: FEED_REPORT.startLine,
		end_line: FEED_REPORT.endLine,
		focus_line: FEED_REPORT.focusLine,
		last_seen_commit_sha: "abc1234",
		last_seen_at: "2026-12-01T00:00:00Z",
		first_inspection_id: "inspection-1",
		last_seen_inspection_id: "inspection-1",
		// the texts, and the names that they need
		title: toStoredText(`Pin ${placeholderAddress}`),
		mechanism: toStoredText(FEED_REPORT.mechanism),
		fix: toStoredText(FEED_REPORT.fix),
		fix_sketch: toStoredText(FEED_FINDING.fixSketch),
		fix_guidance: toStoredText(`Name ${placeholderAddress} in packageSourceMapping.`),
		fix_effort: FEED_REPORT.fixEffort,
		private_server_placeholders: toStoredJson(PRIVATE_FEED.serverNames),
	}
}
