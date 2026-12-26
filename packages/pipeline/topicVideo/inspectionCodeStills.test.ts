// the inspection code stills' tests: the shown lines of a finding's range, a long line cut and drawn, the lower thirds,
// a TypeScript, a Python, and a sketch still at the film's size, and a Security still's redacted secret values.
// set INSPECTION_STILLS_OUTPUT to a folder, such as ui-tests/output/inspectionStills, to write each still there under
// its lower third for a look
import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"
import { darkRoast, toColorChannels } from "@carlnotes/nightshift/colors"
import sharp from "sharp"
import {
	drawInspectionCodeStills,
	drawInspectionFixSketchStills,
	type InspectionCodeStill,
} from "./inspectionCodeStills"
import { toInspectionSourceLines } from "./inspectionSourceLines"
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

// a TypeScript file that commits a payment key at line 4, and a search that builds its query from the request at
// line 3
const PAYMENT_KEY = ["sk", "live", "51Hq8ZtLkPq2Vb7XmN3wRcY4"].join("_")
const COMMITTED_KEY_FIXTURE = [
	'import { createClient } from "./paymentClient"',
	"",
	"// the payment provider's client",
	`const PAYMENT_API_KEY = "${PAYMENT_KEY}"`,
	'export const paymentClient = createClient({ apiKey: PAYMENT_API_KEY, region: "us-east-1" })',
].join("\n")
const INJECTION_FIXTURE = [
	"export async function searchOrders(request: Request) {",
	"\t// read the orders whose status the search names",
	'\tconst query = "select * from orders where status = \'" + request.query.status + "\'"',
	"\treturn database.raw(query)",
	"}",
].join("\n")

// a file of numbered lines, each holding its own line number
function toNumberedFileText(sourceLineCount: number): string {
	return Array.from({ length: sourceLineCount }, (_, i) => `line ${i + 1}`).join("\n")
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
test("a 40 line range with focusSourceLine 150 shows lines 143 to 157", () => {
	const sourceLines = toInspectionSourceLines({
		fileText: toNumberedFileText(200),
		startLine: 130,
		endLine: 169,
		focusSourceLine: 150,
	})
	expect(sourceLines.startLine).toBe(143)
	expect(sourceLines.focusSourceLine).toBe(150)
	expect(sourceLines.lines).toEqual(Array.from({ length: 15 }, (_, i) => `line ${143 + i}`))
})

// the window shifts back inside the range, so a focus line at the range's end still shows 15 lines
test("a focusSourceLine on the range's last line still shows 15 lines", () => {
	const sourceLines = toInspectionSourceLines({
		fileText: toNumberedFileText(200),
		startLine: 130,
		endLine: 169,
		focusSourceLine: 169,
	})
	expect(sourceLines.startLine).toBe(155)
	expect(sourceLines.lines).toHaveLength(15)
	expect(sourceLines.lines.at(-1)).toBe("line 169")
})

// a line of 5,000 characters keeps its first 200, and the still draws it
test("a line of 5,000 characters is cut and drawn", async () => {
	// a file whose finding's one line is 5,000 characters long
	const longSourceLine = `const payload = "${"x".repeat(4_982)}"`
	const sourceLines = toInspectionSourceLines({
		fileText: `${longSourceLine}\nreturn payload`,
		startLine: 1,
		endLine: 2,
		focusSourceLine: 1,
	})
	expect(longSourceLine).toHaveLength(5_000)
	expect(sourceLines.lines[0]).toBe(longSourceLine.slice(0, 200))

	// the still draws the cut line at the film's size
	const stills = await drawInspectionCodeStills({ filePath: "src/payload.ts", sourceLines })
	expect(stills).toHaveLength(1)
	for (const still of stills) {
		await expectFilmSize(still.stillPng)
		await writeStillForCheck("code-long-line.png", still)
	}
})

// A long source line wraps onto two rows. Compare the actual glyphs with an older, unmarked excerpt.
test("only the focus line and its continuation change, with an orange line number", async () => {
	const filePath = "example.txt"
	const sourceLines = { startLine: 90, lines: ["before", "m".repeat(80), "after"] }
	const [plain] = await drawInspectionCodeStills({ filePath, sourceLines })
	const [focused] = await drawInspectionCodeStills({ filePath, sourceLines: { ...sourceLines, focusSourceLine: 91 } })
	if (!plain || !focused) {
		throw new Error("Expected a code page")
	}

	// The four rows are centered in the code area. Ignore the gutter when comparing weights.
	const pixels = (still: InspectionCodeStill): Promise<Buffer> => sharp(still.stillPng).removeAlpha().raw().toBuffer()
	const [before, after] = await Promise.all([pixels(plain), pixels(focused)])
	const orange = Buffer.from(toColorChannels(darkRoast.primary).channels)
	expect(before.includes(orange)).toBe(false)
	expect(after.includes(orange)).toBe(true)

	// Compare just the text to the right of the four-character line-number gutter.
	const changedRows = [false, false, false, false]
	const rowHeight = Math.round(36 * 1.45)
	const firstRowTop = 32 + (540 - changedRows.length * rowHeight) / 2
	const textLeft = 56 + Math.ceil(4 * 36 * 0.6)
	for (let y = firstRowTop; y < firstRowTop + changedRows.length * rowHeight; y++) {
		// mark the row of each pixel line whose text differs
		const start = (y * 1280 + textLeft) * 3
		const end = (y + 1) * 1280 * 3
		if (!before.subarray(start, end).equals(after.subarray(start, end))) {
			changedRows[Math.floor((y - firstRowTop) / rowHeight)] = true
		}
	}
	expect(changedRows).toEqual([false, true, true, false])
})

// the lower third names the file and the lines shown, and a sketch's names "Sketch" and the file
test("the lower thirds name the shown lines and the sketch", async () => {
	// a code still of lines 41 to 55 of a finding whose range runs from 30 to 80
	const sourceLines = toInspectionSourceLines({
		fileText: toNumberedFileText(100),
		startLine: 30,
		endLine: 80,
		focusSourceLine: 48,
	})
	const codeStills = await drawInspectionCodeStills({ filePath: "src/orders/listOrders.ts", sourceLines })
	expect(codeStills.map((still) => still.lowerThirdText)).toEqual([
		{ title: "src/orders/listOrders.ts", detail: "Lines 41 to 47" },
		{ title: "src/orders/listOrders.ts", detail: "Lines 48 to 55" },
	])

	// the sketch's still
	const fixSketchStills = await drawInspectionFixSketchStills({
		filePath: "src/orders/listOrders.ts",
		fixSketch: "const lines = await loadOrderLines(orderIds)",
	})
	expect(fixSketchStills[0]?.lowerThirdText).toEqual({ title: "Sketch", detail: "src/orders/listOrders.ts" })
})

// a TypeScript, a Python, and a sketch still at the film's size, to look at by eye
test("the TypeScript, Python, and sketch stills are drawn at the film's size", async () => {
	// the TypeScript finding's lines and the Python finding's lines
	const typescriptStills = await drawInspectionCodeStills({
		filePath: "src/orders/listOrders.ts",
		sourceLines: toInspectionSourceLines({
			fileText: TYPESCRIPT_FIXTURE,
			startLine: 8,
			endLine: 22,
			focusSourceLine: 18,
		}),
	})
	const pythonStills = await drawInspectionCodeStills({
		filePath: "app/sessions.py",
		sourceLines: toInspectionSourceLines({ fileText: PYTHON_FIXTURE, startLine: 6, endLine: 18, focusSourceLine: 10 }),
	})

	// the TypeScript finding's fix sketch
	const fixSketchStills = await drawInspectionFixSketchStills({
		filePath: "src/orders/listOrders.ts",
		fixSketch: [
			"const orderIds = customerOrders.map((order) => order.id)",
			"const lines = await database.select().from(orderLines).where(inArray(orderLines.orderId, orderIds))",
			"const linesByOrderId = Map.groupBy(lines, (line) => line.orderId)",
		].join("\n"),
	})

	// The comment and loop stay together. The Python call stays with its arguments.
	expect(typescriptStills.map((still) => still.lowerThirdText.detail)).toEqual(["Lines 8 to 15", "Lines 16 to 22"])
	expect(pythonStills.map((still) => still.lowerThirdText.detail)).toEqual(["Lines 6 to 9", "Lines 10 to 18"])

	// Keep every source line on screen and retain a full-size frame for each page.
	for (const [name, pages] of [
		["typescript", typescriptStills],
		["python", pythonStills],
		["sketch", fixSketchStills],
	] as const) {
		expect(pages.length).toBeGreaterThan(0)
		for (const [index, still] of pages.entries()) {
			await expectFilmSize(still.stillPng)
			await writeStillForCheck(`code-${name}-${index}.png`, still)
		}
	}
})

// a Security still of a committed key shows the redaction mark and the key's last four characters, and every other line
// as it is
test("a Security still of a committed key shows only the redacted key", async () => {
	// the key's lines, with the key redacted and the region on the next line kept
	const sourceLines = toInspectionSourceLines({
		fileText: COMMITTED_KEY_FIXTURE,
		startLine: 1,
		endLine: 5,
		focusSourceLine: 4,
		inspectionKind: "security",
		findingType: "hardcodedSecret",
	})
	const fixtureLines = COMMITTED_KEY_FIXTURE.split("\n")
	expect(sourceLines.lines).toEqual([
		...fixtureLines.slice(0, 3),
		'const PAYMENT_API_KEY = "••••RcY4"',
		...fixtureLines.slice(4),
	])

	// a hardcoded secret's own literal is redacted even if the secret text pass would keep it
	const headerLines = ['const auth = "Bearer 8f2a91c4d7e3"', 'fetch(ordersUrl, { headers: { "x-auth": auth } })']
	const toHeaderSourceLines = (findingType: InspectionFindingType): string[] =>
		toInspectionSourceLines({
			fileText: headerLines.join("\n"),
			startLine: 1,
			endLine: 2,
			focusSourceLine: 1,
			inspectionKind: "security",
			findingType,
		}).lines
	expect(toHeaderSourceLines("hardcodedSecret")).toEqual(['const auth = "••••d7e3"', ...headerLines.slice(1)])

	// another issue's line keeps its text, with only the bearer token redacted
	expect(toHeaderSourceLines("secretExposure")).toEqual(['const auth = "Bearer ••••d7e3"', ...headerLines.slice(1)])

	// a literal after a quote that never closes and a long run of backslashes is still read and redacted
	const backslashLine = `const note = '${"\\".repeat(80)}; client.login("Qm9vbGVhbjpzZWNyZXQ")`
	const backslashLines = toInspectionSourceLines({
		fileText: backslashLine,
		startLine: 1,
		endLine: 1,
		focusSourceLine: 1,
		inspectionKind: "security",
		findingType: "hardcodedSecret",
	}).lines
	expect(backslashLines.join("\n")).not.toContain("Qm9vbGVhbjpzZWNyZXQ")

	// a password that counts only in an XML file is redacted on the focus line and on the lines around it
	const pomLines = toInspectionSourceLines({
		filePath: "pom.xml",
		fileText:
			"<properties>\n<db.password>Tr0ub4dor</db.password>\n<mail.password>hunter2!</mail.password>\n</properties>",
		startLine: 1,
		endLine: 4,
		focusSourceLine: 2,
		inspectionKind: "security",
		findingType: "hardcodedSecret",
	}).lines
	expect(pomLines.slice(1, 3)).toEqual(["<db.password>••••</db.password>", "<mail.password>••••</mail.password>"])

	// a password that is a word is redacted as a whole word, and a longer name that holds it stays
	const plainWordLines = toInspectionSourceLines({
		fileText: 'const libraryLogin = {\n  name: "library",\n  password: "library",\n}\nopen(library_page)',
		startLine: 1,
		endLine: 5,
		focusSourceLine: 3,
		inspectionKind: "security",
		findingType: "hardcodedSecret",
	}).lines
	expect(plainWordLines).toEqual([
		"const libraryLogin = {",
		'  name: "••••",',
		'  password: "••••",',
		"}",
		"open(library_page)",
	])

	// a key block across lines is redacted on each of its lines, so the line numbers stay
	const keyBlockLines = toInspectionSourceLines({
		fileText: [
			"const privateKey = `-----BEGIN PRIVATE KEY-----",
			"MIIEvQIBADANBgkqhkiG9w0BAQEFAASC",
			"-----END PRIVATE KEY-----`",
			"sign(privateKey)",
		].join("\n"),
		startLine: 2,
		endLine: 4,
		focusSourceLine: 2,
		inspectionKind: "security",
		findingType: "hardcodedSecret",
	})
	expect(keyBlockLines).toEqual({ startLine: 2, focusSourceLine: 2, lines: ["••••", "••••`", "sign(privateKey)"] })

	// the stored lines, the frames, and their lower thirds hold no key
	const codeStills = await drawInspectionCodeStills({ filePath: "src/billing/paymentClient.ts", sourceLines })
	expect(JSON.stringify([sourceLines, codeStills.map((codeStill) => codeStill.lowerThirdText)])).not.toContain(
		PAYMENT_KEY,
	)
	for (const [stillIndex, codeStill] of codeStills.entries()) {
		await expectFilmSize(codeStill.stillPng)
		await writeStillForCheck(`code-security-key-${stillIndex}.png`, codeStill)
	}
})

// a Security still of an injection shows its lines exactly as another kind's still does
test("a Security still of an injection shows its lines unchanged", () => {
	const injectionLines = { fileText: INJECTION_FIXTURE, startLine: 1, endLine: 5, focusSourceLine: 3 }
	const securityLines = toInspectionSourceLines({
		...injectionLines,
		inspectionKind: "security",
		findingType: "queryInjection",
	})
	expect(securityLines).toEqual(toInspectionSourceLines(injectionLines))
	expect(securityLines.lines).toEqual(INJECTION_FIXTURE.split("\n"))
})
