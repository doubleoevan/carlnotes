import { expect, test } from "bun:test"
import { type FileInput, fileBatches, parseFileNotes } from "@carlnotes/pipeline/inspections/inspectionFileNotes"

test("hold out paired invented functions with the same name on separate inputs", () => {
	const input = {
		path: "spare.ts",
		text: "function weigh() { return 1 }",
		file: { symbols: [] },
		kinds: ["performance"],
		hints: [],
	} as unknown as FileInput
	const [batch] = fileBatches([input, { ...input, path: "second.ts" }])
	if (!batch) {
		throw Error("Missing read")
	}
	const note = {
		id: 0,
		facts: [{ line: 1, purpose: "Return a constant", operations: [], flows: [], packages: [] }],
		leads: [],
	}
	// Keep a complete empty result distinct from a missing sibling and a duplicate.
	const first = parseFileNotes(batch, JSON.stringify([note]))
	expect([...first.keys()]).toEqual([0])
	const second = parseFileNotes(batch, JSON.stringify([{ ...note, id: 1 }]))
	expect([...second.keys()]).toEqual([1])
	expect(parseFileNotes(batch, JSON.stringify([note, note])).size).toBe(0)
})
