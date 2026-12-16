import { expect, test } from "bun:test"
import { commentViolations } from "./commentGroups"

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
