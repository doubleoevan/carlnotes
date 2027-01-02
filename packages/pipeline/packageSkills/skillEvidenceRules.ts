import { skillFact } from "@carlnotes/contracts/packageSkills"
import { z } from "zod"
import { measuredSkillAdvice, toApiWithoutPackagePart } from "./languageSkillChecks"
import type { SkillEvidence } from "./skillGuideSources"

const structuralInput = z.strictObject({ check: skillFact.shape.check, replacement: skillFact.shape.fix.optional() })

export function isStructuralDraft(value: unknown) {
	return (
		typeof value === "object" &&
		value !== null &&
		("replacement" in value || ("check" in value && Object.keys(value).length === 1))
	)
}

// Derive both phrases from exactly the fact that the verifier will read.
export function structuralSkillAdvice(value: unknown, registry?: SkillEvidence["registry"]) {
	const { check, replacement } = structuralInput.parse(value)
	const isMeasuredCheck = ["removed", "minimum", "modifier"].includes(check.mode)
	if (isMeasuredCheck ? replacement !== undefined : !replacement) {
		throw Error(isMeasuredCheck ? "Provide only the native check" : "Missing replacement")
	}
	// Generate the public language advice from the check alone.
	const common = { fix: replacement, check, kinds: ["upgrades"] }
	const measured = measuredSkillAdvice(check, registry)
	if (measured) {
		return { ...common, ...measured }
	}
	switch (check.mode) {
		// Derive format and compiler advice exclusively from the check parameters.
		case "commonjs":
			return {
				...common,
				api: "CommonJS",
				lookFor: `Code that depends on a CommonJS build of ${check.path}.`,
				why: `The package entry point for ${check.path} now resolves to an ES module.`,
				fix: `Use the ES module build of ${check.path}.`,
			}
		case "compiler":
			return {
				...common,
				api: check.setting,
				lookFor: `TypeScript imports of ${check.path} under ${check.setting}.`,
				why: `The ${check.setting} configuration reports TS${check.diagnostic} for this import.`,
				fix:
					check.replacement === "bundler"
						? "Use bundler module resolution with ES modules."
						: "Use nodenext for module and moduleResolution.",
			}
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
		case "engines": {
			// Spell out a whole major so readers and the verifier see the same minimum.
			const minimum = /^\d+$/.test(check.minimum) ? `${check.minimum}.0.0` : check.minimum
			return {
				...common,
				check: { ...check, minimum },
				api: "engines",
				lookFor: `Node.js below ${minimum}.`,
				why: `Node.js ${minimum} is required.`,
			}
		}
		default:
			throw Error("Runtime and type changes require examples and advice")
	}
}

export function sourceNamesApi(evidence: SkillEvidence, { api, check }: z.infer<typeof skillFact>) {
	if (check.mode === "modifier" && !evidence.text.toLowerCase().includes(check.modifier)) {
		return false
	}
	// Match the exact terminal identifier, even in another namespace spelling.
	if (check.mode === "removed" || check.mode === "modifier") {
		const leaf = check.member.split(/::|\./).at(-1)!
		return evidence.text.split(/[^A-Za-z0-9_]+/).includes(leaf)
	}
	// Match the stated minimum to the release text.
	if (check.mode === "minimum") {
		return evidence.text.includes(check.minimum.replace(/\.0$/, ""))
	}
	// Compare the API without the part of the package, because the part alone names no API.
	const apiWithoutPackagePart = toApiWithoutPackagePart({ registry: evidence.registry ?? "npm", check, api })
	return sourceNamesOperation(evidence, { api: apiWithoutPackagePart, check })
}

function sourceNamesOperation(
	evidence: SkillEvidence,
	{ api, check }: Pick<z.infer<typeof skillFact>, "api" | "check">,
) {
	// Require evidence of the format or diagnostic and the affected subpath.
	if (check.mode === "compiler" || check.mode === "commonjs") {
		if (check.path !== evidence.name && !evidence.text.includes(check.path)) {
			return false
		}
		// Match the supported format or the exact compiler settings.
		if (check.mode === "commonjs") {
			return /\b(?:commonjs|cjs)\b/i.test(evidence.text) && /\b(?:esm|es modules?)\b/i.test(evidence.text)
		}
		return (
			evidence.text.toLowerCase().includes(check.setting) && evidence.text.toLowerCase().includes(check.replacement)
		)
	}
	// Require a shared API identifier with the cited source.
	const tokens = api.toLowerCase().split(/[^a-z0-9]+/)
	if (check.mode === "engines" && /^\d+\.0\.0$/.test(check.minimum)) {
		// Match only an explicit Node major, never a package version or a different lower bound.
		const majors = evidence.text.matchAll(/\bnode(?:\.js)?\s+(?:>=\s*)?v?(\d+)\b(?!\.\d)/gi)
		if ([...majors].some((match) => `${match[1]}.0.0` === check.minimum)) {
			return true
		}
	}
	// Check dotted runtime versions separately from operation names.
	return check.mode === "engines"
		? /\bnode(?:\.js)?\b/i.test(evidence.text) &&
				evidence.text
					.match(/\b\d+\.\d+(?:\.\d+)?\b/g)
					?.some((value) => value === check.minimum || `${value}.0` === check.minimum)
		: tokens.some((word) => word.length >= 3 && evidence.text.toLowerCase().includes(word))
}
