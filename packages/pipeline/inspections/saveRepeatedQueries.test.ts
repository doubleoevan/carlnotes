import { expect, test } from "bun:test"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { toReport } from "./inspectionFindingChangeTestFixtures"
import { readSymbolLines, toSymbolLinesHash } from "./inspectionFindingFingerprint"
import { toStoredInspectionFinding } from "./inspectionRecheckTestFixtures"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"
import { toTestCheckpointStore } from "./repositoryReaderTestFixtures"
import { saveRepeatedQueries } from "./saveRepeatedQueries"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// a query and two pages that call the function around it
const SNAPSHOT_FILES = new Map([
	["src/teams.ts", "export async function loadTeams() {\n\treturn db.select().from(teams)\n}"],
	["src/home.ts", 'import { loadTeams } from "./teams"\nexport async function readHome() {\n\treturn loadTeams()\n}'],
	["src/menu.ts", 'import { loadTeams } from "./teams"\nexport async function readMenu() {\n\treturn loadTeams()\n}'],
])
const QUERY_SITE = { path: "src/teams.ts", line: 2 }
const QUERY = toStoredQueryFinding(QUERY_SITE.path, "loadTeams", QUERY_SITE.line)
const HOME = toStoredQueryFinding("src/home.ts", "readHome", 3)

test("a stored finding and a new report that repeat a stored query are saved with its fingerprint", async () => {
	const menuReport = toReport(toStoredQueryFinding("src/menu.ts", "readMenu", 3))
	expect(await readSavedQueries([QUERY, HOME], [menuReport])).toEqual({
		[HOME.fingerprint]: QUERY.fingerprint,
		[menuReport.fingerprint]: QUERY.fingerprint,
	})
})

test("a report that repeats a dismissed query is saved, even if the pass reports the caller alone", async () => {
	const homeReport = toReport(HOME)
	expect(await readSavedQueries([{ ...QUERY, status: "dismissed" }], [homeReport])).toEqual({
		[homeReport.fingerprint]: QUERY.fingerprint,
	})
})

test("a stored finding stays out if its lines changed or its file is gone since an Inspection saw it", async () => {
	const menuFinding = toStoredQueryFinding("src/menu.ts", "readMenu", 3)
	const staleFindings = [
		{ ...menuFinding, symbolLinesHash: "of other code" },
		// a row that was written without a snapshot has the hash of an empty text
		{ ...menuFinding, filePath: "src/gone.ts", symbolLinesHash: toLinesHash("", menuFinding) },
	]
	for (const staleFinding of staleFindings) {
		expect(await readSavedQueries([QUERY, HOME, staleFinding])).toEqual({ [HOME.fingerprint]: QUERY.fingerprint })
	}
})

test("a Topic with one query finding reads no source", async () => {
	expect(await readSavedQueries([QUERY])).toBeUndefined()
})

// what the step saves on the checkpoint for the stored findings and the reports of the pass
async function readSavedQueries(
	storedFindings: RecheckableInspectionFinding[],
	reports: VerifiedInspectionFinding[] = [],
): Promise<Record<string, string> | undefined> {
	const checkpointStore = await toTestCheckpointStore({
		pass: { ...toFreshInspectionFindingPass(100), findings: reports },
	})
	await saveRepeatedQueries({
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries: [],
		storedFindings,
		checkpointStore,
		reservedCents: 0,
	})
	return (await checkpointStore.read())?.repeatedQueries
}

// a stored finding at a line of the snapshot that cites the query
function toStoredQueryFinding(filePath: string, symbolName: string, focusLine: number): RecheckableInspectionFinding {
	const symbolRange = { symbolName, startLine: focusLine, endLine: focusLine }
	return toStoredInspectionFinding(symbolName, {
		...symbolRange,
		filePath,
		focusLine,
		findingType: "unboundedQuery",
		qualityEvidence: { sites: [{ path: filePath, line: focusLine }, QUERY_SITE] },
		symbolLinesHash: toLinesHash(SNAPSHOT_FILES.get(filePath) ?? "", symbolRange),
	})
}

function toLinesHash(
	fileText: string,
	symbolRange: Pick<RecheckableInspectionFinding, "symbolName" | "startLine" | "endLine">,
): string {
	return toSymbolLinesHash(readSymbolLines({ fileText, ...symbolRange }))
}
