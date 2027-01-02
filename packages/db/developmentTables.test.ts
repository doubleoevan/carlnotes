import { expect, test } from "bun:test"
import { type CopyDatabase, verifyCopySequences } from "./developmentTables"

function sequenceDatabase(...replies: unknown[][]): CopyDatabase {
	return {
		execute: async () => {
			// Fail on any extra query, including an unexpected write.
			const rows = replies.shift()
			if (!rows) {
				throw Error("Unexpected sequence query")
			}
			return { rows }
		},
	} as unknown as CopyDatabase
}

test("empty catalogs need no sequence reads or writes", async () => {
	expect(await verifyCopySequences(sequenceDatabase([]), sequenceDatabase([]), true)).toBe(0)
})

test("verify definitions before changing any positions", async () => {
	// Disagree only on the target sequence definition.
	const source = sequenceDatabase([{ name: "item", definition: "old" }])
	const target = sequenceDatabase([{ name: "item", definition: "new" }])
	await expect(verifyCopySequences(source, target, true)).rejects.toThrow("Sequence definition mismatch item")
})

test("match each position by name and report the first mismatch in catalog order", async () => {
	// Include a bigint that would lose precision in a JavaScript number.
	const names = [
		{ name: "first", definition: "same" },
		{ name: "last", definition: "same" },
	]
	const first = { name: "first", value: "9007199254740993", called: false }
	const last = { name: "last", value: "1", called: true }
	const source = () => sequenceDatabase(names, [last, first])
	expect(await verifyCopySequences(source(), sequenceDatabase(names, [first, last]), false)).toBe(2)
	// Change both the value and the next-call behavior.
	const target = sequenceDatabase(names, [
		{ ...last, value: "2" },
		{ ...first, called: true },
	])
	await expect(verifyCopySequences(source(), target, false)).rejects.toThrow("Sequence mismatch first")
})
