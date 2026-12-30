// Hold the release plans and price their suites from recorded costs.
import { Database } from "bun:sqlite"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import type { FixtureReport } from "./evaluateInspectionFixture"
import { GO_FIXTURE_NAMES, PERFORMANCE_CONTROL_FIXTURE_NAMES } from "./inspectionFixtures"
import type { runTechStackEval } from "./techStackEval"

export type InspectionReadMode = "incremental" | "full"
export type TechStackReport = Awaited<ReturnType<typeof runTechStackEval>>["report"]
export type ReleaseSuiteResult = FixtureReport | TechStackReport
type FixtureCostReference = { fixtureName: string; receiptCount?: number; receiptDollars: number; setupDollars: number }
export type ReleaseSuite = { fixtureName: string; mode: InspectionReadMode; estimate: number; key: string }
// the plans in the order that a rehearsal prints them. each plan of another language runs its own suites, then the Python
// plan's suites
export const RELEASE_PLAN_NAMES = [
	"python-release",
	"rust-release",
	"jvm-release",
	"php-release",
	"csharp-release",
	"ruby-release",
	"swift-release",
	"component-release",
] as const
export type ReleasePlanName = (typeof RELEASE_PLAN_NAMES)[number]
export const pairedFixtureNames = [
	"inventory-service",
	"orders-api",
	"shop-monorepo",
	...PERFORMANCE_CONTROL_FIXTURE_NAMES,
	"quality-store",
	"security-portal",
	"tech-stack",
]
// Score each language's own suites separately from the Python plan's 39 planted issues and 97 labels.
export const RUST_SUITES: [fixtureName: string, readMode: InspectionReadMode][] = [
	["parcel-tracker", "full"],
	["tech-stack-rust", "full"],
	["parcel-tracker", "incremental"],
]
export const JVM_SUITES: typeof RUST_SUITES = [
	["order-fulfillment", "full"],
	["tech-stack-jvm", "full"],
	["order-fulfillment", "incremental"],
]
export const COMPONENT_SUITES: typeof RUST_SUITES = [
	["event-tickets", "full"],
	["library-loans", "full"],
	["event-tickets", "incremental"],
]
export const PHP_SUITES: typeof RUST_SUITES = [
	["recipe-marketplace", "full"],
	["tech-stack-php", "full"],
	["recipe-marketplace", "incremental"],
]
export const CSHARP_SUITES: typeof RUST_SUITES = [
	["clinic-scheduling", "full"],
	["tech-stack-dotnet", "full"],
	["clinic-scheduling", "incremental"],
]
export const SWIFT_SUITES: typeof RUST_SUITES = [
	["harbor-orders", "full"],
	["tech-stack-swift", "full"],
	["harbor-orders", "incremental"],
]
export const RUBY_SUITES: typeof RUST_SUITES = [
	["bike-rental", "full"],
	["tech-stack-ruby", "full"],
	["bike-rental", "incremental"],
]
// the fixture whose recorded cost prices a newer suite until the newer suite has a recorded cost of its own, by the
// newer suite's key. the trees of the parcel, order, recipe, clinic and bike fixtures are at least three times the
// inventory fixture's, so each of their suites takes the costliest Performance record of its read mode
export const PRICE_REFERENCE_NAMES: Record<string, string> = {
	"full/event-tickets": "freight-gateway/performance",
	"full/library-loans": "freight-gateway/performance",
	"incremental/event-tickets": "model-calls",
	"full/tech-stack-python": "tech-stack",
	"full/tech-stack-rust": "tech-stack",
	"full/tech-stack-jvm": "tech-stack",
	"full/tech-stack-php": "tech-stack",
	"full/tech-stack-dotnet": "tech-stack",
	"full/tech-stack-ruby": "tech-stack",
	"full/parcel-tracker": "freight-gateway/performance",
	"incremental/parcel-tracker": "model-calls",
	"full/order-fulfillment": "freight-gateway/performance",
	"incremental/order-fulfillment": "model-calls",
	"full/recipe-marketplace": "freight-gateway/performance",
	"incremental/recipe-marketplace": "model-calls",
	"full/clinic-scheduling": "freight-gateway/performance",
	"incremental/clinic-scheduling": "model-calls",
	"full/harbor-orders": "freight-gateway/performance",
	"incremental/harbor-orders": "model-calls",
	"full/tech-stack-swift": "tech-stack",
	"full/bike-rental": "freight-gateway/performance",
	"incremental/bike-rental": "model-calls",
}
// how many of the latest settled charges give the mean price of one call
export const RECENT_CHARGE_COUNT = 200

/**
 * Returns the key that names a suite in a plan, a checkpoint and the price references.
 */
export function toSuiteKey(fixtureName: string, readMode: InspectionReadMode): string {
	return `${readMode}/${fixtureName}`
}

/**
 * Prices a plan's suites in run order from each fixture's recorded cost, or its reference fixture's, and the mean
 * price of one call.
 */
export function priceSuites(
	fullCostReferences: FixtureCostReference[],
	incrementalCostReferences: FixtureCostReference[],
	meanCallPrice: number,
	planName: ReleasePlanName = "python-release",
): ReleaseSuite[] {
	function toReleaseSuite(fixtureName: string, readMode: InspectionReadMode): ReleaseSuite {
		// Use a fixture's own recorded cost, or its reference fixture's until it has one.
		const suiteKey = toSuiteKey(fixtureName, readMode)
		const costReferences = readMode === "full" ? fullCostReferences : incrementalCostReferences
		const costReference = [fixtureName, PRICE_REFERENCE_NAMES[suiteKey]]
			.map((referenceName) => costReferences.find((pricedFixture) => pricedFixture.fixtureName === referenceName))
			.find(Boolean)
		// Refuse to price a suite that has no recorded cost, or any suite if no charge has settled.
		if (!costReference || !(meanCallPrice > 0)) {
			throw new Error(`Missing fixture prices for ${fixtureName}`)
		}
		return { fixtureName, mode: readMode, key: suiteKey, estimate: estimateCost(costReference, meanCallPrice) }
	}
	// Run each plan’s language-specific suites first.
	const languageSuites = {
		"python-release": [],
		"rust-release": RUST_SUITES,
		"jvm-release": JVM_SUITES,
		"php-release": PHP_SUITES,
		"csharp-release": CSHARP_SUITES,
		"component-release": COMPONENT_SUITES,
		"ruby-release": RUBY_SUITES,
		"swift-release": SWIFT_SUITES,
	}[planName]
	// Give Python the next three reads and reserve the original release bars for their original fixtures.
	return [
		...languageSuites.map(([fixtureName, readMode]) => toReleaseSuite(fixtureName, readMode)),
		toReleaseSuite("inventory-service", "full"),
		toReleaseSuite("tech-stack-python", "full"),
		...pairedFixtureNames.map((fixtureName) => toReleaseSuite(fixtureName, "incremental")),
		...[...pairedFixtureNames.slice(1), ...GO_FIXTURE_NAMES, "tech-stack-go"].map((fixtureName) =>
			toReleaseSuite(fixtureName, "full"),
		),
	]
}

export function estimateCost(costReference: FixtureCostReference, meanCallPrice: number): number {
	// Include the predecessor and use the larger of observed spend and mean receipt price.
	const estimatedDollars =
		Math.max((costReference.receiptCount ?? 2) * meanCallPrice, costReference.receiptDollars) +
		costReference.setupDollars
	if (!Number.isFinite(estimatedDollars) || estimatedDollars <= 0) {
		throw new Error("Missing fixture cost")
	}
	return Math.ceil(estimatedDollars * 100) / 100
}

/**
 * Returns the mean settled charge in dollars, of the latest charges alone if a count is given.
 */
export function readMeanReceiptDollars(spendRecordPath: string, recentChargeCount?: number): number {
	const spendDatabase = new Database(spendRecordPath, { readonly: true })
	try {
		// Read the newest settled charges first. SQLite reads a negative limit as no limit.
		const meanCharge = spendDatabase
			.query<{ price: number }, [number]>(
				"SELECT avg(amount) AS price FROM (SELECT amount FROM charges WHERE pending=0 AND amount>0 ORDER BY rowid DESC LIMIT ?)",
			)
			.get(recentChargeCount ?? -1)
		// Require at least one positive settled charge.
		if (!meanCharge?.price) {
			throw new Error("Missing settled ledger prices")
		}
		return meanCharge.price / 1_000_000
	} finally {
		spendDatabase.close()
	}
}

// the fields of a saved checkpoint that a later run reads
type ReleaseCheckpoint = {
	refused?: boolean
	// the key of the suite that the last stop came before, if the limit stopped the plan and a suite is unfinished
	stoppedBeforeSuiteKey?: string
	inspectionModel?: InspectionModel
	plan?: ReleaseSuite[]
	results?: Record<string, ReleaseSuiteResult>
}

// Read the checkpoint that a run saved beside its spend record, or nothing if no run saved one.
export async function readCheckpoint(progressPath: string): Promise<ReleaseCheckpoint | undefined> {
	const savedProgress = Bun.file(progressPath)
	return (await savedProgress.exists()) ? savedProgress.json() : undefined
}

// the committed results of each read mode, which price a suite that the price history did not finish
const COMMITTED_RESULTS_PATHS: Record<InspectionReadMode, string> = {
	full: "../results/inspection-findings.json",
	incremental: "../results/scoped-reads/inspection-findings-anthropic-premium-incremental.json",
}

/**
 * Reads the reports that are committed for a read mode.
 */
export async function readCommittedReports(readMode: InspectionReadMode): Promise<FixtureCostReference[]> {
	return (await Bun.file(new URL(COMMITTED_RESULTS_PATHS[readMode], import.meta.url)).json()).fixtureReports
}

/**
 * Prices a plan's suites in run order from the price history's finished results and its latest settled charges.
 */
export async function priceReleasePlan(planName: ReleasePlanName, priceHistoryPath: string): Promise<ReleaseSuite[]> {
	// Take a suite's recorded cost from the price history's own checkpoint if that run finished the suite.
	const priceCheckpoint = await readCheckpoint(`${priceHistoryPath}.json`)
	const finishedResults = Object.values(priceCheckpoint?.results ?? {}).filter(
		(suiteResult) => suiteResult.passEnding === "finished",
	)
	// List the finished results first, so that each is found before the committed result of the same fixture.
	const listCostReferences = async (readMode: InspectionReadMode): Promise<FixtureCostReference[]> => [
		...finishedResults.filter((finishedResult) => finishedResult.readMode === readMode),
		...(await readCommittedReports(readMode)),
	]
	return priceSuites(
		await listCostReferences("full"),
		await listCostReferences("incremental"),
		readMeanReceiptDollars(priceHistoryPath, RECENT_CHARGE_COUNT),
		planName,
	)
}

// Give each suite of a plan the estimate that an earlier quote gave the same suite.
export function applyEstimates(releasePlan: ReleaseSuite[], quotedSuites: ReleaseSuite[]): void {
	const estimateBySuiteKey = new Map(quotedSuites.map((quotedSuite) => [quotedSuite.key, quotedSuite.estimate]))
	for (const releaseSuite of releasePlan) {
		releaseSuite.estimate = estimateBySuiteKey.get(releaseSuite.key) ?? releaseSuite.estimate
	}
}
