// the leads that a small read asks again in the fixture pairs of every language. a pair is one repository before and
// after an edit. every file has a lead here, so a question that the edit changes shows in whichever file it stands
import { afterEach, expect, mock, test } from "bun:test"
import { FINDING_TYPE_SUBJECTS, type InspectionFindingType } from "@carlnotes/contracts/inspectionKinds"
import { enclosingSymbol, type InspectionFileNote } from "@carlnotes/pipeline/inspections/inspectionFileNotes"
import type { InspectionSourceRead } from "@carlnotes/pipeline/inspections/inspectionSourceRead"
import { type LeadRun, runLeadPass } from "@carlnotes/pipeline/inspections/leadPassTestFixtures"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import { type InspectionFixtureLabels, loadNamedFixture } from "./inspectionFixtures"
import { pairedSnapshots } from "./pairedSnapshots"

// the finding type of the lead in every file. its judge may see the whole repository or most of it
const EVERY_FILE_FINDING_TYPES = {
	performance: "synchronousIoOnHotPath",
	security: "hardcodedSecret",
	quality: "moduleNamingAndComments",
} as const

type RepositoryPair = {
	inspectionKind: keyof typeof EVERY_FILE_FINDING_TYPES
	before: Map<string, string>
	after: Map<string, string>
	selectedPaths: string[]
	plantedFindings?: InspectionFixtureLabels["plantedFindings"]
}
type SmallReadStart = Pick<Parameters<typeof runLeadPass>[0], "earlierRun" | "selectedPaths">

const JAVA_FOLDER = "api/src/main/java/com/example/fulfillment"
const KOTLIN_FOLDER = "worker/src/main/kotlin/com/example/fulfillment/worker"

afterEach(() => {
	mock.restore()
})

test.each<[string, string[]]>([
	["orders-api", []],
	["shop-monorepo", ["packages/catalog/src/db.ts"]],
	["model-calls", ["src/provider.js"]],
	["worker-deploys", ["src/isolated.js", "src/jobs.js", "src/release.yaml", "src/render.js"]],
	["quality-store", []],
	["security-portal", ["worker/main.py"]],
	["inventory-service", ["app/db.py"]],
	["order-fulfillment", [`${JAVA_FOLDER}/domain/Order.java`, `${KOTLIN_FOLDER}/packing/PackingListBuilder.kt`]],
	["parcel-tracker", ["api/src/quotes.rs", "store/src/lib.rs", "store/src/rates.rs"]],
	[
		"recipe-marketplace",
		["app/Facades/Reviews.php", "app/Http/Controllers/SalesReportController.php", "app/Models/Review.php"],
	],
	[
		"clinic-scheduling",
		["src/ClinicScheduling.Api/Controllers/ExportsController.cs", "src/ClinicScheduling.Domain/Billing/Invoice.cs"],
	],
	["bike-rental", ["app/controllers/tours_controller.rb", "app/models/rating.rb", "app/models/tour.rb"]],
	["event-tickets", ["pages/venues.vue"]],
	["library-loans", ["src/routes/+page.svelte"]],
	["harbor-orders", ["CargoRecords/Sources/CargoRecords/Record.swift", "Sources/Harbor/Orders.swift"]],
])("a small read of %s asks again in the edited file and in %j", async (fixtureName, unchangedPaths) => {
	const { snapshotFiles: after, labels } = await loadNamedFixture(fixtureName)
	const { inspectionKind = "performance", plantedFindings } = labels
	const { predecessor: before, decision, changedPath } = await fixtureReadPlan(fixtureName, after, inspectionKind)
	const selectedPaths = decision.paths
	const pathsAskedAgain = await listPathsAskedAgain({ inspectionKind, before, after, selectedPaths, plantedFindings })
	expect(pathsAskedAgain).toEqual([changedPath, ...unchangedPaths].sort())
})

test("a small read asks again about an unchanged model call and an unchanged worker once their settings change", async () => {
	const { before, after, decision } = await pairedSnapshots()
	const selectedPaths = decision.paths
	expect(await listPathsAskedAgain({ inspectionKind: "performance", before, after, selectedPaths })).toEqual([
		"chat/call.ts",
		"chat/proxy.yaml",
		"jobs/start.js",
		"jobs/worker.yaml",
		"pricing/db.ts",
		"pricing/ledger.ts",
		"pricing/pricing.ts",
		"pricing/routes.ts",
	])
})

// run the small read of a pair, and return the files that it asks about again
async function listPathsAskedAgain(repositoryPair: RepositoryPair): Promise<string[]> {
	// read the repository in full before the edit, and both ways after it
	const { before, after, selectedPaths } = repositoryPair
	const earlierRun = await readRevision(repositoryPair, before)
	const smallRun = await readRevision(repositoryPair, after, { earlierRun, selectedPaths })
	const fullRun = await readRevision(repositoryPair, after)

	// require that the last question about each file is the one that a full read asks after the edit
	const lastQuestions = new Map([...earlierRun.questions, ...smallRun.questions])
	const outdatedQuestions = [...fullRun.questions].filter(
		([filePath, questions]) => !Bun.deepEquals(lastQuestions.get(filePath), questions),
	)
	expect(outdatedQuestions.map(([filePath]) => filePath)).toEqual([])
	return [...smallRun.questions.keys()].sort()
}

// run the lead pass over one revision of a pair, in full unless it starts with an earlier run
async function readRevision(
	{ inspectionKind, plantedFindings }: RepositoryPair,
	files: Map<string, string>,
	smallReadStart?: SmallReadStart,
): Promise<LeadRun> {
	const sourceRead = await readSnapshotSource({ snapshotFiles: files, inspectionKind })
	const frozenRead = toFrozenRead({ inspectionKind, plantedFindings, sourceRead })
	return await runLeadPass({ inspectionKind, files, sourceRead, frozenRead, ...smallReadStart })
}

// write the notes of each file: one lead at its first line, and one at each planted finding
function toFrozenRead({
	inspectionKind,
	plantedFindings = [],
	sourceRead,
}: Pick<RepositoryPair, "inspectionKind" | "plantedFindings"> & { sourceRead: InspectionSourceRead }): Map<
	string,
	InspectionFileNote
> {
	return new Map(
		sourceRead.map.files.map((mapFile) => {
			const toLead = (findingType: InspectionFindingType, line: number): InspectionFileNote["leads"][number] => ({
				kind: inspectionKind,
				findingType,
				subject: FINDING_TYPE_SUBJECTS[findingType],
				line,
				symbol: enclosingSymbol(mapFile, line),
				strength: "strong",
				reason: "Planted",
			})
			// place a planted finding at its line, or else at its declaration
			const plantedLeads = plantedFindings
				.filter(({ filePath }) => filePath === mapFile.path)
				.map(({ findingType, focusLine, symbolName }) => {
					const declaration = mapFile.symbols.find(({ name }) => name === symbolName)
					return toLead(findingType, focusLine ?? declaration?.line ?? 1)
				})
			return [
				mapFile.path,
				{ facts: [], leads: [toLead(EVERY_FILE_FINDING_TYPES[inspectionKind], 1), ...plantedLeads] },
			]
		}),
	)
}
