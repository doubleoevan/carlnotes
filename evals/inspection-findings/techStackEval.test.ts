import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { stubInspectModel, toStubTextTurn } from "@carlnotes/pipeline/inspections/inspectionModelTestStub"
import { EMPTY_ARCHITECTURE } from "@carlnotes/pipeline/inspections/readInspectionArchitecture"
import { UNVERIFIED_CRATE_REASON } from "@carlnotes/pipeline/inspections/rustDependencies"
import * as inspectionEvalSpend from "./inspectionEvalSpend"
import { runTechStackEval, TECH_STACK_FIXTURES, type TechStackFixtureName } from "./techStackEval"

afterEach(() => {
	mock.restore()
})

async function readOffline(fixtureName: TechStackFixtureName): ReturnType<typeof runTechStackEval> {
	// Keep offline fixture checks out of the ledger and block network requests.
	spyOn(inspectionEvalSpend, "recordEvalSpend").mockResolvedValue(undefined)
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((() => {
		throw new Error("The eval sent a request")
	}) as never)
	const result = await runTechStackEval(undefined, "full", fixtureName)
	expect(fetchSpy).not.toHaveBeenCalled()
	return result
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
		return toStubTextTurn("", "refusal")
	})
}

// Keep every verified package change if the ranking is refused.
test.each<[TechStackFixtureName, number, number]>([
	["tech-stack", 10, 10],
	["tech-stack-go", 7, 6],
	["tech-stack-rust", 3, 4],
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

test("the Rust fixture reports its three actions in order and a gap for the crate that no call could join", async () => {
	refuseRankingAlone()
	const { report, result } = await readOffline("tech-stack-rust")

	// the adoption and the replacement cite their call, and the review cites the declaration of the yanked crate
	expect(
		result.inspectionFindings.map(({ filePath, findingType, focusLine, symbolName }) => [
			filePath,
			findingType,
			focusLine,
			symbolName,
		]),
	).toEqual([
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
	stubInspectModel(async () => toStubTextTurn("", "refusal"))
	// Distinguish an intact set of findings from a finished read.
	const { report } = await readOffline("tech-stack")
	expect(report.passedUnitCount).toBe(report.unitCount)
	expect(report.passEnding).toBe("partial")
	expect(report.reportGaps).toEqual([{ reason: "architecture" }])
	expect(report.isBarMet).toBe(false)
})
