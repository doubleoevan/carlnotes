import type { AssembleFixPromptOptions } from "./assembleFixPrompt"

// a finding in a function, with a title and a sketch
export const OPTIONS: AssembleFixPromptOptions = {
	finding: {
		findingType: "nPlusOneQuery",
		title: "One select per order",
		mechanism: "Each order on the page loads its customer with its own select.",
		fix: "Load every customer of the page in one select.",
		impact: "high",
		filePath: "src/orders.ts",
		symbolName: "OrderService.listOrders",
		startLine: 40,
		endLine: 60,
		permalink: "https://github.com/acme/shop/blob/1f9e8d7/src/orders.ts#L45-L59",
		lastSeenCommitSha: "1f9e8d7",
	},
	fixSketch: "const customers = await loadCustomers(customerIds)",
	shape: "measureFirst",
}

// the measureFirst steps, in their order
export const MEASURE_FIRST_STEP_LINES = [
	"1. Check that the issue still holds: The code may have changed since the issue's commit, and its lines may have moved. Find the issue's code as it is now, and if what goes wrong no longer happens there, say so and stop.",
	"2. Capture the baseline before any change: Seed a local fixture at a size that shows the cost: ten times the page or batch size, or the size the fix names. Then record the rows read, the queries, the bytes, and the time. Production numbers are optional context and never a reason to stop.",
	"3. Make the change: Apply the fix as the smallest change that removes that cost, and keep what users see the same. If the fix calls for a contract change, such as a cursor, a page field, a background job, a migration, or an index, make it and carry it through every caller on web, mobile, and MCP.",
	"4. Measure again: Repeat the same measurement on the same fixture, and run the tests that cover the change.",
	"5. Report the difference: Report the rows read, the queries, the bytes, and the time before and after, the tests you ran, and anything you could not check.",
]

// a Security injection, and a committed secret whose stored words hold only the redacted value
export const INJECTION_OPTIONS: AssembleFixPromptOptions = {
	finding: {
		...OPTIONS.finding,
		findingType: "queryInjection",
		title: "Search joins the request into SQL",
		mechanism: "searchOrders joins the q parameter into the query text, and no binding or allowlist stops it.",
		fix: "Pass q as a bound parameter.",
	},
	fixSketch: 'await db.query("select * from orders where name = $1", [q])',
	shape: "testFirst",
}
export const SECRET_OPTIONS: AssembleFixPromptOptions = {
	finding: {
		...OPTIONS.finding,
		findingType: "hardcodedSecret",
		title: "A payment key is committed",
		filePath: "billing/paymentClient.ts",
		symbolName: "PAYMENT_API_KEY",
		mechanism: "PAYMENT_API_KEY holds a live payment key, ••••9f3a, in the source.",
		fix: "Read the key from the environment.",
	},
	fixSketch: "const PAYMENT_API_KEY = readPaymentKey()",
	shape: "testFirst",
}

// the testFirst steps, in their order
export const TEST_FIRST_STEP_LINES = [
	"1. Check that the weakness still holds: The code may have changed since the issue's commit, and its lines may have moved. Find the named code as it is now, and if the weakness no longer holds there, say so and stop.",
	"2. Write a test that shows the weakness: Use the smallest input that makes the unsafe behavior visible in a test, and confirm the test fails.",
	"3. Make the fix: Make the smallest change that closes the weakness and keeps the intended behavior.",
	"4. Show the test passes: Run the new test and the affected tests, and confirm they pass.",
	"5. Report: List the test, the change, the results and anything you could not check.",
]
