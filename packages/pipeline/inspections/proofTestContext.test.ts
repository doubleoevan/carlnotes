import { expect, test } from "bun:test"
import { isInspectionTestPath } from "./inspectionFilePriority"
import { behavior, candidate, credited, expectedBehavior, path, rows, source } from "./securityProofTestFixtures"
import { assessProof, locateTest, proofCandidates, proofWindow } from "./securityProofTests"

test("only bounded test citations receive credit", () => {
	const snapshotFiles = new Map([
		[path, source],
		["main.ts", expectedBehavior.sentence],
		["named.test.ts", expectedBehavior.sentence],
		["another.story.tsx", expectedBehavior.sentence],
		["another.stories.tsx", expectedBehavior.sentence],
	])
	const evidence = { snapshotFiles, mapFilesByPath: new Map([["main.ts", { callers: [path], references: [] }]]) }
	expect(
		proofCandidates({ ...evidence, mapFilesByPath: new Map() }, "main.ts", expectedBehavior.sentence).map(
			(row) => row.path,
		),
	).toEqual(["named.test.ts"])
	expect(credited.proofTest).toEqual({ coverage: "all" })
	expect(credited.creditedTests).toHaveLength(1)
	expect(assessProof(behavior, [candidate], rows.slice(1)).proofTest).toBeUndefined()
	// Reject repeated indexes and assertions outside a cited range.
	for (const change of [{ caseIndex: 0 }, { assertionLine: 10 }, { label: "another" }]) {
		expect(
			assessProof(
				behavior,
				[candidate],
				rows.map((row) => (row.caseIndex ? { ...row, ...change } : row)),
			).proofTest,
		).toBeUndefined()
	}
	// Preserve credit across layout-only edits.
	const test = credited.creditedTests?.[0]
	if (!test) {
		throw Error("No credit")
	}
	expect(locateTest(test, `\n${source.replace("  expect", "    expect")}`)).toBe("same")
	expect(locateTest(test, source.replace("roles", "renamed"))).toBe("gone")
})

test("a package called stories does not hide JVM tests", () => {
	expect(isInspectionTestPath("src/test/java/com/stories/AccessTest.java")).toBe(true)
	expect(isInspectionTestPath("stories/Access.story.tsx")).toBe(false)
})

test("an enclosing block comment disables a previously credited test", () => {
	const earlier = credited.creditedTests?.[0]
	if (!earlier) {
		throw Error("Expected one cited test")
	}
	// Ignore delimiter examples in comments and strings before the active test.
	for (const prefix of ["// Explain /* here.", 'const text = "/*"', "/* notes */", "const n = 1 // /*"]) {
		expect(locateTest(earlier, `${prefix}\n${source}`)).toBe("same")
	}
	// Require a fresh decision and reject any citation to the disabled body.
	const wrapped = `/*\n${source}\n*/`
	const withPattern = String.raw`const urlPattern = /https?:\/\//; ` + wrapped
	expect(locateTest(earlier, withPattern)).not.toBe("same")
	expect(proofWindow(path, withPattern, 2).hasBlockDelimiters(3)).toBe(true)
	expect(locateTest(earlier, wrapped)).not.toBe("same")
	const shifted = rows.map((row) => ({ ...row, startLine: 2, endLine: 5, assertionLine: row.assertionLine + 1 }))
	expect(assessProof(behavior, [proofWindow(path, wrapped, 2)], shifted).proofTest).toBeUndefined()
})

test("a change inside a Rust multiline literal requires a new judgment", () => {
	const text = 'fn roles() {\n let input = r#"first\n second"#;\n assert!(allowed(input));\n}'
	const result = assessProof(
		behavior,
		[proofWindow("access_test.rs", text, 1)],
		rows.map((row) => ({ ...row, endLine: 5, assertionLine: 4 })),
	)
	const previous = result.creditedTests?.[0]
	if (!previous) {
		throw Error("Expected one cited test")
	}
	expect(locateTest(previous, text.replace(" second", "  second"))).not.toBe("same")
})

test("Python indentation can disable a previously credited assertion", () => {
	const lines = "def test_roles():\n    if False:\n        pass\n    assert allowed(editor)"
	const result = assessProof(
		behavior,
		[proofWindow("test_access.py", lines, 1)],
		rows.map((row) => ({ ...row, assertionLine: 4 })),
	)
	const test = result.creditedTests?.[0]
	if (!test) {
		throw Error("Expected one cited test")
	}
	expect(locateTest(test, lines.replace("    assert", "        assert"))).not.toBe("same")
})

test("attributes and decorators can invalidate a previously active test", () => {
	for (const [name, declaration, active, skip] of [
		["RolesTest.java", "void roles() {", "@Test", "@Disabled"],
		["test_access.py", "def test_roles():", "@pytest.mark.integration", "@pytest.mark.skip(reason='offline')"],
		["roles.rs", "fn roles() {", "#[test]", "#[ignore]"],
		["AccessTests.cs", "void roles() {", "[Fact]", "[Ignore]"],
	] as const) {
		const body = `${declaration}\n  check(reader)\n  check(editor)\n`
		const text = `${active}\n${body}`
		const enabled = assessAt(name, text, 2)
		const previous = enabled.creditedTests?.[0]
		if (!previous) {
			throw Error(name)
		}
		// Check identity even when the citation omits the prefix.
		expect(locateTest(previous, text)).toBe("same")
		expect(locateTest(previous, `${active}\n${text}`)).not.toBe("same")
		const disabled = `${skip}\n${text}`
		expect(locateTest(previous, disabled)).not.toBe("same")
		expect(assessAt(name, disabled, 3).proofTest).toEqual({ coverage: "none" })
	}
})

function assessAt(name: string, text: string, startLine: number): ReturnType<typeof assessProof> {
	const shifted = rows.map((row) => ({
		...row,
		startLine,
		endLine: startLine + 3,
		assertionLine: startLine + row.caseIndex + 1,
	}))
	return assessProof(behavior, [proofWindow(name, text, startLine)], shifted)
}

test("a skipped JavaScript test cannot earn or keep credit", () => {
	const previous = credited.creditedTests?.[0]
	if (!previous) {
		throw Error("Expected an active test")
	}
	// Check each disabled spelling against an earlier active test.
	for (const name of ["it.skip", "test.skip", "xit"]) {
		const disabled = source.replace("test(", `${name}(`)
		expect(assessAt(path, disabled, 1).proofTest).toEqual({ coverage: "none" })
		expect(locateTest(previous, disabled)).not.toBe("same")
	}
	// Reject tests nested inside the outer skipped suite.
	const suite = "describe.skip('disabled', () => {\n  describe('inner', () => {\n"
	const closed = "\n  })\n})\n"
	const nested = suite + source + closed
	expect(assessAt(path, nested, 3).proofTest).toEqual({ coverage: "none" })
	expect(locateTest(previous, nested)).not.toBe("same")
	// Keep an active sibling outside the skipped suite.
	const sibling = suite + closed + source
	expect(assessAt(path, sibling, 6).proofTest).toEqual({ coverage: "all" })
	expect(locateTest(previous, sibling)).toBe("same")
})

test("a disabled citation cannot complete another test's partial coverage", () => {
	const disabled = proofWindow(path, source.replace("test(", "it.skip("), 1)
	const mixed = assessProof(
		behavior,
		[candidate, disabled],
		rows.map((row) => ({ ...row, candidateIndex: row.caseIndex })),
	)
	expect(mixed.proofTest).toEqual({ coverage: "some", missingCaseIndexes: [1] })
})

test("a wrapped skip with its first argument on the opening line disables a test", () => {
	const path = "test_access.py"
	const body = "def test_roles():\n    assert reader_denied()\n    assert editor_allowed()\n    return"
	const previous = assessAt(path, body, 1).creditedTests?.[0]
	if (!previous) {
		throw Error("Expected a credited test")
	}
	// Include the whole decorator even when the citation starts at the function.
	const disabled = `@unittest.skipIf(True,\n    'disabled')\n${body}`
	expect(assessAt(path, disabled, 3).proofTest).toEqual({ coverage: "none" })
	expect(locateTest(previous, disabled)).not.toBe("same")
})

test("a skipped suite can start before the bounded excerpt", () => {
	const previous = credited.creditedTests?.[0]
	if (!previous) {
		throw Error("Expected a credited test")
	}
	// Keep the suite outside the excerpt sent to the model.
	const nested = `describe.skip('group',()=>{\n${"\n".repeat(220)}${source}\n})`
	expect(assessAt(path, nested, 222).proofTest).toEqual({ coverage: "none" })
	expect(locateTest(previous, nested)).not.toBe("same")
})

test("quoted block delimiters around an active test cannot erase credit", () => {
	const previous = credited.creditedTests?.[0]
	if (!previous) {
		throw Error("Expected a credited test")
	}
	// Distinguish inert examples on both sides from a real wrapping comment.
	for (const [before, after] of [
		['const opening = "/*"', 'const closing = "*/"'],
		["// /*", "// */"],
	] as const) {
		const text = `${before}\n${source}\n${after}`
		expect(assessAt(path, text, 2).proofTest).toEqual({ coverage: "all" })
		expect(locateTest(previous, text)).toBe("same")
	}
})

test("block comments can contain skipped examples and line-comment markers", () => {
	const previous = credited.creditedTests?.[0]
	if (!previous) {
		throw Error("Expected an active test")
	}
	const unfinished = `/*\n${source}`
	expect(locateTest(previous, unfinished)).not.toBe("same")
	expect(assessAt(path, unfinished, 2).proofTest).toBeUndefined()
	// Close the comment after a line marker.
	const wrapped = `/*\n${source}\n// */`
	expect(locateTest(previous, wrapped)).not.toBe("same")
	expect(assessAt(path, wrapped, 2).proofTest).toBeUndefined()
	// Ignore a disabled example above an active test, even outside the excerpt.
	const prefix = `/*\n * Example: describe.skip('suite', () => {\n */\n${"\n".repeat(210)}`
	expect(locateTest(previous, prefix + source)).toBe("same")
	expect(assessAt(path, prefix + source, 214).proofTest).toEqual({ coverage: "all" })
})

test("a delimiter in a pattern cannot hide an active or skipped test below it", () => {
	const previous = credited.creditedTests?.[0]
	if (!previous) {
		throw Error("Expected an active test")
	}
	const prefix = "const pattern = /[/*]/;\n"
	expect(locateTest(previous, prefix + source)).toBe("same")
	// Check the surrounding suite even when an unrelated comment follows.
	for (const suffix of ["", "\n/* note */"]) {
		const disabled = `${prefix}describe.skip('off',()=>{\n${source}\n})${suffix}`
		expect(assessAt(path, disabled, 3).proofTest).toEqual({ coverage: "none" })
		expect(locateTest(previous, disabled)).not.toBe("same")
	}
})

test("a complete test on one commented line has no active citation", () => {
	const text = "/* test('roles', () => { expect(save(reader)).toBe(false) }) */"
	const single = rows.map((row) => ({ ...row, endLine: 1, assertionLine: 1 }))
	expect(proofWindow(path, text, 1).hasBlockDelimiters(1)).toBeTrue()
	expect(assessProof(behavior, [proofWindow(path, text, 1)], single).proofTest).toBeUndefined()
})
