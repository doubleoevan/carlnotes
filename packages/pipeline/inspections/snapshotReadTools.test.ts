import { afterEach, describe, expect, mock, spyOn, test } from "bun:test"
import fs from "node:fs"
import { createSnapshotReadTools, type InspectionTool } from "./snapshotReadTools"

// a snapshot of two files
const snapshotFiles = new Map([
	["src/app.ts", "const a = 1\nconst b = fetchAll()\nexport { a, b }"],
	["src/lib/fetchAll.ts", "export function fetchAll() {\n\treturn []\n}"],
])

// the tool of a name
function toTool(name: string): InspectionTool {
	const tool = createSnapshotReadTools(snapshotFiles).find((readTool) => readTool.definition.name === name)
	if (!tool) {
		throw new Error(`no tool named ${name}`)
	}
	return tool
}

afterEach(() => {
	mock.restore()
})

describe("snapshot read tools", () => {
	test("a path outside the snapshot's map or a url reads nothing", () => {
		// spies on every way a path could reach a disk or the network
		const readFileSyncSpy = spyOn(fs, "readFileSync")
		const bunFileSpy = spyOn(Bun, "file")
		const fetchSpy = spyOn(globalThis, "fetch")

		// each path is refused because the map holds no such key
		const readFile = toTool("readFile")
		for (const path of ["../../etc/passwd", "/etc/passwd", "https://example.com/secrets.txt"]) {
			const outcome = readFile.run({ path })
			expect(outcome).toEqual({ text: `The snapshot holds no file at ${path}.`, isError: true })
		}
		expect(toTool("listFolder").run({ path: "../.." }).isError).toBe(true)

		// nothing reached a disk or the network
		expect(readFileSyncSpy).not.toHaveBeenCalled()
		expect(bunFileSpy).not.toHaveBeenCalled()
		expect(fetchSpy).not.toHaveBeenCalled()
	})

	test("the tools list, read, and search the files held in memory", () => {
		// a folder lists its folders first with their totals, then its files
		const listing = toTool("listFolder").run({ path: "./src/" })
		expect(listing.text).toBe("lib/ (1 files, 41 bytes)\napp.ts (48 bytes)")

		// a read returns numbered lines in the range, and a range past the end is an error
		const read = toTool("readFile").run({ path: "src/app.ts", startLine: 2, endLine: 2 })
		expect(read.text).toBe("src/app.ts, lines 2 to 2 of 3\n2\tconst b = fetchAll()")
		expect(toTool("readFile").run({ path: "src/app.ts", startLine: 9 }).isError).toBe(true)

		// a search returns each matching line with its path and number, up to the limit
		const search = toTool("searchText").run({ text: "fetchAll", limit: 1 })
		expect(search.text).toBe("src/app.ts:2: const b = fetchAll()\nand 1 more matches")
	})

	test("an input that breaks the schema is refused with its issues", () => {
		const outcome = toTool("readFile").run({ path: "src/app.ts", startLine: 0 })
		expect(outcome.isError).toBe(true)
		expect(outcome.text).toStartWith("startLine:")
	})
})
