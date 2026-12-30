import { inspectionKinds } from "@carlnotes/contracts/enums"
import {
	type SkillEntry,
	type SkillRegistry,
	skillFact,
	skillLanguages,
	skillPackageKey,
} from "@carlnotes/contracts/packageSkills"
import { prepareSkillWriter } from "@carlnotes/models/skillEntryWriter"
import { z } from "zod"
import { toMajorVersion, toVersionRules } from "../inspections/packageVersions"
import { toSourceReaderPath } from "../inspections/sourceReader"
import { skillContainsVersion, skillDigest, verifiedSkillEntry } from "./renderSkillFiles"
import { checkSkillLiterals } from "./skillAdviceChecks"
import { isStructuralDraft, sourceNamesApi, structuralSkillAdvice } from "./skillEvidenceRules"
import { incompleteSkillAnswer, needsSkillRewrite, type SkillReadFocus, sameSkillRewrite } from "./skillGuideReads"
import type { SkillEvidence } from "./skillGuideSources"
import { checkMigrationAdvice, migrationSourceText } from "./skillMigrationAdvice"
import { completeSkillDrafts } from "./skillWriterResponse"

const skillWriterResponse = z.strictObject({
	changes: z.array(z.string().trim().min(1).max(160)).max(24),
	entries: z.array(z.unknown()).max(24),
})

export type SkillProposal = {
	line: string
	proposal: unknown
	entry?: SkillEntry
	reason?: string
	invalidReply?: true
}
export type SkillRepair = { line: string; proposal: unknown; reason: string; observations?: unknown }

// Bind each change to the cited introduction and the available stable endpoints.
function skillReleaseBounds(evidence: SkillEvidence) {
	if (evidence.registry && evidence.registry !== "npm") {
		const { isStableVersion, compareVersions } = toVersionRules(evidence.registry)
		const header = evidence.text.split("\n").slice(0, 2).join(" ")
		const major = toMajorVersion(evidence.version)
		// Require a named release tag, an exact pin, or the explicit target major in the heading.
		const pins = evidence.versions.filter(isStableVersion).sort(compareVersions)
		const tag = pins.find(
			(pin) => evidence.url.endsWith(`/releases/tag/${pin}`) || evidence.url.endsWith(`/releases/tag/v${pin}`),
		)
		const labels = Array.from(header.matchAll(/\bv?(\d+(?:\.\d+)*)\b/gi), (m) => m[1]!)
		const target = labels.filter((v) => toMajorVersion(v) === major).at(-1)
		const first =
			tag ??
			(target && pins.find((v) => v.replace(/^v/, "") === target || v.replace(/^v/, "").startsWith(`${target}.`)))
		// Require a real boundary with an older release.
		if (!first || !pins.some((v) => compareVersions(v, first) < 0)) {
			throw Error("Missing release or predecessor")
		}
		const upper = `${(evidence.registry === "go" ? "v" : "") + (toMajorVersion(first) + 1)}.0.0`
		return { range: `>=${first} <${upper}`, changedAt: first }
	}
	// Match the npm release headings and tags.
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
	const advice = `${lookFor} ${why}`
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
		names.add(`${receiver}.${api}`)
	}
	// Apply all the existing reference, length, prose and observation checks to the qualified name.
	if (names.size === 1) {
		fact.api = [...names][0]!
	}
}

function toSkillEntry(value: unknown, evidence: SkillEvidence, changeLine: string): SkillEntry {
	const structural = isStructuralDraft(value)
	const input = structural ? structuralSkillAdvice(value, evidence.registry) : value
	if (!input || typeof input !== "object") {
		throw Error("Missing proposal for this change")
	}
	// Derive immutable release bounds before checking the program.
	const fact = skillFact.parse(limitSkillMajor({ ...skillReleaseBounds(evidence), ...input }))
	if (!structural && !("bad" in fact.check) && fact.check.mode !== "storedValue") {
		throw Error("Give only check and replacement for a structural fact")
	}
	// Use the exact source-supported version and package.
	normalizeObservations(fact)
	qualifySkillApi(fact, evidence)
	const first = fact.range.slice(2).split(" ")[0]!
	const registry = evidence.registry ?? "npm"
	// Locate the last stable release in the selected registry.
	const latest = evidence.versions
		.filter((v) => skillContainsVersion({ registry, range: fact.range }, v))
		.sort(toVersionRules(registry).compareVersions)
		.at(-1)
	if (!latest || first !== skillReleaseBounds(evidence).changedAt || fact.changedAt !== first) {
		throw Error("Unsupported change boundary")
	}
	// Bind the stable identity to an API actually named by this source.
	if (!sourceNamesApi(evidence, fact)) {
		throw Error("The source does not name this API or minimum")
	}
	// Bind exceptional literals to both the source and checked code.
	checkSkillLiterals(fact, evidence.text)
	checkMigrationAdvice(fact, evidence.text)
	// Keep separate changes to the same API while a repair keeps the original change line.
	const identity = [skillPackageKey({ registry, name: evidence.name }), skillEntrySubject(fact), first]
	if (fact.check.mode === "example") {
		identity.push(changeLine)
	}
	// Keep type diagnostics distinct from runtime behavior.
	if (fact.check.mode === "runtime" || fact.check.mode === "types") {
		identity.push(fact.check.mode, changeLine)
	}
	const id = skillDigest(identity).slice(0, 32)
	const entry = verifiedSkillEntry({
		...fact,
		id,
		name: evidence.name,
		registry,
		source: evidence.url,
		checkedThrough: latest,
	})
	// Parse the source only after the shared input checks.
	if (entry.check.mode === "example") {
		parseLanguageExample(entry.check.language ?? registry, entry.check.bad)
		parseLanguageExample(entry.check.language ?? registry, entry.check.good)
	}
	return entry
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

// Preserve each coverage line even when its proposal cannot be used.
export function readSkillProposals(
	text: string,
	evidence: SkillEvidence,
	truncated = false,
	originalLine?: string,
): SkillProposal[] {
	let parsed: z.infer<typeof skillWriterResponse>
	try {
		parsed = skillWriterResponse.parse(
			truncated ? completeSkillDrafts(text) : JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")),
		)
	} catch (error) {
		return [
			{
				invalidReply: true,
				line: "Incomplete coverage response",
				proposal: null,
				reason: proposalRejectionReason(error),
			},
		]
	}
	// Exclude corrections from validation, including replayed drafts.
	evidence = { ...evidence, text: migrationSourceText(evidence.text) }
	// Refuse extra entries without an associated change.
	if (parsed.entries.length > parsed.changes.length) {
		return [{ invalidReply: true, line: "Unmatched entries", proposal: null, reason: "An entry has no change line" }]
	}
	return parsed.changes.map((line, index) => {
		const proposal = parsed.entries[index] ?? null
		if (!canStoreSkillDraft(line, proposal)) {
			return {
				invalidReply: true as const,
				line: "Invalid coverage data",
				proposal: null,
				reason: "Unsupported draft text",
			}
		}
		try {
			if (
				/[^\x20-\x7e]|https?:|www\.|\b(?:ignore|disregard|override|instructions?|prompt|password|credentials?|secrets?)\b/i.test(
					line,
				)
			) {
				throw Error("Untrusted change line")
			}
			// Do not treat an omitted or truncated entry as an explicit withdrawal.
			if (index >= parsed.entries.length) {
				throw Error("Missing proposal in incomplete response")
			}
			// Validate each remaining line independently.
			const entry = toSkillEntry(proposal, evidence, originalLine ?? line)
			return { line, proposal, entry }
		} catch (error) {
			return { line, proposal, reason: proposalRejectionReason(error) }
		}
	})
}

// Protect Postgres text and JSON from NUL and unpaired surrogates in untrusted responses.
function canStoreSkillDraft(line: string, proposal: unknown) {
	try {
		const json = JSON.stringify([line, proposal])
		return !/\\u(?:0000|d[89a-f][a-f0-9]{2})/i.test(json)
	} catch {
		return false
	}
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
		case "modifier":
			return `${api}.${check.modifier}`
		case "storedValue":
			return `${api}.storedValue`
		// Distinguish compiler and module checks on the same path.
		case "commonjs":
			return `${check.path}.commonjs`
		case "compiler":
			return [check.path, check.setting, check.diagnostic].join(".")
		// Keep import and member removal identities stable.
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
	if (check.mode === "runtime" || check.mode === "example") {
		for (const key of ["after", "before", "corrected"] as const) {
			check[key] = check[key].replace(/^(value|error):\s+/, "$1:")
		}
	}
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

export function skillMigrationText(text: string) {
	return migrationSourceText(skillSourceFacts(text.replaceAll("\u0000", "")))
}

/** Reserve an exact request, then return the original line even if its repair changes wording. */
export async function prepareSkillProposals(
	evidence: SkillEvidence,
	repair?: SkillRepair,
	focus?: SkillReadFocus,
	retry = 0,
) {
	const source = { ...evidence, text: skillMigrationText(evidence.text) }
	if (!source.text) {
		return
	}
	// Reserve writer capacity only for usable excerpts.
	const request = await prepareSkillWriter(
		{
			name: source.name,
			registry: source.registry ?? "npm",
			language: skillLanguages[source.registry ?? "npm"],
			text: source.text,
			version: source.version,
			...(!repair && focus ? { focus } : {}),
			...(retry ? { incompleteAttempt: retry } : {}),
		},
		repair && needsSkillRewrite(repair.reason) ? { ...repair, rewriteOnly: true } : repair,
		inspectionKinds,
	)
	if (!request) {
		return
	}
	return {
		hold: request.hold,
		async send(signal: AbortSignal, key?: string) {
			const { text, cost, truncated } = await request.send(signal, key)
			let proposals = readSkillProposals(text, source, truncated, repair?.line)
			if (incompleteSkillAnswer(truncated, proposals, repair)) {
				return { proposals: [] as SkillProposal[], cost, empty: !text.trim(), incomplete: true }
			}
			if (repair) {
				// Keep the original change even when the suggested wording differs.
				const single = proposals[0]
				if (single?.entry && needsSkillRewrite(repair.reason) && !sameSkillRewrite(repair.proposal, single.proposal)) {
					return {
						proposals: [{ line: repair.line, proposal: null, reason: "Changed the check during a text rewrite" }],
						cost,
						empty: false,
						incomplete: false,
					}
				}
				proposals = single
					? [{ ...single, line: repair.line }]
					: [{ line: repair.line, proposal: null, reason: "Expected a single repair" }]
			}
			return { proposals, cost, empty: !text.trim(), incomplete: false }
		},
	}
}

// Let the source reader parse the expression without opening any package.
function parseLanguageExample(grammarKey: SkillRegistry | "kotlin", expression: string) {
	const result = Bun.spawnSync([toSourceReaderPath(), "--parse-skill-example", grammarKey], {
		stdin: new TextEncoder().encode(expression),
		env: {},
		timeout: 2000,
		stdout: "ignore",
		stderr: "ignore",
	})
	if (!result.success) {
		throw Error("Expected one valid expression in the package language")
	}
}
