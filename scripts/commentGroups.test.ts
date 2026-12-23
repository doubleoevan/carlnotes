import { expect, test } from "bun:test"
import { commentViolations, isCommentGroupSource, rustCommentViolations } from "./commentGroups"

test("count nine statements even without the final newline", () => {
	// exercise both sides of the boundary
	const statements = "record()\n".repeat(8)
	expect(commentViolations(statements)).toEqual([])
	expect(commentViolations(`${statements}record()`)).toEqual([{ startLineIndex: 0, lineCount: 9 }])
})

test("distinguish data and type members from statements", () => {
	// allow long strings and declarations without exempting their files
	const recordCalls = "record()\n".repeat(12)
	const fields = Array.from({ length: 12 }, (_, index) => `field${index}:string`).join("\n")
	const source = `interface Routes {\n${fields}\n}\n\nconst sql = \`\n${recordCalls}\`\n\n`
	expect(commentViolations(source)).toEqual([])
	expect(commentViolations(source + recordCalls)[0]?.lineCount).toBe(12)
})

test("count statements inside template expressions", () => {
	// enclose the statements in a multiline interpolated function
	const interpolationStatements = "record()\n".repeat(9)
	const source = `const text = \`input\n\${(() => {\n\n${interpolationStatements}\n})()}\noutput\``
	expect(commentViolations(source)).toEqual([{ startLineIndex: 3, lineCount: 9 }])
})

test("count code after a literal that resembles a wrapped import or comment", () => {
	// leave a misleading opening delimiter inside the string
	for (const openingDelimiter of ["/*", "import {"]) {
		const source = `const text = \`\n${openingDelimiter}\n\`\n\n${"record()\n".repeat(9)}`
		expect(commentViolations(source)).toEqual([{ startLineIndex: 4, lineCount: 9 }])
	}
})

test("exclude actual wrapped imports and block comments", () => {
	// surround a long comment with an import and eight statements
	const source = `import {\nrecord\n} from "./records"\n/*\n${"details\n".repeat(12)}*/\n${"record()\n".repeat(8)}`
	expect(commentViolations(source)).toEqual([])
})

test("count nine Rust statements and accept a doc comment between them", () => {
	// put the ninth statement on either side of a comment
	const statements = "    record();\n".repeat(8)
	expect(rustCommentViolations(`fn run() {\n${statements}}`)).toEqual([{ startLineIndex: 0, lineCount: 10 }])
	for (const commentMarker of ["//", "///", "//!"]) {
		expect(rustCommentViolations(`${statements}${commentMarker} Records again.\n${statements}`)).toEqual([])
	}

	// a comment that ends a statement's line ends no run
	expect(rustCommentViolations("record(); // again\n".repeat(9))).toEqual([{ startLineIndex: 0, lineCount: 9 }])
})

test("exclude Rust use blocks and attributes", () => {
	// wrap a use block and an attribute across lines with no trailing comma that would end the run by itself
	const declarations = "use crate::{\nfirst\n};\npub(crate) use std::fs;\n#[cfg_attr(\ntest\n)]\n"
	expect(rustCommentViolations(`${declarations.repeat(3)}${"record();\n".repeat(8)}`)).toEqual([])
	expect(rustCommentViolations(`${declarations}${"record();\n".repeat(9)}`)[0]?.lineCount).toBe(9)
})

test("exclude the alternatives of a Rust pattern but count a closure", () => {
	// a pattern starts its lines with a spaced bar. a closure's parameters touch the closure's bars
	expect(rustCommentViolations(`"first"\n${'| "next"\n'.repeat(12)}=> true`)).toEqual([])
	expect(rustCommentViolations("|name| record(name);\n".repeat(9))).toEqual([{ startLineIndex: 0, lineCount: 9 }])
})

test("exclude the lines of a Rust string and count the code after it", () => {
	// hold an unfinished declaration, a quote and a comment opening inside each string
	const lines = "use first\n/* second\n".repeat(6)
	for (const stringLiteral of [`"${lines}\\"${lines}"`, `r#"${lines}"${lines}"#`]) {
		expect(rustCommentViolations(`let text = ${stringLiteral};\n`)).toEqual([])
		expect(rustCommentViolations(`let text = ${stringLiteral};\n\n${"record();\n".repeat(9)}`)[0]?.lineCount).toBe(9)
	}
})

test("read a Rust quote character and a lifetime as code", () => {
	// a quote character and a lifetime open no string that would hide the later statements
	for (const firstLine of ["let quote = '\"';", "fn read<'source>(text: &'source str) {", "/* one\ntwo */"]) {
		expect(rustCommentViolations(`${firstLine}\n\n${"record();\n".repeat(9)}`)[0]?.lineCount).toBe(9)
	}
})

test("cover TypeScript and Rust files but no Rust file of an eval fixture repository", () => {
	const fixturePath = "evals/inspection-findings/repositories/parcel-tracker/tree/api/src/main.rs"
	expect(isCommentGroupSource(fixturePath)).toBe(false)
	expect(isCommentGroupSource(`/checkout/${fixturePath}`)).toBe(false)

	// keep a fixture's TypeScript files, the crate and the eval's own modules under the rule
	expect(isCommentGroupSource("evals/inspection-findings/repositories/orders-api/tree/src/db.ts")).toBe(true)
	expect(isCommentGroupSource("crates/source-reader/src/lib.rs")).toBe(true)
	expect(isCommentGroupSource("evals/inspection-findings/rustCandidates.ts")).toBe(true)
	expect(isCommentGroupSource("scripts/check-edits.sh")).toBe(false)
})
