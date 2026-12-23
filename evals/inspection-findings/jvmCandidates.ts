import type { InspectionFixture } from "./inspectionFixtures"
import { checkLabelledCandidates, type ExpectedCandidate } from "./labelledCandidates"
import { checkSecurityAndQualityCandidates, replaceFiles } from "./securityAndQualityCandidates"

// the source folders of the fixture's Java module and of its Kotlin module
const JAVA_FOLDER = "api/src/main/java/com/example/fulfillment"
const KOTLIN_FOLDER = "worker/src/main/kotlin/com/example/fulfillment/worker"

// the candidate of each planted Performance finding type in each language of the order fixture
const EXPECTED_CANDIDATES_BY_LANGUAGE = [
	{
		languageName: "Java",
		sourceFolder: JAVA_FOLDER,
		expectedCandidates: new Map<string, ExpectedCandidate>([
			["nPlusOneQuery", ["databaseQueries", "loopQuery", 26]],
			["unboundedQuery", ["databaseQueries", "unboundedRead", 24]],
			["unboundedFanOut", ["concurrencyAndJobs", "unboundedRead", 31]],
			["synchronousIoOnHotPath", ["hotPathIo", "blockingRequest", 30]],
		]),
	},
	{
		languageName: "Kotlin",
		sourceFolder: KOTLIN_FOLDER,
		expectedCandidates: new Map<string, ExpectedCandidate>([
			["nPlusOneQuery", ["databaseQueries", "loopQuery", 20]],
			["unboundedQuery", ["databaseQueries", "unboundedRead", 12]],
			["unboundedFanOut", ["concurrencyAndJobs", "unboundedRead", 16]],
			["synchronousIoOnHotPath", ["hotPathIo", "blockingRequest", 24]],
		]),
	},
]

// every static candidate of the two kinds that no paid suite grades. a Security sink takes a changing value. the
// literal path, address, command and query beside the sinks have no candidate
const EXPECTED_CANDIDATE_TEXTS = {
	security: [
		`${JAVA_FOLDER}/adapter/in/web/OrderDocumentController.java:37 fileSystemPath`,
		`${JAVA_FOLDER}/adapter/in/web/OrderDocumentController.java:44 fileSystemPath`,
		`${JAVA_FOLDER}/adapter/out/persistence/OrderSearchAdapter.java:24 rawQuery`,
		`${KOTLIN_FOLDER}/packing/LabelPrinter.kt:16 shellCommand`,
		`${KOTLIN_FOLDER}/tracking/TrackingController.kt:37 fileSystemPath`,
		`${KOTLIN_FOLDER}/webhooks/WebhookController.kt:24 requestUrl`,
	],
	quality: [
		`${JAVA_FOLDER}/application/LegacyRatePicker.java:14 functionStructure`,
		`${KOTLIN_FOLDER}/packing/labelPaper.kt:9 functionStructure`,
	],
}

/**
 * Checks that the order fixture has every planted candidate and no candidate on a control, with no model call.
 */
export async function checkOrderCandidates(
	{ labels: fixtureLabels, snapshotFiles }: InspectionFixture,
	// a changed file replaces the fixture's file of the same path, so a test can show what the check refuses
	changedFiles: Map<string, string> = new Map(),
): Promise<void> {
	for (const { languageName, sourceFolder, expectedCandidates } of EXPECTED_CANDIDATES_BY_LANGUAGE) {
		// keep the labels of the language's own module. each language plants every finding type once
		const isLanguageLabel = ({ filePath }: { filePath: string }): boolean => filePath.startsWith(`${sourceFolder}/`)
		const languageLabels = {
			...fixtureLabels,
			plantedFindings: fixtureLabels.plantedFindings.filter(isLanguageLabel),
			cleanSymbols: fixtureLabels.cleanSymbols.filter(isLanguageLabel),
		}
		await checkLabelledCandidates(
			{ labels: languageLabels, snapshotFiles: replaceFiles(snapshotFiles, changedFiles) },
			{ shortFixtureName: `order ${languageName}`, cleanSymbolCount: 4, expectedCandidates },
		)
	}

	// check the two kinds that have no labels
	await checkSecurityAndQualityCandidates({
		fixtureName: "order-fulfillment",
		shortFixtureName: "order",
		expectedCandidateTexts: EXPECTED_CANDIDATE_TEXTS,
		changedFiles,
	})
}
