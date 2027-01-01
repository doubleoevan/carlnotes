// the tool calls of a lead's session that the next Inspection makes again
import { expect, test } from "bun:test"
import { createToolCallDigest } from "./leadSessionToolCalls"
import { readTestSource } from "./sourceReadTestFixtures"

test("equal tool calls run once", () => {
	const visibleFiles = new Map([["src/orders.ts", "export const orders = () => db.query(1)"]])
	const toToolCallDigest = createToolCallDigest({ visibleFiles, repositoryMap: readTestSource(visibleFiles).map })
	const search = { name: "searchText", input: { text: "db.query" } }
	const searchDigest = toToolCallDigest(search)

	// empty the file, which only a call that runs again would show
	visibleFiles.set("src/orders.ts", "")
	expect(toToolCallDigest(structuredClone(search))).toBe(searchDigest)
	expect(toToolCallDigest({ ...search, input: { text: "db.query", limit: 5 } })).not.toBe(searchDigest)
})

test("a refused call and an unknown tool have a digest too, so that they can't stop a session", () => {
	const visibleFiles = new Map([["src/orders.ts", "export const orders = () => db.query(1)"]])
	const toToolCallDigest = createToolCallDigest({ visibleFiles, repositoryMap: readTestSource(visibleFiles).map })

	// make each call as a judge could send it
	const malformedInputs = [undefined, null, 42, {}, { text: 42 }, { path: 42 }, { prefix: "" }]
	for (const name of ["listFolder", "readFile", "searchText", "readMap", "noTool"]) {
		for (const input of malformedInputs) {
			expect(toToolCallDigest({ name, input })).toBeString()
		}
	}
})
