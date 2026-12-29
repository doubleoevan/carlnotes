import { parse } from "@babel/parser"
import type { SkillCheck, SkillEntry } from "@carlnotes/contracts/packageSkills"

type RuntimeSkillCheck = Extract<SkillCheck, { mode: "runtime" }>

// Grade behavior on program evidence, independently of the model's wording.
const honoCriteria: Record<string, (check: RuntimeSkillCheck) => boolean> = {
	json: (c) => /\.json\(\s*undefined/.test(c.bad) && /TypeError/.test(c.after),
	cause: (c) =>
		[c.bad, c.good].some((p) => /onError/.test(p) && /\.cause/.test(p) && /throw/.test(p)) && /throw/.test(c.bad),
	cookie: (c) => /signed/i.test(c.bad) && /cookie/i.test(c.bad) && /false|undefined/.test(c.after),
	route: (c) => /await next/.test(c.bad) && /routePath/.test(c.bad) && /routePath\(\w+,\s*-1/.test(c.good),
	optional: (c) => /\*\/:\w+\?/.test(c.bad) && /error/i.test(c.after),
}
// Compare numeric literals by value without counting digits in strings or comments.
function numericLiterals(program: string): number[] {
	try {
		const { tokens } = parse(program, { sourceType: "module", plugins: ["typescript"], tokens: true })
		return tokens?.flatMap(({ value }) => (typeof value === "number" && Number.isFinite(value) ? [value] : [])) ?? []
	} catch {
		return []
	}
}

// Count only identifier tokens that name a JavaScript infinity.
function usesInfinity(program: string): boolean {
	try {
		const { tokens } = parse(program, { sourceType: "module", plugins: ["typescript"], tokens: true })
		if (!tokens) {
			return false
		}
		// Distinguish Number constants from strings, comments and unrelated properties.
		return tokens.some(({ type, value }, i) => {
			if (type.label !== "name") {
				return false
			}
			// Accept the global name and both signs on Number.
			const onNumber = tokens[i - 2]?.value === "Number" && tokens[i - 1]?.type.label === "."
			return value === "Infinity" || (onNumber && (value === "POSITIVE_INFINITY" || value === "NEGATIVE_INFINITY"))
		})
	} catch {
		return false
	}
}

const zodCriteria: typeof honoCriteria = {
	enum: (c) => /record\(/.test(c.bad) && /partialRecord/.test(c.good),
	infinite: (c) => usesInfinity(c.bad),
	float: (c) => /\.safe\(/.test(c.bad) && numericLiterals(c.bad).some((value) => !Number.isInteger(value)),
	int: (c) =>
		/\.int\(/.test(c.bad) &&
		(/(?:MAX|MIN)_SAFE_INTEGER\s*[+-]/.test(c.bad) ||
			numericLiterals(c.bad).some((n) => Number.isInteger(n) && !Number.isSafeInteger(n))),
	optionalDefault: (c) => /default\(/.test(c.bad) && /optional\(/.test(c.bad),
	uuid: (c) => /uuid\(/i.test(c.bad),
}

function checksRemovedMethod(check: SkillCheck, api: string): boolean {
	return (
		(check.mode === "export" && check.member === `Hono.prototype.${api}`) ||
		(check.mode === "runtime" && check.bad.includes(`.${api}(`))
	)
}

function gradeStructuralCheck(c: SkillCheck, found: Set<string>): void {
	if (c.mode === "import" && c.path === "hono/bun") {
		found.add("adapter")
	}
	if (c.mode === "engines" && c.minimum === "22.12.0") {
		found.add("engine")
	}
	// Require a diagnostic on the changed request API.
	if (c.mode === "types" && /\.json\(/.test(c.bad) && [18046, 2571, 2322].includes(c.diagnostic)) {
		found.add("unknown")
	}
}
// These labels stay in the grader, outside the model builder and fixtures.
export function gradeSkillEntries(name: string, entries: SkillEntry[]): string[] {
	const major = name === "hono" ? 5 : 4
	const accepted = entries.filter(
		(e) =>
			e.name === name &&
			e.range === `>=${major}.0.0 <${major + 1}.0.0` &&
			e.checkedThrough === (major === 5 ? "5.0.6" : "4.6.7"),
	)
	const found = new Set<string>()

	const criteria = name === "hono" ? honoCriteria : zodCriteria
	for (const { check } of accepted) {
		if (name === "hono") {
			gradeStructuralCheck(check, found)
		}
		if (check.mode !== "runtime") {
			continue
		}
		// Require an actual proposed operation for each label.
		for (const [label, matches] of Object.entries(criteria)) {
			if (matches(check)) {
				found.add(label)
			}
		}
	}
	// Count both removed methods as one change.
	if (
		name === "hono" &&
		["mount", "fire"].every((api) => accepted.some((row) => checksRemovedMethod(row.check, api)))
	) {
		found.add("methods")
	}
	return [...found].sort()
}

// Judge the extra cases without changing the original denominator.
export function matchesSkillHoldout(index: number, entry: SkillEntry): boolean {
	const { name, range, checkedThrough, check } = entry
	if (name !== "zod" || range !== ">=4.0.0 <5.0.0" || checkedThrough !== "4.6.7" || check.mode !== "runtime") {
		return false
	}
	// Require program evidence for the affected API.
	return index === 6
		? /base64url/i.test(check.bad)
		: index === 7 && /\.ip\s*\(/.test(check.bad) && /\.ipv[46]\s*\(/.test(check.good)
}
