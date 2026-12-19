import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { stubInspectModel, toStubTextTurn } from "@carlnotes/pipeline/inspections/inspectionModelTestStub"
import * as inspectionEvalSpend from "./inspectionEvalSpend"
import { runTechStackEval, type TechStackFixtureName } from "./techStackEval"

afterEach(() => {
	mock.restore()
})

// keep every verified package change if the ranking is refused
test.each<[TechStackFixtureName, number, number]>([
	["tech-stack", 10, 10],
	["tech-stack-go", 7, 6],
])("the %s fixture scores every label with no request", async (fixtureName, plantedCount, cleanCount) => {
	// refuse the ranking's model call and fail on any other request
	stubInspectModel(async () => toStubTextTurn("", "refusal"))
	spyOn(inspectionEvalSpend, "recordEvalSpend").mockReturnValue(undefined)
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((() => {
		throw new Error("The eval sent a request")
	}) as never)
	const { report } = await runTechStackEval(undefined, "full", fixtureName)
	expect(report).toMatchObject({
		fixtureName,
		found: plantedCount,
		flagged: 0,
		unsupported: 0,
		extra: 0,
		unitCount: plantedCount + cleanCount,
		passedUnitCount: plantedCount + cleanCount,
		isBarMet: true,
	})
	expect(fetchSpy).not.toHaveBeenCalled()
})
