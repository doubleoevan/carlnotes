import { inspectionKinds } from "@carlnotes/contracts/enums"
import { type SkillEntry, skillFact } from "@carlnotes/contracts/packageSkills"
import { prepareSkillWriter } from "@carlnotes/models/skillEntryWriter"
import { z } from "zod"
import { skillDigest, verifiedSkillEntry } from "./renderSkillFiles"
import type { SkillEvidence } from "./skillGuideSources"

const skillWriterResponse = z.strictObject({
	changes: z.array(z.string().trim().min(1).max(160)).max(24),
	entries: z.array(z.unknown()).max(24),
})
const structuralInput = z.strictObject({ check: skillFact.shape.check, replacement: skillFact.shape.fix })
export type SkillProposal = { line: string; proposal: unknown; entry?: SkillEntry; reason?: string }
export type SkillRepair = { line: string; proposal: unknown; reason: string; observations?: unknown }

// Derive both phrases from exactly the fact that the verifier will read.
function structuralSkillAdvice(value: unknown) {
	const { check, replacement } = structuralInput.parse(value)
	const common = { fix: replacement, check, kinds: ["upgrades"] }
	switch (check.mode) {
		case "import":
			return {
				...common,
				api: check.path,
				lookFor: `Imports of ${check.path}.`,
				why: `The ${check.path} subpath no longer resolves.`,
			}
		case "export":
			return {
				...common,
				api: check.member,
				lookFor: `Uses of ${check.member}.`,
				why: `${check.member} was removed.`,
			}
		case "engines":
			return {
				...common,
				api: "engines",
				lookFor: `Node.js below ${check.minimum}.`,
				why: `Node.js ${check.minimum} is required.`,
			}
		default:
			throw Error("Runtime and type changes require examples and advice")
	}
}

// Bind each change to the cited introduction and the available stable endpoints.
function skillReleaseBounds(evidence: SkillEvidence) {
	const header = evidence.text.split("\n").slice(0, 2).join(" ")
	const labels = Array.from(header.matchAll(/\bv?(\d+\.\d+\.\d+)\b/gi), (match) => match[1]!)
	const explicit = labels.filter((version) => evidence.versions.includes(version)).at(-1)
	const major = header.match(/\bv(\d+)(?:\.0)?\b/i)?.[1]
	// Prefer the version of a verified release over numbers mentioned in its notes.
	const tag = evidence.url.match(/\/releases\/tag\/v?(\d+\.\d+\.\d+)$/)?.[1]
	const first = tag ?? explicit ?? (major && !labels.length ? `${major}.0.0` : "")
	if (!evidence.versions.includes(first)) {
		throw Error("No published change boundary")
	}
	return { range: `>=${first} <${Number(first.split(".")[0]) + 1}.0.0`, changedAt: first }
}

// Qualify a short method only when the complete call is present in source, example and advice.
function qualifySkillApi(fact: z.infer<typeof skillFact>, evidence: SkillEvidence) {
	const { api, check, lookFor, why } = fact
	if (!/^[A-Za-z_$][\w$]?$/.test(api) || !("bad" in check)) {
		return
	}
	// Require a complete word in the public advice as well as the package reference.
	const advice = lookFor + " " + why
	const words: string[] = advice.match(/[\w$]+/g) ?? []
	if (!words.includes(api)) {
		return
	}
	// Require exactly one named receiver and no arguments that could alter its meaning.
	const matches = check.bad.matchAll(/\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\(\)\.([\w$]+)\(/g)
	const names = new Set<string>()
	for (const [call, receiver, member] of matches) {
		if (member !== api || !receiver || !evidence.text.includes(call) || !advice.includes(receiver)) {
			continue
		}
		names.add(receiver + "." + api)
	}
	// Apply all the existing reference, length, prose and observation checks to the qualified name.
	if (names.size === 1) {
		fact.api = [...names][0]!
	}
}

function toSkillEntry(value: unknown, evidence: SkillEvidence): SkillEntry {
	const structural = typeof value === "object" && value !== null && "replacement" in value
	const input = structural ? structuralSkillAdvice(value) : value
	if (!input || typeof input !== "object") {
		throw Error("Missing proposal for this change")
	}
	// Derive immutable release bounds before checking the program.
	const fact = skillFact.parse(limitSkillMajor({ ...skillReleaseBounds(evidence), ...input }))
	if (!structural && !("bad" in fact.check)) {
		throw Error("Give only check and replacement for a structural fact")
	}
	// Use the exact source-supported version and package.
	normalizeObservations(fact)
	qualifySkillApi(fact, evidence)
	const first = fact.range.slice(2).split(" ")[0]!
	const latest = evidence.versions.filter((v) => Bun.semver.satisfies(v, fact.range)).at(-1)
	if (!latest || first !== skillReleaseBounds(evidence).changedAt || fact.changedAt !== first) {
		throw Error("Unsupported change boundary")
	}
	// Bind the stable identity to an API actually named by this source.
	if (!sourceNamesApi(evidence, fact)) {
		throw Error("The source does not name this API or minimum")
	}
	// Keep a diagnostic and a runtime change on the same API as independent entries.
	const identity = [evidence.name, skillEntrySubject(fact), first]
	if (fact.check.mode === "types") {
		identity.push(fact.check.mode)
	}
	const id = skillDigest(identity).slice(0, 32)
	return verifiedSkillEntry({
		...fact,
		id,
		name: evidence.name,
		registry: "npm",
		source: evidence.url,
		checkedThrough: latest,
	})
}

function proposalRejectionReason(error: unknown) {
	if (error instanceof z.ZodError) {
		return error.issues
			.map((issue) => `${issue.path.join(".")} ${issue.message}`)
			.join(" | ")
			.slice(0, 800)
	}
	// Keep a bounded explanation for non-schema failures.
	return error instanceof Error ? error.message.slice(0, 800) : "Invalid proposal"
}

// Find the end of each complete value without trusting delimiters inside JSON strings.
function* entryDelimiters(text: string, offset: number) {
	let depth = 0,
		quoted = false
	for (let i = offset; i < text.length; i++) {
		const c = text[i]
		if (quoted && c === "\\") {
			i++
			continue
		}
		// Skip delimiters inside quoted strings.
		if (c === '"') {
			quoted = !quoted
		}
		if (quoted) {
			continue
		}
		// Yield only separators in the outer entries array.
		if (depth === 0 && (c === "," || c === "]")) {
			yield i
		}
		// Track nesting in argument objects and arrays.
		depth += Number("{[".includes(c!)) - Number("}]".includes(c!))
	}
}

// Salvage only complete JSON values from a completion cut off at its token limit.
function completeSkillDrafts(text: string) {
	const start = /^\s*\{\s*"changes"\s*:\s*(\[[\s\S]*?\])\s*,\s*"entries"\s*:\s*\[/.exec(text)
	if (!start) {
		throw Error("Missing change list")
	}
	const changes = JSON.parse(start[1]!)
	const entries: unknown[] = []
	let boundary = start[0].length
	// Drop the unfinished tail and keep missing positions as gaps.
	for (const index of entryDelimiters(text, boundary)) {
		entries.push(JSON.parse(text.slice(boundary, index)))
		if (text[index] === "]") {
			break
		}
		// Move to the next top-level JSON value.
		boundary = index + 1
	}
	return { changes, entries }
}

// Preserve each coverage line even when its proposal cannot be used.
export function readSkillProposals(text: string, evidence: SkillEvidence, truncated = false): SkillProposal[] {
	let parsed: z.infer<typeof skillWriterResponse>
	try {
		parsed = skillWriterResponse.parse(
			truncated ? completeSkillDrafts(text) : JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")),
		)
	} catch (error) {
		return [{ line: "Incomplete coverage response", proposal: null, reason: proposalRejectionReason(error) }]
	}
	// Refuse extra entries without an associated change.
	if (parsed.entries.length > parsed.changes.length) {
		return [{ line: "Unmatched entries", proposal: null, reason: "An entry has no change line" }]
	}
	return parsed.changes.map((line, index) => {
		const proposal = parsed.entries[index] ?? null
		try {
			if (
				/[^\x20-\x7e]|https?:|www\.|\b(?:ignore|disregard|override|instructions?|prompt|password|credentials?|secrets?)\b/i.test(
					line,
				)
			) {
				throw Error("Untrusted change line")
			}
			// Validate each remaining line independently.
			const entry = toSkillEntry(proposal, evidence)
			return { line, proposal, entry }
		} catch (error) {
			return { line, proposal, reason: proposalRejectionReason(error) }
		}
	})
}

// Narrow an explicit lower bound to the source major before validating it.
function limitSkillMajor(value: unknown): unknown {
	if (!value || typeof value !== "object" || !("range" in value) || typeof value.range !== "string") {
		return value
	}
	// Preserve an existing upper endpoint or any unsupported syntax for strict validation.
	const lower = /^>=(\d{1,9})\.\d+\.\d+$/.exec(value.range)
	if (!lower) {
		return value
	}
	return { ...value, range: `${value.range} <${Number(lower[1]) + 1}.0.0` }
}

/** Keep retirement independent of prose and the checked endpoint while preserving API case. */
export function skillEntrySubject({ api, check }: z.infer<typeof skillFact>) {
	switch (check.mode) {
		case "import":
			return check.path
		case "export":
			return `${check.path}.${check.member}`
		// Use the stable metadata field independently of the observed minimum.
		case "engines":
			return "engines.node"
		default:
			return api
	}
}

// Trim separator whitespace without changing a quoted value.
function normalizeObservations({ check }: z.infer<typeof skillFact>) {
	if (check.mode === "runtime") {
		for (const key of ["after", "before", "corrected"] as const) {
			check[key] = check[key].replace(/^(value|error):\s+/, "$1:")
		}
	}
}

function sourceNamesApi(evidence: SkillEvidence, { api, check }: z.infer<typeof skillFact>) {
	// Require a shared API identifier with the cited source.
	const tokens = api.toLowerCase().split(/[^a-z0-9]+/)
	return check.mode === "engines"
		? /\bnode(?:\.js)?\b/i.test(evidence.text) &&
				evidence.text
					.match(/\b\d+\.\d+(?:\.\d+)?\b/g)
					?.some((value) => value === check.minimum || `${value}.0` === check.minimum)
		: tokens.some((word) => word.length >= 3 && evidence.text.toLowerCase().includes(word))
}

// Remove lines that address the reader as an agent before fencing the remaining evidence.
export function skillSourceFacts(text: string): string {
	return text
		.split(/\r?\n/)
		.filter(
			(line) =>
				!/\b(?:ignore|disregard|forget|override)\b.{0,60}\b(?:rules?|instructions?|prompts?|messages?|directives?)\b|\b(?:system|developer|assistant)\s*(?:prompt|message)?\s*:|\b(?:output|respond|return|reply)\s+only\b/i.test(
					line,
				),
		)
		.join("\n")
		.trim()
}

/** Reserve an exact request, then return the original line even if its repair changes wording. */
export async function prepareSkillProposals(evidence: SkillEvidence, repair?: SkillRepair) {
	const source = { ...evidence, text: skillSourceFacts(evidence.text) }
	const request = await prepareSkillWriter(
		{ name: source.name, text: source.text, version: source.version },
		repair,
		inspectionKinds,
	)
	return {
		hold: request.hold,
		async send(signal: AbortSignal, key?: string) {
			const { text, cost, truncated } = await request.send(signal, key)
			let proposals = readSkillProposals(text, source, truncated)
			if (repair) {
				// Keep the original change even when the suggested wording differs.
				const single = proposals.length === 1 ? proposals[0] : undefined
				proposals = single
					? [{ ...single, line: repair.line }]
					: [{ line: repair.line, proposal: null, reason: "Expected a single repair" }]
			}
			return { proposals, cost, empty: !text.trim() }
		},
	}
}
