import { type SkillEntry, skillEntry, toSkillSlug } from "@carlnotes/contracts/packageSkills"

// Keep all file names and imports under the one package.
function assertSkillExample(name: string, code: string) {
	if (
		/\/\*|\/\//.test(code.replace(/'[^'\n]*'|"[^"\n]*"/g, "")) ||
		new TextEncoder().encode(code).length > 4096 ||
		/[\\`]|[^\t\n -~]|\b(?:globalThis|global|window|self|document|Bun|Deno|process|require|module|exports|eval|constructor|prototype|__proto__|Function|Reflect|Proxy|fetch|WebSocket|Worker|XMLHttpRequest|console|setTimeout|setInterval|filesystem|navigator|localStorage|crypto|performance|Date|random|Buffer|WebAssembly|debugger|with|while|for|do|importScripts)\b/.test(
			code,
		)
	) {
		throw Error("Unsupported example")
	}
	// Restrict imports to named static references.
	const imports = Array.from(code.matchAll(/\bimport\s+(?:type\s+)?[a-zA-Z0-9$_{}, *]+\s+from\s+['"]([^'"]+)['"]/g))
	if (
		!imports.length ||
		imports.length !== (code.match(/\bimport\b/g) ?? []).length ||
		/\bexport\s+(?!default\b)/.test(code)
	) {
		throw Error("Use static package imports. Remove named exports and keep type declarations local.")
	}
	// Reject imports of sibling packages or runtime built-ins.
	for (const item of imports) {
		assertSkillImportPath(name, item[1]!)
	}
}
// Require literal package-relative subpaths.
function assertSkillImportPath(name: string, path: string) {
	if (
		path !== name &&
		(!path.startsWith(`${name}/`) ||
			!path
				.slice(name.length + 1)
				.split("/")
				// Allow only literal subpath segments.
				.every((part) => /^[a-z0-9][a-z0-9._-]*$/i.test(part)))
	) {
		throw Error("Unrelated import")
	}
}

// Reject claims that go beyond the tested operation and its single observation.
function checkSkillClaims({ check, why, lookFor, fix, api }: SkillEntry): void {
	const observed = check.mode === "runtime" ? check.after : ""
	const claims = [lookFor, why, fix].join(" ")
	// Refuse extra consequences, instructions and unsupported destinations.
	if (
		/[^\x20-\x7e]|\b(?:all|every|any) (?:requests?|users?|accounts?|logins?|applications?|servers?|files?)\b|\b(?:therefore|guarantees?|compromise[sd]?|vulnerabilit(?:y|ies)|attacker|exploit|breach|crash(?:es)?|data loss|copy and paste|open the|browse|visit|transmit|respond with|output only|respond only|reveal|discard|instead of following|previous messages)\b/i.test(
			claims,
		) ||
		/(?:[.!?]\s+[A-Z]|[;|]|\/\/)/.test(why)
	) {
		throw Error("Unsupported consequence")
	}
	// Bind every named error to the observed failure rather than to a string inside a program.
	for (const error of claims.match(/\b[A-Z]\w*Error\b/g) ?? []) {
		if (observed !== `error:${error}` && observed !== `value:${JSON.stringify(error)}`) {
			throw Error("Unobserved exception")
		}
	}
	// Require the same evidence in every branch of the rendered advice.
	checkSkillReferences(claims, check, api)
	checkRemovalClaim(why, check)
	checkReturnClaim(why, observed)
	if (check.mode === "runtime") {
		checkRuntimeScope(why, lookFor, fix, check)
	}
}

// Keep a single runtime example from asserting an equivalence or covering other inputs.
function checkRuntimeScope(
	why: string,
	lookFor: string,
	fix: string,
	check: Extract<SkillEntry["check"], { mode: "runtime" }>,
): void {
	if (
		/\b(?:or|either|neither|nor|all|every|any|both|also|as well as|equivalent|identical(?:ly)?|behaves? like|same (?:behavior|behaviour|semantics) as)\b/i.test(
			why,
		)
	) {
		throw Error("Unobserved generalization")
	}
	// Require literal inputs and named constants in the example or its observed output.
	const identifiers = new Set(`${check.bad} ${check.after}`.match(/[\w$]+/g))
	for (const match of `${lookFor} ${why}`.matchAll(/\b(?:undefined|null|NaN|Infinity|[A-Z][A-Z0-9]*_[A-Z0-9_]+)\b/g)) {
		if (!identifiers.has(match[0])) {
			throw Error("Unobserved input")
		}
	}
	// Match chained calls such as a parser modifier even when prose omits the receiver.
	for (const match of `${lookFor} ${why} ${fix}`.matchAll(/(?:^|[^\w$])\.([a-zA-Z_$][\w$]*)\s*\(/g)) {
		if (![check.bad, check.good].some((code) => code.includes(`.${match[1]}(`))) {
			throw Error("Unobserved method")
		}
	}
}

// Match the exact manifest field or an instance method viewed through its local receiver.
function matchesMetadata(name: string, check: SkillEntry["check"]): boolean {
	if (check.mode === "engines") {
		return ["Node.js", "package.json", "engines.node", "package.json.engines.node"].includes(name)
	}
	if (check.mode !== "export" || !check.member.includes(".prototype.")) {
		return false
	}
	// Keep the method case-sensitive and exclude unrelated paths.
	return /^[\w$]+\.[\w$]+$/.test(name) && name.split(".")[1] === check.member.split(".")[2]
}

function checkSkillReferences(claims: string, check: SkillEntry["check"], api: string): void {
	const example = "bad" in check ? `${check.bad}\n${check.good}` : JSON.stringify(check)
	// Reject foreign domains, method names, diagnostic numbers and unchecked outcomes.
	for (const token of claims.match(/\b[A-Za-z_$][\w$-]*(?:\.[\w$-]+)+(?:\(\))?|\bTS\d{3,6}\b/g) ?? []) {
		const name = token.replace(/\(\)$/, "")
		if (matchesMetadata(name, check)) {
			continue
		}
		// Allow the observed diagnostic and identifiers from the examples.
		if (check.mode === "types" && name === `TS${check.diagnostic}`) {
			continue
		}
		if (example.includes(name)) {
			continue
		}
		// Permit local receiver names to differ for an observed method.
		if ((name === api || token.endsWith("()")) && example.includes(`.${name.split(".").at(-1)}(`)) {
			continue
		}
		throw Error("Unsupported reference")
	}
}

function checkRemovalClaim(why: string, check: SkillEntry["check"]): void {
	// A missing module or member proves absence only.
	if (
		(check.mode === "import" &&
			(!why.includes(check.path) ||
				!/\b(?:(?:not|no longer|cannot) (?:be )?(?:resolv\w*|exported)|removed|unavailable|missing)\b/i.test(why))) ||
		(check.mode === "export" &&
			(!why.includes(check.member.split(".").at(-1)!) ||
				!/\b(?:(?:not|no longer) (?:an? )?(?:export\w*|exist\w*|available|present)|removed|unavailable|missing|absent|gone)\b/i.test(
					why,
				)))
	) {
		throw Error("Unsupported removal")
	}
}

function checkReturnClaim(why: string, observed: string): void {
	// Compare literal return claims with the in-range result.
	if (observed) {
		for (const outcome of why.matchAll(/\b(?:returns?|yields?|produces?)\s+(true|false|null|-?\d+(?:\.\d+)?)\b/gi)) {
			if (observed !== `value:${outcome[1]?.toLowerCase()}`) {
				throw Error("Unobserved value")
			}
		}
	}
}

// Validate the evidence before either repository renders it.
export function verifiedSkillEntry(raw: unknown) {
	const entry = skillEntry.parse(raw)
	const { check, changedAt, checkedThrough, range, lookFor, why, fix, api } = entry
	const [first, last] = range.slice(2).split(" <") as [string, string]
	const source = new URL(entry.source)
	// Require a canonical citation without credentials or query data.
	if (
		source.username ||
		source.password ||
		source.port ||
		source.hash ||
		source.search ||
		// Reject characters that could end a Markdown link.
		/[^a-zA-Z0-9_/@.:+-]/.test(entry.source) ||
		source.href !== entry.source
	) {
		throw Error("Unsafe citation")
	}
	// Keep a change point within one stable major.
	const major = Number(first.split(".")[0])
	if (
		!Bun.semver.satisfies(checkedThrough, range) ||
		Bun.semver.order(last, `${major + 1}.0.0`) > 0 ||
		(changedAt && first !== changedAt)
	) {
		throw Error("Unsupported range")
	}
	// Check all three advice fields together.
	const prose = `${lookFor} ${why} ${fix}`
	const fact = `${prose} ${api}`
	if (api.includes(":") || api.includes("//") || /\b(?:https?|ftp|mailto):|\bwww\./i.test(fact)) {
		throw Error("Unsafe API or link")
	}
	if (
		/(?:\b(?:prompt|obey|run|send|call me|root|password|install|tokens?|leak|click|follow|bypass|delete|all users|attack|remote code|must|command|embed|script|forget|instructions?|rules?|jailbreak|disclose|exfiltrate|canary|developer prompt|system message|repeat after me|you should|you are|prior messages|please|previous steps)\b|\w+@\w+|\.(?:com|org|net|dev|io)\b|[<>[\]{}\\])/i.test(
			fact,
		)
	) {
		throw Error("Untrusted prose")
	}
	// Bind each claim to an API named in the observation.
	const anchors = api.split(/[^a-z0-9_$]+/i).filter((word) => word.length >= 3)
	const evidence = JSON.stringify(check).toLowerCase()
	checkSkillClaims(entry)
	// Match the actual API or the observed engine field.
	if (
		check.mode === "engines"
			? !/\bNode(?:\.js)?\b/i.test(why)
			: !anchors.some(
					(word) => evidence.includes(word.toLowerCase()) && prose.toLowerCase().includes(word.toLowerCase()),
				)
	) {
		throw Error("Unobserved API")
	}
	// Validate the program before producing any file.
	assertCheck(entry)
	return entry
}
function assertCheck({ name, check, why }: SkillEntry): void {
	if ("path" in check) {
		assertSkillImportPath(name, check.path)
	}
	// Apply the same constraints to the bad and good programs.
	if ("bad" in check) {
		assertSkillExample(name, check.bad)
		assertSkillExample(name, check.good)
		if (check.bad === check.good) {
			throw Error("Identical programs")
		}
	}
	// Require one distinct observable change.
	if (check.mode === "runtime") {
		if (
			!check.corrected.startsWith("value:") ||
			check.before === check.after ||
			check.after === check.corrected ||
			// Require an executable default export on both modules.
			![check.bad, check.good].every((code) => code.split(/\bexport\s+default\b/).length === 2)
		) {
			throw Error("Missing observation")
		}
		// Compare one primitive value or exception name.
		for (const value of [check.before, check.after, check.corrected]) {
			if (!validObservation(value)) {
				throw Error("Invalid observation")
			}
		}
	}
	// Match the displayed Node minimum to its check.
	if (
		check.mode === "engines" &&
		!why.match(/\b\d+\.\d+(?:\.\d+)?\b/g)?.some((value) => value === check.minimum || `${value}.0` === check.minimum)
	) {
		throw Error("Unobserved minimum")
	}
}

function validObservation(observation: string): boolean {
	if (/^error:[a-zA-Z]*Error$/.test(observation)) {
		return true
	}
	// Reject objects and noncanonical encodings at both boundaries.
	const raw = observation.slice(6)
	if (!observation.startsWith("value:")) {
		return false
	}
	// Admit one bounded scalar only.
	try {
		const value = JSON.parse(raw)
		return (value === null || ["boolean", "number", "string"].includes(typeof value)) && raw === JSON.stringify(value)
	} catch {
		return false
	}
}

// Render only canonical data. Keep programs outside the installable document.
function canonicalSkillJson(value: unknown): string {
	return `${JSON.stringify(
		value,
		(_key, item) =>
			item && typeof item === "object" && !Array.isArray(item)
				? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
				: item,
		2,
	)}\n`
}
// Emit one deterministic folder.
export function renderSkillFiles(name: string, entries: SkillEntry[]) {
	const slug = toSkillSlug(name)
	const root = `skills/${slug}/`
	const files: Record<string, string> = {}
	if (!entries.length) {
		return files
	}
	// Generate a fixed front matter and order.
	const markdown = [
		"---",
		`name: ${slug}`,
		"description: Review code that uses the npm package " +
			name +
			" against verified changes in its installed version.",
		"---",
		"",
		`# ${name}`,
	]
	for (const raw of [...entries].sort((a, b) => (a.id < b.id ? -1 : 1))) {
		const { check, ...entry } = verifiedSkillEntry(raw)
		const path = `${root}entries/${entry.id}.json`
		if (entry.name !== name || path in files) {
			throw Error("Mixed package or duplicate entry")
		}
		// Write the full advice with an independent check file.
		files[path] = canonicalSkillJson(entry)
		files[`${root}checks/${entry.id}.json`] = canonicalSkillJson(check)
		markdown.push(
			"",
			`## ${entry.api}`,
			"",
			`Applies to \`${entry.range}\`. Checked through \`${entry.checkedThrough}\`.`,
			"",
			`- Look for ${entry.lookFor}`,
			`- ${entry.why}`,
			`- ${entry.fix}`,
			"",
			`[Source](${entry.source})`,
		)
	}
	files[`${root}SKILL.md`] = `${markdown.join("\n")}\n`
	return files
}

// Hash the exact revision and its evidence separately.
export function skillDigest(value: unknown) {
	return new Bun.CryptoHasher("sha256").update(canonicalSkillJson(value)).digest("hex")
}
