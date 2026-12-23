// the order fixture's unpaid check. the planted candidates of Performance, Security and Quality hold in Java and in
// Kotlin with no request, and a planted line or a control that changes fails the check before any model call
import { expect, test } from "bun:test"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import { refuseRequests } from "./inspectionEvalTestFixtures"
import { loadNamedFixture } from "./inspectionFixtures"
import { checkOrderCandidates } from "./jvmCandidates"

// the source folders of the two modules and the files that a test changes
const JAVA_FOLDER = "api/src/main/java/com/example/fulfillment"
const KOTLIN_FOLDER = "worker/src/main/kotlin/com/example/fulfillment/worker"
const PACKING_REPOSITORY_PATH = `${JAVA_FOLDER}/adapter/out/persistence/PackingOrderRepository.java`
const PACKING_LIST_BUILDER_PATH = `${KOTLIN_FOLDER}/packing/PackingListBuilder.kt`

type CheckChangedFileOptions = { filePath: string; originalText: string; changedText: string }

async function checkChangedFile({ filePath, originalText, changedText }: CheckChangedFileOptions): Promise<void> {
	// require the text that the test changes
	const fixture = await loadNamedFixture("order-fulfillment")
	const fileText = fixture.snapshotFiles.get(filePath) ?? ""
	expect(fileText).toContain(originalText)

	// run the check with that one file changed
	await checkOrderCandidates(fixture, new Map([[filePath, fileText.replace(originalText, changedText)]]))
}

test("the order fixture holds every planted candidate and no candidate on a control", async () => {
	const fetchSpy = refuseRequests()
	const fixture = await loadNamedFixture("order-fulfillment")
	await checkOrderCandidates(fixture)
	expect(fetchSpy).not.toHaveBeenCalled()

	// the planted Java query sits below an `out` folder, which a build output folder is called too
	const plantedPaths = fixture.labels.plantedFindings.map(({ filePath }) => filePath)
	expect(plantedPaths).toContain(`${JAVA_FOLDER}/adapter/out/persistence/OrderExportAdapter.java`)
})

test("a planted Java or Kotlin line that changes fails the order check", async () => {
	refuseRequests()
	const movedLoopCheck = checkChangedFile({
		filePath: `${JAVA_FOLDER}/application/DispatchReportService.java`,
		originalText: "        List<DispatchRow> rows = new ArrayList<>();\n        for (Order order : orders)",
		changedText: "\n        List<DispatchRow> rows = new ArrayList<>();\n        for (Order order : orders)",
	})
	await expect(movedLoopCheck).rejects.toThrow("Missing order Java candidate for nPlusOneQuery")

	// a query that fetches the products with the orders plants no loop query
	const fetchedLinesCheck = checkChangedFile({
		filePath: PACKING_LIST_BUILDER_PATH,
		originalText: "packingOrderRepository.findForPacking(orderIds)",
		changedText: "orderRepository.findWithLines(orderIds)",
	})
	await expect(fetchedLinesCheck).rejects.toThrow("Missing order Kotlin candidate for nPlusOneQuery")
})

test("a Performance control that gains a candidate fails the order check", async () => {
	refuseRequests()
	const unboundedPoolCheck = checkChangedFile({
		filePath: `${JAVA_FOLDER}/application/CarrierRateService.java`,
		originalText: "Executors.newFixedThreadPool(EXPRESS_CONCURRENCY)",
		changedText: "Executors.newCachedThreadPool()",
	})
	await expect(unboundedPoolCheck).rejects.toThrow(
		"Unexpected order Java candidate at CarrierRateService.refreshExpressRates",
	)

	// a write on the event loop's own thread
	const blockingWriteCheck = checkChangedFile({
		filePath: `${KOTLIN_FOLDER}/tracking/TrackingController.kt`,
		originalText: "        withContext(Dispatchers.IO) {\n            Files.write",
		changedText: "        run {\n            Files.write",
	})
	await expect(blockingWriteCheck).rejects.toThrow(
		"Unexpected order Kotlin candidate at TrackingController.storeDeliveryPhoto",
	)
})

test("a Security control or a Quality lead that changes fails the order check", async () => {
	refuseRequests()
	const changingAddressCheck = checkChangedFile({
		filePath: `${KOTLIN_FOLDER}/webhooks/WebhookController.kt`,
		originalText: '.uri("https://status.carriers.example.com/summary")',
		changedText: '.uri(System.getenv("CARRIER_STATUS_URL"))',
	})
	await expect(changingAddressCheck).rejects.toThrow("Unexpected order security candidates")

	// a method with one condition less nests one level less
	const flatterMethodCheck = checkChangedFile({
		filePath: `${JAVA_FOLDER}/application/LegacyRatePicker.java`,
		originalText: 'if (isExpress == rates.carrierCode().endsWith("-express")) {',
		changedText: "{",
	})
	await expect(flatterMethodCheck).rejects.toThrow("Unexpected order quality candidates")
})

test("the order pair reads the changed Java repository, its entity and its Kotlin callers", async () => {
	refuseRequests()
	const fixture = await loadNamedFixture("order-fulfillment")
	const { decision: readDecision, predecessor: predecessorFiles } = await fixtureReadPlan(
		"order-fulfillment",
		fixture.snapshotFiles,
		"performance",
	)
	expect(readDecision.mode).toBe("incremental")
	expect(readDecision.paths.toSorted()).toEqual([
		PACKING_REPOSITORY_PATH,
		`${JAVA_FOLDER}/domain/Order.java`,
		`${KOTLIN_FOLDER}/packing/PackingController.kt`,
		PACKING_LIST_BUILDER_PATH,
	])

	// the two revisions differ in the repository alone. the changed query plants the loop query of its Kotlin caller
	const changedPaths = [...fixture.snapshotFiles].filter(([path, fileText]) => predecessorFiles.get(path) !== fileText)
	expect(changedPaths.map(([path]) => path)).toEqual([PACKING_REPOSITORY_PATH])
	const predecessorCheck = checkOrderCandidates({ ...fixture, snapshotFiles: predecessorFiles })
	await expect(predecessorCheck).rejects.toThrow("Missing order Kotlin candidate for nPlusOneQuery")
})
