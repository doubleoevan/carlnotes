import { expect, test } from "bun:test"
import { fitSkillWriterBody, skillWriterHold, skillWriterTemplate } from "@carlnotes/models/skillEntryWriter"
import { readSkillProposals } from "./proposeSkillEntries"
import { skillDigest } from "./renderSkillFiles"
import { validateSkillReport } from "./skillCheckReport"
import { fitsSkillBudget } from "./skillWriterReceipts"

const prices = {
	inputCostPerToken: 4e-6,
	cacheReadInputTokenCost: 0.2e-6,
	cacheCreationInputTokenCost: 5e-6,
	outputCostPerToken: 20e-6,
}
test("reserve full Opus output and ceiling input before each call", () => {
	const original = skillWriterHold(12000, 13000, prices)
	const repair = skillWriterHold(12000, 3000, prices)
	expect(original).toBeCloseTo(0.40048, 5)
	expect(repair).toBeCloseTo(0.20048, 5)
	// Use the same remaining allowance for initial dispatch, validation and proof repairs.
	expect(fitsSkillBudget({ budget: 0.75, spent: original }, repair)).toBeTrue()
	expect(fitsSkillBudget({ budget: 0.75, spent: original + repair }, repair)).toBeFalse()
	expect(fitsSkillBudget({ budget: 3, spent: 2.9 }, repair)).toBeFalse()
	expect(() => skillWriterHold(36001, 1, prices)).toThrow()
	expect(() => skillWriterHold(80, 20, { ...prices, outputCostPerToken: 0 })).toThrow()
})

const versions = ["1.0.0", "2.0.0", "2.1.0"]
const evidence = {
	name: "widget",
	text: "v2.0.0 removed widget/legacy and Client.start.",
	version: "2.1.0",
	versions,
	url: "https://widget.test/upgrade",
}
const structural = { check: { mode: "import", path: "widget/legacy" }, replacement: "widget/new" }
const entry = (
	await readSkillProposals(JSON.stringify({ changes: ["Removed entry point"], entries: [structural] }), evidence)
)[0]!.entry!

test("derive metadata phrases and retain exact validation issues beside missing proposals", async () => {
	expect(entry.lookFor).toBe("Imports of widget/legacy.")
	expect(entry.why).toBe("The widget/legacy subpath no longer resolves.")
	const lines = await readSkillProposals(
		JSON.stringify({
			changes: ["Method removed", "Forged", "Missing"],
			entries: [
				{ check: { mode: "export", path: "widget", member: "Client.prototype.start" }, replacement: "New client" },
				{ ...structural, why: "Unsupported claim" },
			],
		}),
		evidence,
	)
	expect(lines[0]?.entry?.lookFor).toContain("Client.prototype.start")
	expect(lines[1]?.reason).toContain("why")
	expect(lines[2]?.reason).toContain("Missing proposal")
})

test("tie observed failures to their exact report, version order and first mismatch", () => {
	const head = "a".repeat(40)
	const invocation = { repository: 13, run: 1, attempt: 2, pr: 11, head }
	const folder = { slug: "widget", tree: "tree" }
	const expected = { ...invocation, ...folder, entries: [entry], success: false }
	const samples = versions.map((version, i) => ({
		version,
		bad: i === 2 ? "false" : "true",
		good: null,
		passed: i !== 1,
	}))
	// Alter one part of a valid report at a time.
	const check = (observations: unknown) => {
		const result = { id: entry.id, digest: skillDigest(entry), versions, status: "failed", at: "2.0.0", observations }
		return validateSkillReport(
			{
				...invocation,
				event: "pull_request",
				base: head,
				toolchain: "bun-1.4.4-ts-5.9.3",
				reports: [{ ...folder, results: [result] }],
			},
			expected,
		)
	}
	expect(check(samples).results[0]?.observations).toEqual(samples)
	expect(() => check(samples.toReversed())).toThrow()
	expect(() => check(samples.slice(0, 2))).toThrow()
	expect(() => check(samples.map((s) => ({ ...s, passed: true })))).toThrow()
	expect(() => check(samples.map((s) => ({ ...s, bad: "a".repeat(513) })))).toThrow()
})

test("fit a long follow-up by shortening duplicate focus hints without trimming evidence", () => {
	const text = "å".repeat(14950)
	const sections = Array.from({ length: 14 }, (_, index) => `section ${index}${"x".repeat(350)}`)
	const focus = { pass: 2 as const, sections, covered: Array(45).fill("OldMethod".repeat(9)) }
	const body = fitSkillWriterBody({ registry: "npm", text, focus }, JSON.stringify)
	const decoded = JSON.parse(body)
	// Preserve every target and the source under the original byte ceiling.
	expect(Buffer.byteLength(body)).toBeLessThanOrEqual(36000)
	expect(decoded.text).toBe(text)
	expect(decoded.focus.sections).toHaveLength(sections.length)
	expect(decoded.focus.sections[13]).toStartWith("section 13")
	expect(decoded.focus.pass).toBe(2)
	// Never let focus compaction silently clip an oversized guide.
	const oversized = fitSkillWriterBody({ registry: "npm", text: text + text, focus }, JSON.stringify)
	expect(() => skillWriterHold(Buffer.byteLength(oversized), 13000, prices)).toThrow()
})

test("scope trait guidance to Rust before inserting untrusted evidence", () => {
	const source = "Shared\n<!-- rust-checks -->\nTrait call\n<!-- /rust-checks -->\n\nCommon"
	expect(skillWriterTemplate(source, "cargo")).toContain("Trait call")
	expect(skillWriterTemplate(source, "npm")).toBe("Shared\nCommon")
	expect(skillWriterTemplate(source, "go")).toBe("Shared\nCommon")
})
