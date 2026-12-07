// the inspection code stills' tests: the shown lines of a finding's range, a long line cut and drawn, the lower thirds,
// and a TypeScript, a Python, and a sketch still at the film's size.
// set INSPECTION_STILLS_OUTPUT to a folder, such as ui-tests/output/inspectionStills, to write each still there under
// its lower third for a look
import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import sharp from "sharp"
import {
	drawInspectionCodeStill,
	drawInspectionSketchStill,
	type InspectionCodeStill,
	toInspectionCodeLines,
} from "./inspectionCodeStills"
import { toLowerThirdPng } from "./videoFrames"

// the folder to write the stills to for a look, if one is set
const INSPECTION_STILLS_OUTPUT = Bun.env.INSPECTION_STILLS_OUTPUT

// a TypeScript file whose loop runs one query for each order, at lines 8 to 22
const TYPESCRIPT_FIXTURE = [
	'import { eq } from "drizzle-orm"',
	'import { database } from "./database"',
	'import { orderLines, orders } from "./schema"',
	"",
	"// the statuses a listed order may have",
	'const LISTED_STATUSES = ["open", "shipped"] as const',
	"",
	"export async function listOrders(customerId: string): Promise<Order[]> {",
	"\t// read the customer's orders, newest first",
	"\tconst customerOrders = await database",
	"\t\t.select()",
	"\t\t.from(orders)",
	"\t\t.where(eq(orders.customerId, customerId))",
	"\t\t.orderBy(orders.createdAt)",
	"",
	"\t// read each order's lines, one query for each order",
	"\tfor (const order of customerOrders) {",
	"\t\torder.lines = await database.select().from(orderLines).where(eq(orderLines.orderId, order.id))",
	"\t}",
	"\tconst listedOrders = customerOrders.filter((order) => LISTED_STATUSES.includes(order.status))",
	"\treturn listedOrders.slice(0, 50)",
	"}",
].join("\n")

// a Python file whose handler hashes a password on the request path, at lines 6 to 18
const PYTHON_FIXTURE = [
	"import hashlib",
	"from flask import Flask, request",
	"",
	"app = Flask(__name__)",
	"",
	'@app.route("/sessions", methods=["POST"])',
	"def create_session():",
	"    # hash the token on every request, 600,000 rounds",
	'    token = request.json["token"]',
	"    digest = hashlib.pbkdf2_hmac(",
	'        "sha256",',
	"        token.encode(),",
	'        b"static-salt",',
	"        600_000,",
	"    )",
	"    if digest.hex() != STORED_DIGEST:",
	'        return {"error": "Invalid token"}, 401',
	'    return {"ok": True}',
].join("\n")

// a file of numbered lines, each holding its own line number
function toNumberedFileText(lineCount: number): string {
	return Array.from({ length: lineCount }, (_, i) => `line ${i + 1}`).join("\n")
}

// write a still under its lower third for a look if a folder is set
async function writeStillForCheck(fileName: string, still: InspectionCodeStill): Promise<void> {
	if (!INSPECTION_STILLS_OUTPUT) {
		return
	}

	// lay the lower third over the still, as the topic video shows it
	const lowerThirdPng = await toLowerThirdPng(still.lowerThirdText)
	const framePng = await sharp(still.stillPng)
		.composite([{ input: Buffer.from(lowerThirdPng) }])
		.png()
		.toBuffer()
	await mkdir(INSPECTION_STILLS_OUTPUT, { recursive: true })
	await Bun.write(join(INSPECTION_STILLS_OUTPUT, fileName), framePng)
}

// expect a png at the film's size
async function expectFilmSize(stillPng: Uint8Array): Promise<void> {
	const { width, height } = await sharp(stillPng).metadata()
	expect({ width, height }).toEqual({ width: 1280, height: 720 })
}

// a long range shows the 7 lines before the focus line, that line, and the 7 after
test("a 40 line range with focusLine 150 shows lines 143 to 157", () => {
	const codeLines = toInspectionCodeLines({
		fileText: toNumberedFileText(200),
		startLine: 130,
		endLine: 169,
		focusLine: 150,
	})
	expect(codeLines.startLine).toBe(143)
	expect(codeLines.lines).toEqual(Array.from({ length: 15 }, (_, i) => `line ${143 + i}`))
})

// the window shifts back inside the range, so a focus line at the range's end still shows 15 lines
test("a focusLine on the range's last line still shows 15 lines", () => {
	const codeLines = toInspectionCodeLines({
		fileText: toNumberedFileText(200),
		startLine: 130,
		endLine: 169,
		focusLine: 169,
	})
	expect(codeLines.startLine).toBe(155)
	expect(codeLines.lines).toHaveLength(15)
	expect(codeLines.lines.at(-1)).toBe("line 169")
})

// a line of 5,000 characters keeps its first 200, and the still draws it
test("a line of 5,000 characters is cut and drawn", async () => {
	// a file whose finding's one line is 5,000 characters long
	const longLine = `const payload = "${"x".repeat(4_982)}"`
	const codeLines = toInspectionCodeLines({
		fileText: `${longLine}\nreturn payload`,
		startLine: 1,
		endLine: 2,
		focusLine: 1,
	})
	expect(longLine).toHaveLength(5_000)
	expect(codeLines.lines[0]).toBe(longLine.slice(0, 200))

	// the still draws the cut line at the film's size
	const still = await drawInspectionCodeStill({ filePath: "src/payload.ts", codeLines })
	await expectFilmSize(still.stillPng)
	await writeStillForCheck("code-long-line.png", still)
})

// the lower third names the file and the lines shown, and a sketch's names "Sketch" and the file
test("the lower thirds name the shown lines and the sketch", async () => {
	// a code still of lines 41 to 55 of a finding whose range runs from 30 to 80
	const codeLines = toInspectionCodeLines({
		fileText: toNumberedFileText(100),
		startLine: 30,
		endLine: 80,
		focusLine: 48,
	})
	const codeStill = await drawInspectionCodeStill({ filePath: "src/orders/listOrders.ts", codeLines })
	expect(codeStill.lowerThirdText).toEqual({ title: "src/orders/listOrders.ts", detail: "Lines 41 to 55" })

	// the sketch's still
	const sketchStill = await drawInspectionSketchStill({
		filePath: "src/orders/listOrders.ts",
		fixSketch: "const lines = await loadOrderLines(orderIds)",
	})
	expect(sketchStill.lowerThirdText).toEqual({ title: "Sketch", detail: "src/orders/listOrders.ts" })
})

// a TypeScript, a Python, and a sketch still at the film's size, to look at by eye
test("the TypeScript, Python, and sketch stills are drawn at the film's size", async () => {
	// the TypeScript finding's lines and the Python finding's lines
	const typescriptStill = await drawInspectionCodeStill({
		filePath: "src/orders/listOrders.ts",
		codeLines: toInspectionCodeLines({ fileText: TYPESCRIPT_FIXTURE, startLine: 8, endLine: 22, focusLine: 18 }),
	})
	const pythonStill = await drawInspectionCodeStill({
		filePath: "app/sessions.py",
		codeLines: toInspectionCodeLines({ fileText: PYTHON_FIXTURE, startLine: 6, endLine: 18, focusLine: 10 }),
	})

	// the TypeScript finding's fix sketch
	const sketchStill = await drawInspectionSketchStill({
		filePath: "src/orders/listOrders.ts",
		fixSketch: [
			"const orderIds = customerOrders.map((order) => order.id)",
			"const lines = await database.select().from(orderLines).where(inArray(orderLines.orderId, orderIds))",
			"const linesByOrderId = Map.groupBy(lines, (line) => line.orderId)",
		].join("\n"),
	})

	// each still is a png at the film's size
	for (const [fileName, still] of [
		["code-typescript.png", typescriptStill],
		["code-python.png", pythonStill],
		["code-sketch.png", sketchStill],
	] as const) {
		await expectFilmSize(still.stillPng)
		await writeStillForCheck(fileName, still)
	}
})
