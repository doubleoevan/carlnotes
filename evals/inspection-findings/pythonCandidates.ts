import type { InspectionFixture } from "./inspectionFixtures"
import { checkLabelledCandidates, type ExpectedCandidate } from "./labelledCandidates"

const expectedCandidatesByFindingType = new Map<string, ExpectedCandidate>([
	["nPlusOneQuery", ["databaseQueries", "loopQuery", 15]],
	["unboundedQuery", ["databaseQueries", "unboundedRead", 14]],
	["unboundedFanOut", ["concurrencyAndJobs", "unboundedRead", 24]],
	["synchronousIoOnHotPath", ["hotPathIo", "blockingRequest", 20]],
])

/** Check planted operations and clean controls before the first model dispatch. */
export async function checkInventoryCandidates(fixture: InspectionFixture): Promise<void> {
	await checkLabelledCandidates(fixture, {
		shortFixtureName: "inventory",
		cleanSymbolCount: 3,
		expectedCandidates: expectedCandidatesByFindingType,
	})
}
