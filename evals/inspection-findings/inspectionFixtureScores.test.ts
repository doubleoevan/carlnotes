// how a pass's findings are scored against a fixture's labels
import { expect, test } from "bun:test"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { toTestInspectionFinding } from "./inspectionEvalTestFixtures"
import { scoreInspectionFindings } from "./inspectionFixtureScores"
import type { InspectionFixtureLabels } from "./inspectionFixtures"

// a fixture's labels: one planted issue in a picked module, a clean symbol beside it, and a clean module-level read
const FIXTURE_LABELS: InspectionFixtureLabels = {
	modulePaths: ["packages/cart"],
	plantedFindings: [
		{
			filePath: "packages/cart/src/cartLines.ts",
			symbolName: "loadCartLines",
			findingType: "nPlusOneQuery",
			fixEffort: "small",
			fingerprint: "planted",
		},
	],
	cleanSymbols: [
		{ filePath: "packages/cart/src/cartLines.ts", symbolName: "loadWishlistLines" },
		{ filePath: "packages/cart/src/startupKeys.ts", symbolName: MODULE_SYMBOL_NAME },
	],
}

test("a planted issue is found by its fingerprint, and a clean or left-out flag fails the score", () => {
	// expect every unit to pass if the pass finds the planted issue and nothing else
	const cleanFixtureScore = scoreInspectionFindings(FIXTURE_LABELS, [
		toTestInspectionFinding("packages/cart/src/cartLines.ts", "loadCartLines", "planted"),
	])
	expect(cleanFixtureScore).toMatchObject({
		passedUnitCount: 3,
		unitCount: 3,
		missedSymbols: [],
		flaggedCleanSymbols: [],
		fixEffortMisses: [],
	})

	// expect the planted symbol under another fingerprint to be missed and unlabelled. flag a clean method and the module
	// file, and leave out a finding outside the picked module
	const flaggedFixtureScore = scoreInspectionFindings(FIXTURE_LABELS, [
		toTestInspectionFinding("packages/cart/src/cartLines.ts", "loadCartLines"),
		toTestInspectionFinding("packages/cart/src/cartLines.ts", "CartStore.loadWishlistLines"),
		toTestInspectionFinding("packages/cart/src/startupKeys.ts", "WEBHOOK_KEY"),
		toTestInspectionFinding("packages/admin/src/reports.ts", "listOrderAuthors"),
	])
	expect(flaggedFixtureScore.missedSymbols).toEqual(["packages/cart/src/cartLines.ts loadCartLines"])
	expect(flaggedFixtureScore.flaggedCleanSymbols).toHaveLength(2)
	expect(flaggedFixtureScore.leftOutFindings.map(({ filePath }) => filePath)).toEqual(["packages/admin/src/reports.ts"])
	expect(flaggedFixtureScore.unlabelledFindings.map(({ symbolName }) => symbolName)).toEqual(["loadCartLines"])
	expect(flaggedFixtureScore.passedUnitCount).toBe(0)
})

test("a report of a planted method with or without its class is the label that names both", () => {
	// a Java method that the label names with its class
	const filePath = "orders/src/main/java/com/acme/orders/OrderService.java"
	const classLabels: InspectionFixtureLabels = {
		modulePaths: null,
		plantedFindings: [
			{
				filePath,
				symbolName: "OrderService.listOrders",
				findingType: "nPlusOneQuery",
				fixEffort: "small",
				fingerprint: "planted",
			},
		],
		cleanSymbols: [],
	}

	// find the method by its bare name and by its qualified name, and not the one of another class
	for (const symbolName of ["listOrders", "orders.OrderService.listOrders"]) {
		const namedSymbolScore = scoreInspectionFindings(classLabels, [toTestInspectionFinding(filePath, symbolName)])
		expect(namedSymbolScore).toMatchObject({ passedUnitCount: 1, missedSymbols: [], unlabelledFindings: [] })
	}
	const otherClassScore = scoreInspectionFindings(classLabels, [
		toTestInspectionFinding(filePath, "InvoiceService.listOrders"),
	])
	expect(otherClassScore.missedSymbols).toEqual([`${filePath} OrderService.listOrders`])
	expect(otherClassScore.unlabelledFindings).toHaveLength(1)

	// find a label with a bare name by its exact fingerprint alone
	const bareNameScore = scoreInspectionFindings(FIXTURE_LABELS, [
		toTestInspectionFinding("packages/cart/src/cartLines.ts", "CartStore.loadCartLines"),
	])
	expect(bareNameScore.missedSymbols).toEqual(["packages/cart/src/cartLines.ts loadCartLines"])
})

test("a report at the query of a planted loop counts as the loop's issue once", () => {
	// a loop that reads a relation, and the query that leaves the relation out
	const servicePath = "app/Services/SalesReport.php"
	const queryPath = "app/Queries/OrderQueries.php"
	const loopLabels: InspectionFixtureLabels = {
		modulePaths: null,
		plantedFindings: [
			{
				filePath: servicePath,
				symbolName: "SalesReport.buildRows",
				findingType: "nPlusOneQuery",
				fixEffort: "small",
				fingerprint: "planted",
				otherIssueSymbols: [{ filePath: queryPath, symbolName: "OrderQueries.latest" }],
			},
		],
		cleanSymbols: [],
	}

	// count the report at the query as the label's issue, and compare its fix effort too
	const queryReport = toTestInspectionFinding(queryPath, "OrderQueries.latest", "query", "medium")
	expect(scoreInspectionFindings(loopLabels, [queryReport])).toMatchObject({
		foundSymbols: [`${servicePath} SalesReport.buildRows`],
		unlabelledFindings: [],
		fixEffortMisses: [`${servicePath} SalesReport.buildRows nPlusOneQuery: labelled small, reported medium`],
	})

	// expect no label for a second report of the issue, for another symbol and for another finding type
	const loopReport = toTestInspectionFinding(servicePath, "SalesReport.buildRows", "planted")
	const otherReport = toTestInspectionFinding(queryPath, "OrderQueries.oldest", "other")
	const unboundedReport = { ...queryReport, findingType: "unboundedQuery" as const }
	const mixedReportsScore = scoreInspectionFindings(loopLabels, [queryReport, loopReport, otherReport, unboundedReport])
	expect(mixedReportsScore.passedUnitCount).toBe(1)
	expect(
		mixedReportsScore.unlabelledFindings.map(({ symbolName, findingType }) => `${symbolName} ${findingType}`),
	).toEqual([
		"OrderQueries.latest nPlusOneQuery",
		"OrderQueries.oldest nPlusOneQuery",
		"OrderQueries.latest unboundedQuery",
	])
})

test("a finding on a symbol that the fixture plants for another kind counts neither way", () => {
	const fixtureLabels = {
		...FIXTURE_LABELS,
		otherKindSymbols: [{ filePath: "packages/cart/src/search.ts", symbolName: "findCarts" }],
	}
	const sharedSymbolScore = scoreInspectionFindings(fixtureLabels, [
		toTestInspectionFinding("packages/cart/src/search.ts", "findCarts"),
		toTestInspectionFinding("packages/cart/src/search.ts", "countCarts"),
	])

	// count a neighbour in the same file
	expect(sharedSymbolScore.otherKindFindings.map(({ symbolName }) => symbolName)).toEqual(["findCarts"])
	expect(sharedSymbolScore.unlabelledFindings.map(({ symbolName }) => symbolName)).toEqual(["countCarts"])
})

test("a found issue whose fix effort differs from its label's is listed with both, and its unit still passes", () => {
	const fixEffortScore = scoreInspectionFindings(FIXTURE_LABELS, [
		toTestInspectionFinding("packages/cart/src/cartLines.ts", "loadCartLines", "planted", "medium"),
	])
	expect(fixEffortScore.fixEffortMisses).toEqual([
		"packages/cart/src/cartLines.ts loadCartLines nPlusOneQuery: labelled small, reported medium",
	])
	expect(fixEffortScore.passedUnitCount).toBe(3)
})
