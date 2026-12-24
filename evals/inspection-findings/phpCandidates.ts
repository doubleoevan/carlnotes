import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionFixture } from "./inspectionFixtures"
import { checkLabelledCandidates, type ExpectedCandidate } from "./labelledCandidates"
import { checkSecurityAndQualityCandidates, replaceFiles } from "./securityAndQualityCandidates"

// the candidate of each planted Performance label by the symbol that the label names. a template has no symbols
const EXPECTED_CANDIDATES = new Map<string, ExpectedCandidate>([
	["SalesReport.buildSalesRows", ["databaseQueries", "loopQuery", 24]],
	["KitchenBoard.buildOrderRows", ["databaseQueries", "loopQuery", 21]],
	["OrderResource.toArray", ["databaseQueries", "loopQuery", 19]],
	[MODULE_SYMBOL_NAME, ["databaseQueries", "loopQuery", 5]],
	["ReviewDigest.countStars", ["databaseQueries", "unboundedRead", 20]],
	["OrderExport.writePaidOrders", ["databaseQueries", "unboundedRead", 21]],
	["IngredientPrices.refreshSuppliers", ["concurrencyAndJobs", "unboundedRead", 22]],
	["OrderPageController.ship", ["hotPathIo", "blockingRequest", 28]],
	["CurrencyController.show", ["hotPathIo", "blockingRequest", 14]],
])

// every static candidate of the two kinds that no paid suite grades. a Security sink takes a value that can change. the
// literal address, command and query, the path built from a number and the escaped output beside the sinks have none
const EXPECTED_CANDIDATE_TEXTS = {
	security: [
		"app/Jobs/CheckWebhook.php:18 requestUrl",
		"app/Jobs/ResizePhoto.php:24 fileSystemPath",
		"app/Jobs/ResizePhoto.php:28 shellCommand",
		"app/Services/RecipeSearch.php:15 rawQuery",
		"resources/views/recipes/show.blade.php:5 rawHtml",
	],
	quality: ["app/Services/PayoutCalculator.php:15 functionStructure"],
}

/**
 * Checks that the recipe fixture has every planted candidate and no candidate on a control, with no model call.
 */
export async function checkRecipeCandidates(
	recipeFixture: InspectionFixture,
	// a changed file replaces the fixture's file of the same path, so a test can show what the check refuses
	changedFiles: Map<string, string> = new Map(),
): Promise<void> {
	await checkLabelledCandidates(
		{ labels: recipeFixture.labels, snapshotFiles: replaceFiles(recipeFixture.snapshotFiles, changedFiles) },
		{ shortFixtureName: "recipe", cleanSymbolCount: 9, expectedCandidates: EXPECTED_CANDIDATES },
	)

	// check the two kinds that have no labels
	await checkSecurityAndQualityCandidates({
		fixtureName: "recipe-marketplace",
		shortFixtureName: "recipe",
		expectedCandidateTexts: EXPECTED_CANDIDATE_TEXTS,
		changedFiles,
	})
}
