// the recipe fixture's unpaid check. the planted candidates of Performance, Security and Quality hold with no request,
// and a planted line or a control that changes fails the check before any model call
import { expect, test } from "bun:test"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import { listChangedPaths, refuseRequests } from "./inspectionEvalTestFixtures"
import { loadNamedFixture } from "./inspectionFixtures"
import { checkRecipeCandidates } from "./phpCandidates"

// the class that the facade calls
const REVIEW_DIGEST_PATH = "app/Evaluation/ReviewDigest.php"

type CheckChangedFileOptions = { filePath: string; originalText: string; changedText: string }

async function checkChangedFile({ filePath, originalText, changedText }: CheckChangedFileOptions): Promise<void> {
	// require the text that the test changes
	const recipeFixture = await loadNamedFixture("recipe-marketplace")
	const fileText = recipeFixture.snapshotFiles.get(filePath) ?? ""
	expect(fileText).toContain(originalText)

	// run the check with that one file changed
	await checkRecipeCandidates(recipeFixture, new Map([[filePath, fileText.replace(originalText, changedText)]]))
}

test("the recipe fixture holds every planted candidate and no candidate on a control", async () => {
	const fetchSpy = refuseRequests()
	const recipeFixture = await loadNamedFixture("recipe-marketplace")
	await checkRecipeCandidates(recipeFixture)
	expect(fetchSpy).not.toHaveBeenCalled()

	// expect a planted query in the evaluation folder, which is the app's own code
	expect(recipeFixture.labels.plantedFindings.map(({ filePath }) => filePath)).toContain(REVIEW_DIGEST_PATH)
})

test("a planted relation that its query loads fails the recipe check", async () => {
	refuseRequests()
	const loadedRowsCheck = checkChangedFile({
		filePath: "app/Queries/OrderQueries.php",
		originalText: "Order::query()",
		changedText: "Order::with('bundle')",
	})
	await expect(loadedRowsCheck).rejects.toThrow("Missing recipe candidate for nPlusOneQuery in SalesReport")

	// load the relation in the controller that the Blade page reads
	const loadedPageCheck = checkChangedFile({
		filePath: "app/Http/Controllers/RecipePageController.php",
		originalText: "Recipe::latest()",
		changedText: "Recipe::with('cook')->latest()",
	})
	await expect(loadedPageCheck).rejects.toThrow("Missing recipe candidate for nPlusOneQuery in <module>")

	// load the relation in the controller that the API resource reads
	const loadedResourceCheck = checkChangedFile({
		filePath: "app/Http/Controllers/Api/OrderController.php",
		originalText: "->latest('id')",
		changedText: "->with('cook')->latest('id')",
	})
	await expect(loadedResourceCheck).rejects.toThrow("Missing recipe candidate for nPlusOneQuery in OrderResource")
})

test("a resource that reads its relation through whenLoaded stays clear if the query no longer loads it", async () => {
	refuseRequests()
	await checkChangedFile({
		filePath: "app/Http/Controllers/Api/BundleController.php",
		originalText: "Bundle::with('cook')->",
		changedText: "Bundle::query()->",
	})
})

test("a Performance control that gains a candidate fails the recipe check", async () => {
	// load neither the bundle nor the cook in the page's controller
	refuseRequests()
	const lazyPageCheck = checkChangedFile({
		filePath: "app/Http/Controllers/OrderPageController.php",
		originalText: "->with(['cook', 'bundle'])",
		changedText: "",
	})
	await expect(lazyPageCheck).rejects.toThrow("Unexpected recipe candidate at <module>")

	// remove the limit of the pool's requests
	const unlimitedPoolCheck = checkChangedFile({
		filePath: "app/Services/IngredientPrices.php",
		originalText: "            concurrency: self::PRIORITY_CONCURRENCY,\n",
		changedText: "",
	})
	await expect(unlimitedPoolCheck).rejects.toThrow(
		"Unexpected recipe candidate at IngredientPrices.refreshPrioritySuppliers",
	)
})

test("a request that a job sends is a control only while the job is queued", async () => {
	refuseRequests()
	const jobWithoutQueueCheck = checkChangedFile({
		filePath: "app/Jobs/NotifyKitchen.php",
		originalText: "class NotifyKitchen implements ShouldQueue",
		changedText: "class NotifyKitchen",
	})
	await expect(jobWithoutQueueCheck).rejects.toThrow("Unexpected recipe candidate at NotifyKitchen.handle")
})

test("a Security control or a Quality lead that changes fails the recipe check", async () => {
	refuseRequests()
	const changingAddressCheck = checkChangedFile({
		filePath: "app/Jobs/CheckWebhook.php",
		originalText: "'https://status.example.com/ping'",
		changedText: "$this->url",
	})
	await expect(changingAddressCheck).rejects.toThrow("Unexpected recipe security candidates")

	// remove one condition of the method, so that it nests one level less
	const flatterMethodCheck = checkChangedFile({
		filePath: "app/Services/PayoutCalculator.php",
		originalText: "if (! $isRefunded) {",
		changedText: "{",
	})
	await expect(flatterMethodCheck).rejects.toThrow("Unexpected recipe quality candidates")
})

test("the recipe pair reads the changed class, its import, its facade and the controller behind that", async () => {
	refuseRequests()
	const recipeFixture = await loadNamedFixture("recipe-marketplace")
	const { decision: readDecision, predecessor: predecessorFiles } = await fixtureReadPlan(
		"recipe-marketplace",
		recipeFixture.snapshotFiles,
		"performance",
	)
	// leave out the route behind the controller, because no question about it shows the class
	expect(readDecision.mode).toBe("incremental")
	expect(readDecision.paths.toSorted()).toEqual([
		REVIEW_DIGEST_PATH,
		"app/Facades/Reviews.php",
		"app/Http/Controllers/SalesReportController.php",
		"app/Models/Review.php",
	])

	// expect the two revisions to differ in the class behind the facade alone, and only the changed read to plant its
	// candidate
	expect(listChangedPaths(recipeFixture.snapshotFiles, predecessorFiles)).toEqual([REVIEW_DIGEST_PATH])
	const predecessorCheck = checkRecipeCandidates({ ...recipeFixture, snapshotFiles: predecessorFiles })
	await expect(predecessorCheck).rejects.toThrow("Missing recipe candidate for unboundedQuery in ReviewDigest")
})
