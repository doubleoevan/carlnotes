import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { stubInspectModel, toStubTextTurn } from "@carlnotes/pipeline/inspections/inspectionModelTestStub"
import { EMPTY_ARCHITECTURE } from "@carlnotes/pipeline/inspections/readInspectionArchitecture"
import * as inspectionEvalSpend from "./inspectionEvalSpend"
import { runTechStackEval, type TechStackFixtureName } from "./techStackEval"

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

// Keep every verified package change if the ranking is refused.
test.each<[TechStackFixtureName, number, number]>([
	["tech-stack", 10, 10],
	["tech-stack-go", 7, 6],
])("the %s fixture scores every label with no request", async (fixtureName, plantedCount, cleanCount) => {
	// Refuse ranking alone. The independent architecture read must finish to pass the release gate.
	stubInspectModel(async (request) => {
		const output = request.output_config as
			| { format?: { schema?: { properties?: Record<string, unknown> } } }
			| undefined
		// Identify the architecture schema independently of request order.
		if (output?.format?.schema?.properties?.components) {
			return toStubTextTurn(JSON.stringify(EMPTY_ARCHITECTURE))
		}
		return toStubTextTurn("", "refusal")
	})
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

test("a refused architecture read keeps all Tech Stack labels and fails the incomplete attempt", async () => {
	stubInspectModel(async () => toStubTextTurn("", "refusal"))
	// Distinguish an intact set of findings from a finished read.
	const { report } = await readOffline("tech-stack")
	expect(report.passedUnitCount).toBe(report.unitCount)
	expect(report.passEnding).toBe("partial")
	expect(report.reportGaps).toEqual([{ reason: "architecture" }])
	expect(report.isBarMet).toBe(false)
})
