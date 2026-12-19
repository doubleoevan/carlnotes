import { expect, test } from "bun:test"
import { createEvidenceTools } from "./inspectionEvidenceTools"
import { readTestMap } from "./sourceReadTestFixtures"

test("bounded ranges, repeat pointers and new partitions", () => {
	const files = new Map([
		["a.ts", ["export function run(){", ...Array.from({ length: 300 }, () => "match"), "}"].join("\n")],
	])
	// build the evidence tools
	const map = readTestMap(files)
	let turn = 1
	const [read, search] = createEvidenceTools(files, map, () => turn)
	const range = { path: "a.ts", symbol: "run" }
	// exercise the first read budget
	expect(read?.run(range).text).toContain('"startLine":201')
	expect(read?.run({ path: "a.ts" }).text).toContain('"startLine":201')
	// advance the turn and repeat reads
	turn++
	expect(read?.run(range).text).toContain("turn 1")
	expect(read?.run({ ...range, repeat: true }).text).toContain("export function")
	expect(createEvidenceTools(files, map, () => turn)[0]?.run(range).text).toContain("export function")
	// check search limits
	expect(search?.run({ text: "match" }).text).toContain('"offset":20')
	expect(search?.run({ text: "match", offset: 20 }).text).toContain('"line":22')
})
test("one long multibyte line can resume without loss", () => {
	// prepare a single multibyte line
	const source = "🌊".repeat(10000)
	const files = new Map([["a", source]])
	const [read] = createEvidenceTools(files, readTestMap(files), () => 1)
	let next: { startLine: number; offset: number } | null = { startLine: 1, offset: 0 }
	let full = ""
	// follow the continuation while enforcing the byte limit
	while (next) {
		const page: string = read?.run({ path: "a", ...next }).text ?? ""
		expect(Buffer.byteLength(page)).toBeLessThanOrEqual(16384)
		const [header, line] = page.split("\n")
		// reassemble the line and advance the cursor
		full += line?.slice(2)
		next = JSON.parse(header ?? "").next
	}
	// compare every character with the source
	expect(full).toBe(source)
})

test("batch reads share one allowance and credit only returned source", () => {
	const files = new Map([
		["one.ts", "a\nb\nc\nd"],
		["two.ts", "w\nx\ny\nz"],
	])
	const pages: { path: string; start: number; end: number }[] = []
	const [tool] = createEvidenceTools(
		files,
		readTestMap(files),
		() => 0,
		{ lines: 4, bytes: 2048, hits: 10, searchBytes: 2048 },
		(page) => pages.push(page),
	)
	const response = tool?.run({ paths: ["one.ts", "two.ts", "unavailable.ts"] })
	expect(response?.text).toContain("one.ts")
	expect(pages.map((page) => page.path)).toEqual(["one.ts", "two.ts"])
	expect(pages.reduce((sum, page) => sum + page.end - page.start + 1, 0)).toBeLessThanOrEqual(4)
	expect(tool?.run({ path: "one.ts", paths: ["two.ts"] }).isError).toBeTrue()
})
