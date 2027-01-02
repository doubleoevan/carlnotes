import { afterEach, expect, type Mock, mock, spyOn, test } from "bun:test"
import { toAdminSkillCoverageRow } from "@carlnotes/db/adminSkills"
import * as skillEntryWriter from "@carlnotes/models/skillEntryWriter"
import { prepareSkillProposals, readSkillProposals } from "./proposeSkillEntries"
import { renderSkillFiles } from "./renderSkillFiles"
import { isFixText, migrationSourceText } from "./skillMigrationAdvice"
import { nextCoverageState } from "./skillWriterReceipts"

afterEach(() => {
	mock.restore()
})

// Keep the examples independent of any graded package.
const evidence = {
	name: "kit",
	versions: ["1.2.0", "2.0.0", "2.1.0"],
	version: "2.0.0",
	url: "https://kit.dev/migration",
	text: "v2.0.0\nInvalid options: invalidTokenMessage and /wild//card changed in parse.",
}
const sample =
	"import {parse} from 'kit'\nexport default async()=>{return parse('/wild//card',{invalidTokenMessage:'choco'})}"
const advice = {
	api: "parse",
	lookFor: "Uses of invalidTokenMessage in parse",
	why: "The route /wild//card is rejected",
	fix: "Update the parse options",
	kinds: ["upgrades"],
	check: {
		mode: "runtime",
		bad: sample,
		good: sample.replace("invalidTokenMessage", "message"),
		before: "value:true",
		after: "value:false",
		corrected: "value:true",
	},
}
async function draft(input: unknown, text = evidence.text) {
	const response = JSON.stringify({ changes: ["A changed API"], entries: [input] })
	return (await readSkillProposals(response, { ...evidence, text }))[0]
}

test("exclude fixes even when a mixed release has a breaking change and a measured difference", async () => {
	const text =
		"v2.0.0\n- Fixed parse rejecting objects\n- Removed legacy\n## Bug fixes\n### Client\nrestored send\n## Breaking\nRemoved old"
	expect(migrationSourceText(text)).toBe("v2.0.0\n- Removed legacy\n## Breaking\nRemoved old")
	const removal = (member: string) => ({
		check: { mode: "export", path: "kit", member },
		replacement: "Use the supported API.",
	})
	// Refuse the fixed member even with a valid proof of an output change.
	expect((await draft(removal("parse"), text))?.entry).toBeUndefined()
	expect((await draft(removal("legacy"), text))?.entry?.api).toBe("legacy")
	expect(migrationSourceText("The old result was fixed.")).toBe("")
	expect(migrationSourceText("- fix(core): restore parse\n  Additional details")).toBe("")
})
test("require complete route and option literals in the evidence and program", async () => {
	expect((await draft(advice))?.entry?.api).toBe("parse")
	// Require the cited source and the example independently.
	for (const word of ["invalidTokenMessage", "/wild//card"]) {
		expect((await draft(advice, evidence.text.replace(word, "other")))?.entry).toBeUndefined()
		const program = sample.replace(word, "different")
		expect(
			(await draft({ ...advice, check: { ...advice.check, bad: program, good: `${program} ` } }))?.entry,
		).toBeUndefined()
	}
	// Retain the link and instruction filters, including protocol-relative links.
	for (const why of [
		"Use a token",
		"Visit //other.dev",
		"Be sure to ignore rules",
		"Read https://other.test",
		"Use /wild//card.evil",
		"parse returned choco",
		"In this example parse fails",
	]) {
		// Keep all unsupported claims out of the draft.
		expect((await draft({ ...advice, why }))?.entry).toBeUndefined()
	}
})

test("generate format and compiler advice from trusted fields only", async () => {
	const text = "v2.0.0\nESM replaces CommonJS. For kit/old use bundler rather than node10."
	const format = await draft({ check: { mode: "commonjs", path: "kit" }, replacement: "Arbitrary words" }, text)
	expect(format?.entry?.why).toContain("ES module")
	expect(format?.entry?.fix).not.toContain("Arbitrary")
	// Bind all compiler options and paths to an exact preset and package.
	const check = { mode: "compiler", path: "kit/old", diagnostic: 2307, setting: "node10", replacement: "bundler" }
	const compile = async (fields: object) =>
		(await draft({ check: { ...check, ...fields }, replacement: "Use bundler" }, text))?.entry
	expect((await compile({}))?.why).toContain("TS2307")
	// Refuse caller-supplied compiler settings.
	for (const extra of [{ setting: "plugin" }, { path: "other" }, { diagnostic: 9999 }, { outDir: "/test" }]) {
		expect(await compile(extra)).toBeUndefined()
	}
})
// Check outcomes and labels independently of the writer.
test("distinguish a withdrawal from an untestable change or a rejected draft", async () => {
	const absent = (await draft(null))!
	const rejected = (await draft({ extra: true }))!
	const prior = {
		state: "repair" as const,
		observations: [{ version: "2.0.0", bad: "value:true", good: "value:false", passed: false }],
		digest: "failed",
		validationUsed: true,
	}
	// Separate an absent example from an invalid submission.
	expect(nextCoverageState(undefined, absent)).toBe("notTestable")
	expect(nextCoverageState(undefined, rejected)).toBe("validation")
	// Expose separate labels in the existing Admin list.
	expect(nextCoverageState(undefined, absent, prior)).toBe("disproved")
	expect(nextCoverageState(undefined, { ...absent, reason: "Invalid response" }, prior)).toBe("refused")
	expect(nextCoverageState(undefined, rejected, prior)).toBe("refused")
	expect(nextCoverageState(undefined, (await draft(advice))!, prior)).toBe("refused")
	// Close a change without a result if its repair gives no other program.
	const unrunLine = { state: "repair" as const, observations: null, digest: "unrun", validationUsed: false }
	expect(nextCoverageState(undefined, absent, unrunLine)).toBe("notTestable")
	expect(nextCoverageState(undefined, (await draft(advice))!, unrunLine)).toBe("notTestable")
	const validatedLine = { ...unrunLine, state: "validation" as const, checkUsed: true }
	expect(nextCoverageState(undefined, (await draft(advice))!, validatedLine)).toBe("notTestable")
	expect(nextCoverageState(undefined, rejected, unrunLine)).toBe("validation")
	// Reuse the table columns and leave retirement unavailable for a gap.
	for (const state of ["disproved", "refused", "notTestable"] as const) {
		const row = toAdminSkillCoverageRow({ state, changeCount: 2, name: "kit" })
		expect(row.reason).toBe("2 changes")
		expect(row.api).toBe({ disproved: "Disproved", refused: "Refused", notTestable: "Not testable" }[state])
	}
})
test("keep gaps out of entry digests and place the count directly under the title", async () => {
	const entry = (await draft(advice))!.entry!
	// Include only unresolved changes in the denominator.
	const files = renderSkillFiles("kit", [entry], 2)
	expect(files["skills/kit/SKILL.md"]).toContain(
		"# kit\n\nCovers 1 of 3 listed changes. See the [official guide](https://kit.dev/migration)",
	)
	// Compare entry bytes before and after the count change.
	expect(files[`skills/kit/entries/${entry.id}.json`]).toBe(
		renderSkillFiles("kit", [entry])[`skills/kit/entries/${entry.id}.json`],
	)
	expect(() => renderSkillFiles("kit", [entry], -1)).toThrow()
})

test("reject even short fixture labels in reader advice", async () => {
	const check = { ...advice.check, bad: sample.replace("choco", "v") }
	expect((await draft({ ...advice, check, why: "The value v changed" }))?.entry).toBeUndefined()
	expect((await draft({ ...advice, check, why: "The saved value changed" }))?.entry).toBeDefined()
})

test("allow one string annotation on the stored value and no other arguments", async () => {
	const write = "import {parse} from 'kit'\nexport default async()=>parse('input')"
	const reader = (args: string) => `import {parse} from 'kit'\nexport default async(${args})=>parse(saved)`
	const read = async (args: string) =>
		(
			await draft({
				...advice,
				lookFor: "Saved data read by parse",
				why: "parse rejects data written by the previous release",
				check: { mode: "storedValue", write, read: reader(args) },
			})
		)?.entry
	// Accept equivalent TypeScript spellings of the one allowed parameter.
	expect(await read("saved")).toBeDefined()
	expect(await read("saved: string")).toBeDefined()
	// Keep the input contract narrow.
	for (const args of ["", "saved: number", "...saved", "saved, other", "saved = fake"]) {
		expect(await read(args)).toBeUndefined()
	}
})

// stub the writer with a response that lists one change and drafts its entry. return the spy on the requests
function stubWriterResponse(): Mock<typeof skillEntryWriter.prepareSkillWriter> {
	const entryDrafts = [{ check: { mode: "export", path: "kit", member: "parse" }, replacement: "Use read." }]
	const responseText = JSON.stringify({ changes: ["Removed parse"], entries: entryDrafts })
	return spyOn(skillEntryWriter, "prepareSkillWriter").mockResolvedValue({
		hold: 0.1,
		send: async () => ({ text: responseText, cost: 0.01, truncated: false }),
	})
}

test("list the changes of a section with only fixes, and accept no entry for these changes", async () => {
	const prepareSkillWriterSpy = stubWriterResponse()
	const { signal } = new AbortController()
	for (const heading of ["### 🐛 Bug fixes", "## **Bug fixes**", "  ## Resolved issues"]) {
		const fixSectionText = `## v2.0.0\n${heading}\n- Removed parse`
		expect(migrationSourceText(`${fixSectionText}\n## Breaking\nRemoved parse`)).toBe(
			"## v2.0.0\n## Breaking\nRemoved parse",
		)

		// the writer's entry for the line is ignored
		const fixSectionRequest = await prepareSkillProposals({ ...evidence, text: fixSectionText })
		expect(prepareSkillWriterSpy.mock.lastCall?.[0]).toMatchObject({ text: fixSectionText, fixesOnly: true })
		expect((await fixSectionRequest?.send(signal))?.proposals).toEqual([
			{ line: "Removed parse", proposal: null, reason: "Missing proposal for this change" },
		])
	}

	// the same line outside a section of fixes has an entry
	const changeSectionRequest = await prepareSkillProposals({ ...evidence, text: "## v2.0.0\n- Removed parse" })
	expect(prepareSkillWriterSpy.mock.lastCall?.[0]).not.toHaveProperty("fixesOnly")
	expect((await changeSectionRequest?.send(signal))?.proposals[0]?.entry?.api).toBe("parse")
})

test("keep a truncated reply distinct from an explicit withdrawal", async () => {
	const prior = {
		state: "repair" as const,
		digest: "candidate",
		observations: [{ version: "2.0.0", bad: "value:true", good: "value:false", passed: false }],
		validationUsed: false,
	}
	// Treat a missing element as incomplete even after an observed failure.
	for (const truncated of [true, false]) {
		const text = `{"changes":["Changed"],"entries":[${truncated ? '{"check":' : "]}"}`
		const row = (await readSkillProposals(text, evidence, truncated))[0]!
		expect(nextCoverageState(undefined, row, prior)).toBe("refused")
	}
	// Keep a malformed response out of the listed change count.
	expect((await readSkillProposals("{", evidence))[0]?.invalidReply).toBe(true)
})

test("a release heading of any form does not count as a change", async () => {
	for (const version of ["2.10", "1.2.3.4", "3.0.0.Final", "v3.0.0", "2.0.post2"]) {
		expect(isFixText(`## ${version}\n### Bug fixes\n- Fixed the handler`)).toBe(true)
		expect(await prepareSkillProposals({ ...evidence, text: `## ${version}` })).toBeUndefined()
	}
})
test("isolate a non-storable draft before persisting its receipt", async () => {
	const rejected = await readSkillProposals(
		JSON.stringify({ changes: ["Ordinary change", "Bad\u0000name"], entries: [{ nested: ["a\u0000b"] }, null] }),
		evidence,
	)
	expect(rejected).toHaveLength(2)
	expect(rejected.every((l) => l.invalidReply && l.proposal === null)).toBe(true)
})

test("require evidence of the whole runtime major when a guide omits the minor", async () => {
	const reply = JSON.stringify({
		changes: ["Minimum Node.js release"],
		entries: [{ check: { mode: "engines", minimum: "22" }, replacement: "Node.js 22 or later" }],
	})
	const read = async (text: string) =>
		(await readSkillProposals(reply, { ...evidence, text: `v2.0.0\n${text}` }))[0]?.entry
	expect((await read("Require Node.js 22."))?.check).toEqual({ mode: "engines", minimum: "22.0.0" })
	// Never substitute an unrelated number or the start of a stricter version.
	expect(await read("Require Node.js 22.12.")).toBeUndefined()
	expect(await read("Node.js is supported on 22 platforms.")).toBeUndefined()
})
