import { expect, test } from "bun:test"
import { readSweepPaths, verifyCommentEdits, verifyRendererEdits } from "./verify-comment-sweep"

test("require a complete inventory and preserve type-only source", () => {
	// accept a real group comment and reject edits with the same emitted code
	const originalSource = "const count: number = 1\nrecord(count)\n"
	expect(verifyCommentEdits({ originalSource, editedSource: `// record the count\n${originalSource}` })).toBe(1)
	expect(() => verifyCommentEdits({ originalSource, editedSource: originalSource.replace(": number", "") })).toThrow()
	expect(() => verifyCommentEdits({ originalSource, editedSource: `// @ts-ignore\n${originalSource}` })).toThrow()
	expect(() => verifyCommentEdits({ originalSource, editedSource: "" })).toThrow()
	expect(() => readSweepPaths("one.ts\n")).toThrow("inventory")
})

test("reject comment-shaped text inside literals or block comments", () => {
	// keep fixture data and documentation intact
	for (const originalSource of ["const sql = `\nquery\n`", "/*\nquery\n*/"]) {
		expect(() =>
			verifyCommentEdits({ originalSource, editedSource: originalSource.replace("query", "// select rows\nquery") }),
		).toThrow("Unexpected edit")
	}
})

test("accept only the approved renderer condition in its original branch", () => {
	// model the start of the published build's compatibility list
	const firstEntryComment = "\t\t// Resolving Tech Stack imports also leaves the renderer unchanged.\n"
	const originalSource = `if (\n${firstEntryComment}\t\tfileHash === "previous"\n) useSavedPlan()\n`
	const approvedCondition = '\t\tfileHash === "658740eb2e6635285c93208d8ca89c97c0cdd7d8fd5940e756710f2e74637290" ||\n'
	const editedSource = originalSource.replace(
		firstEntryComment,
		`// reuse the plan\n${approvedCondition}${firstEntryComment}`,
	)
	expect(verifyRendererEdits({ originalSource, editedSource })).toBe(1)
	expect(() => verifyCommentEdits({ originalSource, editedSource })).toThrow("Unexpected edit")

	// reject omissions, substitutions, duplicates, misplaced entries and unrelated edits
	for (const unexpectedSource of [
		originalSource,
		editedSource.replace("658740eb", "658740ec"),
		editedSource.replace(approvedCondition, approvedCondition.repeat(2)),
		originalSource.replace(firstEntryComment, firstEntryComment + approvedCondition),
		editedSource.replace("useSavedPlan", "discardPlan"),
	]) {
		expect(() => verifyRendererEdits({ originalSource, editedSource: unexpectedSource })).toThrow()
	}
})
