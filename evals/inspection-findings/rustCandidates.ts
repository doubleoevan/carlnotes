import { readQualityInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/qualityReader"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { readSecurityInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/securityReader"
import { type InspectionFixture, loadNamedFixture } from "./inspectionFixtures"
import { checkLabelledCandidates, type ExpectedCandidate } from "./labelledCandidates"

// the candidate of each planted Performance finding type in the parcel fixture
const expectedCandidatesByFindingType = new Map<string, ExpectedCandidate>([
	["nPlusOneQuery", ["databaseQueries", "loopQuery", 29]],
	["unboundedQuery", ["databaseQueries", "unboundedRead", 19]],
	["unboundedFanOut", ["concurrencyAndJobs", "unboundedRead", 21]],
	["synchronousIoOnHotPath", ["hotPathIo", "blockingRequest", 30]],
])

// every static candidate of the two kinds that no paid suite grades, as the path, the line and the check.
// a Security sink takes a changing value. the literal path, page, query and address beside the sinks have no candidate
const EXPECTED_CANDIDATE_TEXTS = {
	security: [
		"api/src/forms.rs:18 fileSystemPath",
		"api/src/labels.rs:40 fileSystemPath",
		"api/src/pages.rs:28 rawHtml",
		"api/src/webhooks.rs:39 requestUrl",
		"store/src/parcels/search.rs:25 rawQuery",
		"worker/src/refresh.rs:12 requestUrl",
	],
	quality: [
		"store/src/depots.rs:18 unusedExport",
		"worker/Cargo.toml:9 declaredDependency",
		"worker/src/legacy_rates.rs:1 noStaticCallers",
		"worker/src/legacy_rates.rs:22 functionStructure",
	],
}

// the static checks of the two kinds, each run in its child process as an Inspection runs them
const CANDIDATE_READERS = {
	security: readSecurityInspectionFindingCandidates,
	quality: readQualityInspectionFindingCandidates,
}

/**
 * Checks the parcel fixture's static evidence before the first model dispatch: each planted Performance operation and
 * each clean control against the labels, then every Security sink and every Quality lead. A changed file replaces the
 * fixture's file of the same path, which shows what the check refuses.
 */
export async function checkParcelCandidates(
	fixture: InspectionFixture,
	changedFiles: Map<string, string> = new Map(),
): Promise<void> {
	await checkLabelledCandidates(
		{ labels: fixture.labels, snapshotFiles: replaceFiles(fixture.snapshotFiles, changedFiles) },
		{ shortFixtureName: "parcel", cleanSymbolCount: 4, expectedCandidates: expectedCandidatesByFindingType },
	)

	// read the Security and Quality selections of the fixture. each kind keeps the test code that Performance drops
	for (const inspectionKind of ["security", "quality"] as const) {
		const inspectionKindFixture = await loadNamedFixture("parcel-tracker", inspectionKind)
		const snapshotFiles = replaceFiles(inspectionKindFixture.snapshotFiles, changedFiles)
		const sourceRead = await readSnapshotSource({ snapshotFiles, inspectionKind })

		// write each candidate as one line
		const staticCandidates = await CANDIDATE_READERS[inspectionKind](snapshotFiles, sourceRead)
		const staticCandidateTexts = staticCandidates
			.map(({ path, line, checkName }) => `${path}:${line} ${checkName}`)
			.sort()

		// require the planted candidates and no other
		if (staticCandidateTexts.join("\n") !== EXPECTED_CANDIDATE_TEXTS[inspectionKind].join("\n")) {
			throw new Error(`Unexpected parcel ${inspectionKind} candidates: ${staticCandidateTexts.join(", ")}`)
		}
	}
}

// the files with each changed file in place of the file of the same path. a changed file of another path is left out
function replaceFiles(snapshotFiles: Map<string, string>, changedFiles: Map<string, string>): Map<string, string> {
	return new Map([...snapshotFiles].map(([path, fileText]) => [path, changedFiles.get(path) ?? fileText]))
}
