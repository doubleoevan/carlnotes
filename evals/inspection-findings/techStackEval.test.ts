import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import * as proxy from "@carlnotes/models/litellmProxy"
import { stubInspectModel, toStubTextTurn } from "@carlnotes/pipeline/inspections/inspectionModelTestStub"
import { UNKNOWN_CLASSES_REASON } from "@carlnotes/pipeline/inspections/phpDependencies"
import { EMPTY_ARCHITECTURE } from "@carlnotes/pipeline/inspections/readInspectionArchitecture"
import { UNLISTED_GEM_REASON } from "@carlnotes/pipeline/inspections/rubyDependencies"
import { UNVERIFIED_CRATE_REASON } from "@carlnotes/pipeline/inspections/rustDependencies"
import * as inspectionEvalSpend from "./inspectionEvalSpend"
import { MODEL_SWITCHES } from "./modelSwitchEval"
import { runTechStackEval } from "./techStackEval"
import { readStackFixture, TECH_STACK_FIXTURES, type TechStackFixtureName } from "./techStackFixtures"

afterEach(() => {
	mock.restore()
})

async function readOffline(
	fixtureName: TechStackFixtureName,
	modelSwitch?: { baselineInspectionModel: InspectionModel; inspectionModel: InspectionModel },
): ReturnType<typeof runTechStackEval> {
	// Keep offline fixture checks out of the ledger and block network requests.
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-opus-5-6")
	spyOn(inspectionEvalSpend, "recordEvalSpend").mockResolvedValue(undefined)
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((() => {
		throw new Error("The eval sent a request")
	}) as never)
	// Verify the runner never leaves the fixture.
	const result = await runTechStackEval(
		modelSwitch?.inspectionModel,
		modelSwitch ? "incremental" : "full",
		fixtureName,
		modelSwitch && { baselineInspectionModel: modelSwitch.baselineInspectionModel },
	)
	expect(fetchSpy).not.toHaveBeenCalled()
	return result
}

// the file, the action, the line and the symbol of each finding, in the report's order
function listReportedActions({
	inspectionFindings,
}: Awaited<ReturnType<typeof readOffline>>["result"]): (string | number | null | undefined)[][] {
	return inspectionFindings.map(({ filePath, findingType, focusLine, symbolName }) => [
		filePath,
		findingType,
		focusLine,
		symbolName,
	])
}

// Return a complete file note for each declaration. Refuse every other request.
function readOnly(request: Record<string, unknown>): ReturnType<typeof toStubTextTurn> {
	const content = (request.messages as { content?: unknown }[])?.[0]?.content
	const data =
		typeof content === "string"
			? content.split("\n").find((line) => line.startsWith('[{"id":') && line.includes('"declarations"'))
			: undefined
	// Refuse any non-discovery call.
	if (!data) {
		return toStubTextTurn("", "refusal")
	}
	// Return no package leads. The manifest and registry checks must stand on their own.
	const files = JSON.parse(data) as { id: number; declarations: number[] }[]
	return toStubTextTurn(
		JSON.stringify(
			files.map(({ id, declarations }) => ({
				id,
				leads: [],
				facts: declarations.map((line) => ({
					line,
					purpose: "Apply a package operation",
					operations: [],
					packages: [],
					flows: [],
				})),
			})),
		),
	)
}

// Refuse ranking alone. The independent architecture read must finish to pass the release gate.
function refuseRankingAlone(): void {
	stubInspectModel(async (modelRequest) => {
		const outputConfig = modelRequest.output_config as
			| { format?: { schema?: { properties?: Record<string, unknown> } } }
			| undefined
		// Identify the architecture schema independently of request order.
		if (outputConfig?.format?.schema?.properties?.components) {
			return toStubTextTurn(JSON.stringify(EMPTY_ARCHITECTURE))
		}
		return readOnly(modelRequest)
	})
}

// Keep every verified package change if the ranking is refused.
test.each<[TechStackFixtureName, number, number]>([
	["tech-stack", 10, 10],
	["tech-stack-go", 7, 6],
	["tech-stack-rust", 3, 4],
	["tech-stack-jvm", 3, 5],
	["tech-stack-php", 3, 5],
	["tech-stack-dotnet", 3, 5],
	["tech-stack-ruby", 2, 5],
	["tech-stack-swift", 3, 1],
])("the %s fixture scores every label with no request", async (fixtureName, plantedCount, cleanCount) => {
	refuseRankingAlone()
	const { report } = await readOffline(fixtureName)
	expect(report).toMatchObject({
		fixtureName,
		found: plantedCount,
		flagged: 0,
		unsupported: 0,
		extra: 0,
		unitCount: plantedCount + cleanCount,
		passedUnitCount: plantedCount + cleanCount,
		passEnding: "finished",
		reportGaps: [],
		isBarMet: true,
	})
})

test.each(MODEL_SWITCHES)(
	"an incremental read after a $baselineInspectionModel baseline finds every package change on $inspectionModel",
	async ({ baselineInspectionModel, inspectionModel }) => {
		refuseRankingAlone()
		const { report } = await readOffline("tech-stack", { baselineInspectionModel, inspectionModel })
		const { planted } = await readStackFixture("tech-stack")
		expect(report).toMatchObject({
			readMode: "incremental",
			passEnding: "finished",
			foundPlantedPaths: planted,
			lostInspectionFindings: [],
		})
	},
)

test("the Rust fixture reports its three actions in order and a gap for the crate that no call could join", async () => {
	refuseRankingAlone()
	const { report, result } = await readOffline("tech-stack-rust")

	// the adoption and the replacement cite their call, and the review cites the declaration of the yanked crate
	expect(listReportedActions(result)).toEqual([
		["tools/src/inventory.rs", "adoptPackageFeature", 4, "fetch"],
		["tools/src/archive.rs", "replacePackage", 4, "write"],
		["tools/Cargo.toml", "reviewPackageChange", 8, "parcel-check"],
	])

	// the code names the parcel-wire crate by the crate's own library name, so no call joins the crate.
	// each crate whose only release is yanked has no stable release
	expect(report.packageCoverageGaps).toEqual([
		{ packageName: "parcel-wire", filePath: "tools/Cargo.toml", packageCoverageReason: UNVERIFIED_CRATE_REASON },
		{ packageName: "parcel-check", packageCoverageReason: "Couldn’t identify a stable release." },
		{ packageName: "parcel-legacy", packageCoverageReason: "Couldn’t identify a stable release." },
	])
})

test("the JVM fixture reports its three actions in order, two in the Maven build and one in the Gradle project", async () => {
	refuseRankingAlone()
	const { report, result } = await readOffline("tech-stack-jvm")

	// the adoption and the review cite their call, and the replacement cites the declaration of the moved artifact
	expect(listReportedActions(result)).toEqual([
		[
			"orders/src/main/java/com/example/stock/orders/OrderReader.java",
			"adoptPackageFeature",
			11,
			"ObjectMapper.readTree",
		],
		["orders/pom.xml", "replacePackage", 29, "mysql:mysql-connector-java"],
		[
			"labels/src/main/kotlin/com/example/stock/labels/LabelClient.kt",
			"reviewPackageChange",
			9,
			"OkHttpClient.newCall",
		],
	])
	expect(report.packageCoverageGaps).toEqual([])
})

test("the PHP fixture reports its three actions in order, two in the app and one in the label project", async () => {
	refuseRankingAlone()
	const { report: techStackReport, result: techStackResult } = await readOffline("tech-stack-php")

	// expect the adoption and the review at their call, and the replacement where the code creates the old class
	expect(listReportedActions(techStackResult)).toEqual([
		["app/Services/SupplierPrices.php", "adoptPackageFeature", 15, "Client::request"],
		["app/Exports/StockSheet.php", "replacePackage", 11, "PHPExcel"],
		["labels/src/LabelFiles.php", "reviewPackageChange", 16, "Filesystem::listContents"],
	])

	// expect no use of the first package, which has a class map and no prefix, or of the other two, which share one
	// prefix
	expect(techStackReport.packageCoverageGaps).toEqual(
		[
			["setasign/fpdf", "composer.json"],
			["example/barcode-writer", "labels/composer.json"],
			["example/barcode-writer-legacy", "labels/composer.json"],
		].map(([packageName, filePath]) => ({
			packageName,
			filePath,
			packageCoverageReason: UNKNOWN_CLASSES_REASON,
		})),
	)
})

test("the .NET fixture reports its three actions in order, two in the depot and one in the mailer", async () => {
	refuseRankingAlone()
	const { report, result } = await readOffline("tech-stack-dotnet")

	// each action cites the first call that it changes
	expect(listReportedActions(result)).toEqual([
		["depot/Imports/SupplierFile.cs", "adoptPackageFeature", 14, "CsvReader.GetRecords"],
		["depot/Queries/StockDatabase.cs", "replacePackage", 9, "SqlConnection"],
		["mailer/DeliveryNotice.cs", "reviewPackageChange", 11, "SmtpClient.ConnectAsync"],
	])
	expect(report.packageCoverageGaps).toEqual([])
})

test("the Ruby fixture reports its two actions in order, one in the app and one in the label project", async () => {
	refuseRankingAlone()
	const { report: techStackReport, result: techStackResult } = await readOffline("tech-stack-ruby")

	// each action cites the call that it changes
	expect(listReportedActions(techStackResult)).toEqual([
		["lib/seed_desk/supplier_prices.rb", "adoptPackageFeature", 6, "Faraday.get"],
		["labels/lib/label_sheet.rb", "reviewPackageChange", 5, "Prawn::Document.generate"],
	])

	// the list of public gems has no example-barcodes, so nothing tells which code uses it
	expect(techStackReport.packageCoverageGaps).toEqual([
		{ packageName: "example-barcodes", filePath: "labels/Gemfile", packageCoverageReason: UNLISTED_GEM_REASON },
	])
})

test("a fixture whose digest differs from the pinned digest is refused before any model call", async () => {
	const modelRequests: unknown[] = []
	stubInspectModel(async (modelRequest) => {
		modelRequests.push(modelRequest)
		return toStubTextTurn("", "refusal")
	})

	// pin another digest, which is what a changed fixture file looks like to the eval
	const pinnedFixture = TECH_STACK_FIXTURES["tech-stack-rust"]
	const reviewedDigest = pinnedFixture.digest
	pinnedFixture.digest = "0".repeat(64)

	// refuse the read and restore the reviewed digest for the other tests
	try {
		await expect(readOffline("tech-stack-rust")).rejects.toThrow("Tech Stack fixture changed")
	} finally {
		pinnedFixture.digest = reviewedDigest
	}
	expect(modelRequests).toEqual([])
})

test("a refused architecture read keeps all Tech Stack labels and fails the incomplete attempt", async () => {
	stubInspectModel(async (request) => readOnly(request))
	// Distinguish an intact set of findings from a finished read.
	const { report } = await readOffline("tech-stack")
	expect(report.passedUnitCount).toBe(report.unitCount)
	expect(report.passEnding).toBe("partial")
	expect(report.reportGaps).toEqual([{ reason: "architecture" }])
	expect(report.isBarMet).toBe(false)
})

test("withhold a Tech Stack grade when the registry succeeded but a file note is missing", async () => {
	stubInspectModel(async (request) => {
		const output = request.output_config as
			| { format?: { schema?: { properties?: { components?: unknown } } } }
			| undefined
		// Succeed only on the independent architecture step.
		if (output?.format?.schema?.properties?.components) {
			return toStubTextTurn(JSON.stringify(EMPTY_ARCHITECTURE))
		}
		return toStubTextTurn("", "refusal")
	})
	// Preserve independently verified actions while refusing release credit.
	const { report } = await readOffline("tech-stack")
	expect(report.passedUnitCount).toBe(report.unitCount)
	expect(report.passEnding).toBe("partial")
	expect(report.isBarMet).toBe(false)
})
