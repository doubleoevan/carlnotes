// Compare the numeric components of public Python releases without coercing them to npm versions.
const publicVersion =
	/^v?(?:(\d+)!)?(\d+(?:\.\d+)*)(?:[._-]?(a|alpha|b|beta|c|rc|pre|preview)[._-]?(\d*))?(?:-(\d+)|[._-]?(post|rev|r)[._-]?(\d*))?(?:[._-]?(dev)[._-]?(\d*))?$/i

function prereleaseOrder(tag: string): number {
	return tag.startsWith("a") ? 0 : tag.startsWith("b") ? 1 : 2
}

function versionParts(
	version: string,
): { epoch: number; release: number[]; suffix: number[]; stable: boolean } | undefined {
	const match = publicVersion.exec(version.trim().toLowerCase())
	if (!match) {
		return
	}
	// Compare epochs and padded releases before pre, post and development segments.
	const [, epoch, release, pre, preNumber, implicitPost, post, postNumber, dev, devNumber] = match
	const isPost = !!post || implicitPost !== undefined
	const stage = pre ? prereleaseOrder(pre) : dev && !isPost ? -1 : 3
	// Compare prerelease, postrelease and development suffixes in order.
	const suffix = [
		stage,
		Number(preNumber || 0),
		isPost ? Number(implicitPost || postNumber || 0) : -1,
		dev ? Number(devNumber || 0) : Infinity,
	]
	return { epoch: Number(epoch || 0), release: (release ?? "").split(".").map(Number), suffix, stable: !pre && !dev }
}

export function isStablePythonVersion(version: string): boolean {
	return versionParts(version)?.stable === true
}

export function comparePythonVersions(left: string, right: string): number {
	const first = versionParts(left)
	const second = versionParts(right)
	if (!first || !second) {
		return Number.NaN
	}
	// Ignore insignificant trailing zeroes in release numbers.
	if (first.epoch !== second.epoch) {
		return Math.sign(first.epoch - second.epoch)
	}
	for (const [aParts, bParts] of [
		[first.release, second.release],
		[first.suffix, second.suffix],
	] as const) {
		for (let index = 0; index < Math.max(aParts.length, bParts.length); index++) {
			const leftPart = aParts[index] ?? 0
			const rightPart = bParts[index] ?? 0
			// Return at the first significant difference.
			if (leftPart !== rightPart) {
				return Math.sign(leftPart - rightPart)
			}
		}
	}
	return 0
}

/** Return false for unsupported specifiers instead of guessing a compatible target. */
export function satisfiesPython(version: string, range: string): boolean {
	if (!range.trim() || range === "*") {
		return true
	}
	return range.split("||").some((group) => group.split(",").every((raw) => matchesSpecifier(version, raw)))
}

function matchesSpecifier(version: string, raw: string): boolean {
	// Handle release prefix matching and ordinary specifiers.
	const match = /^(==|!=|>=|<=|>|<|~=|\^|~|=)?\s*([^\s]+)$/.exec(raw.trim())
	if (!match) {
		return false
	}
	const [, operator, target] = match
	if (!target) {
		return false
	}
	// Restrict wildcard matches to equality and exclusion.
	if (target.endsWith(".*")) {
		if (operator && !["==", "!=", "="].includes(operator)) {
			return false
		}
		const prefix = target.slice(0, -2)
		const matches = version === prefix || version.startsWith(`${prefix}.`)
		return operator === "!=" ? !matches : matches
	}
	// Compare normalized numeric parts and stage suffixes.
	const order = comparePythonVersions(version, target)
	if (!Number.isFinite(order)) {
		return false
	}
	switch (operator) {
		case ">=":
			return order >= 0
		case "<=":
			// Evaluate strict bounds and exclusions.
			return order <= 0
		case "<":
			return order < 0
		case ">":
			return order > 0
		case "!=":
			return order !== 0
		// Compare compatible ranges against their exclusive upper bound.
		case "^":
		case "~":
		case "~=": {
			return order >= 0 && withinCompatibleRelease(version, target, operator)
		}
		// Match an exact pin when no range operator applies.
		default:
			return order === 0
	}
}

function withinCompatibleRelease(version: string, target: string, operator: string): boolean {
	// Compute the exclusive upper bound for Poetry and compatible releases.
	if (!/^\d+(?:\.\d+)*$/.test(target)) {
		return false
	}
	const parts = target.split(".").map(Number)
	if (operator === "~=" && parts.length < 2) {
		return false
	}
	// Choose the component that defines the compatible release series.
	let pivot = parts.length - 2
	if (operator === "~") {
		pivot = Math.min(1, parts.length - 1)
	}
	if (operator === "^") {
		const first = parts.findIndex((part) => part !== 0)
		pivot = first < 0 ? parts.length - 1 : first
	}
	// Exclude the first version of the next series.
	const upper = [...parts.slice(0, pivot), (parts[pivot] ?? 0) + 1].join(".")
	return comparePythonVersions(version, upper) < 0
}

// Probe both sides of each version, wildcard and compatibility boundary.
export function pythonRuntimeBoundaries(range: string): Set<string> {
	const versions = new Set<string>()
	for (const match of range.matchAll(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/g)) {
		const major = Number(match[1])
		const minor = Number(match[2] ?? 0)
		const patch = Number(match[3] ?? 0)
		// Cover the boundary itself and the next patch, minor and major series.
		versions.add(match[0])
		versions.add([major, minor, patch + 1].join("."))
		versions.add([major, minor + 1].join("."))
		versions.add([major + 1, 0].join("."))
		// Bound work for untrusted version expressions.
		if (versions.size > 64) {
			break
		}
	}
	return versions
}

/** Evaluate only statically known Python environment markers. */
export function pythonMarkerApplies(marker: string | undefined, python: string | undefined): boolean | undefined {
	if (!marker) {
		return true
	}
	// Avoid guessing a missing interpreter.
	if (!python) {
		return
	}
	// Bound the number and nesting of clauses from a manifest.
	const pythonMajorMinorVersion = python.split(".").slice(0, 2).join(".")
	const pythonFullVersion = python
	const tokens = marker
		.split(/(\(|\)|\band\b|\bor\b)/i)
		.map((part) => part.trim())
		.filter(Boolean)
	// Cap recursion and work before entering the parser.
	if (tokens.length > 128) {
		return
	}
	let index = 0
	let isMarkerMalformed = false
	// Evaluate alternatives after their conjunctions.
	function expression(): boolean | undefined {
		const alternatives = [conjunction()]
		while (consume("or")) {
			alternatives.push(conjunction())
		}
		return alternatives.includes(true) ? true : alternatives.includes(undefined) ? undefined : false
	}
	// Keep every condition in the same group.
	function conjunction(): boolean | undefined {
		const values = [condition()]
		while (consume("and")) {
			values.push(condition())
		}
		// A false clause rules out the whole conjunction even with an unknown marker.
		return values.includes(false) ? false : values.includes(undefined) ? undefined : true
	}
	// Require a matching closing parenthesis for nested groups.
	function condition(): boolean | undefined {
		if (consume("(")) {
			const nested = expression()
			if (!consume(")")) {
				isMarkerMalformed = true
			}
			return nested
		}
		// Leave an unsupported environment condition unknown.
		const token = tokens[index++]
		const match = /^python_(full_)?version\s*(==|!=|>=|<=|>|<|~=)\s*(['"])([\d.*]+)\3$/.exec(token ?? "")
		return match
			? satisfiesPython(match[1] ? pythonFullVersion : pythonMajorMinorVersion, String(match[2]) + match[4])
			: undefined
	}
	// Advance only past the expected marker operator.
	function consume(operator: string): boolean {
		if (tokens[index]?.toLowerCase() !== operator) {
			return false
		}
		index++
		return true
	}
	// Refuse a partial parse, including extra closing parentheses.
	const applies = expression()
	return !isMarkerMalformed && index === tokens.length ? applies : undefined
}
