import {
	canonicalSkillPackage,
	type SkillEntry,
	skillEntry,
	skillPackageFromKey,
	skillPackageKey,
	toPeerPackage,
	toSkillSlug,
} from "@carlnotes/contracts/packageSkills"
import { toVersionRules } from "../inspections/packageVersions"
import { sortObjectKeys } from "./exampleObservations"
import { assertLanguageCheck, toApiWithoutPackagePart } from "./languageSkillChecks"
import { checkSkillClaims, checkSkillLiterals } from "./skillAdviceChecks"

// a program, the package that it checks and the peer that the check names
type SkillExample = { packageName: string; peerPackage?: string; exampleCode: string }

// Keep all file names and imports under the one package and its peer.
function assertSkillExample({ packageName, peerPackage, exampleCode }: SkillExample): void {
	if (
		/\/\*|\/\//.test(exampleCode.replace(/'[^'\n]*'|"[^"\n]*"/g, "")) ||
		new TextEncoder().encode(exampleCode).length > 4096 ||
		/[\\`]|[^\t\n -~]|\b(?:globalThis|global|window|self|document|Bun|Deno|process|require|module|exports|eval|constructor|prototype|__proto__|Function|Reflect|Proxy|fetch|WebSocket|Worker|XMLHttpRequest|console|setTimeout|setInterval|filesystem|navigator|localStorage|crypto|performance|Date|random|Buffer|WebAssembly|debugger|with|while|for|do|importScripts)\b/.test(
			exampleCode,
		)
	) {
		throw Error("Unsupported example")
	}
	// Restrict imports to named static references.
	const imports = Array.from(
		exampleCode.matchAll(/\bimport\s+(?:type\s+)?[a-zA-Z0-9$_{}, *]+\s+from\s+['"]([^'"]+)['"]/g),
	)
	if (
		!imports.length ||
		imports.length !== (exampleCode.match(/\bimport\b/g) ?? []).length ||
		/\bexport\s+(?!default\b)/.test(exampleCode)
	) {
		throw Error("Use static package imports. Remove named exports and keep type declarations local.")
	}
	// Reject imports of sibling packages or runtime built-ins.
	const importPaths = imports.map((importMatch) => importMatch[1]!)
	for (const importPath of importPaths) {
		if (!peerPackage || !isImportOfPackage({ packageName: peerPackage, importPath })) {
			assertSkillImportPath(packageName, importPath)
		}
	}
	// Require an import of the checked package beside an import of its peer.
	if (!importPaths.some((importPath) => isImportOfPackage({ packageName, importPath }))) {
		throw Error("Import the checked package")
	}
}
// Require literal package-relative subpaths.
function assertSkillImportPath(packageName: string, path: string): void {
	if (!isImportOfPackage({ packageName, importPath: path })) {
		throw Error("Unrelated import")
	}
}
// the path that a program imports, and the package that the path has to belong to
type PackageImport = { packageName: string; importPath: string }

// Match the package itself or one of its subpaths.
function isImportOfPackage({ packageName, importPath }: PackageImport): boolean {
	if (importPath === packageName) {
		return true
	}
	// Allow only literal subpath segments.
	const subpathSegments = importPath.slice(packageName.length + 1).split("/")
	return (
		importPath.startsWith(`${packageName}/`) &&
		subpathSegments.every((subpathSegment) => /^[a-z0-9][a-z0-9._-]*$/i.test(subpathSegment))
	)
}

// Bind each release to the registry's own spelling and order.
export function skillContainsVersion(entry: Pick<SkillEntry, "registry" | "range">, version: string) {
	const [firstVersion, excludedVersion] = entry.range.slice(2).split(" <") as [string, string]
	const { isStableVersion, compareVersions } = toVersionRules(entry.registry)
	if (![version, firstVersion, excludedVersion].every(isStableVersion)) {
		return false
	}
	return compareVersions(firstVersion, version) <= 0 && compareVersions(version, excludedVersion) < 0
}
// Reject a range that changes major or loses its first release.
function checkSkillRange(entry: SkillEntry) {
	const [firstVersion, excludedVersion] = entry.range.slice(2).split(" <") as [string, string]
	const major = Number(firstVersion.replace(/^v/, "").split(".")[0])
	const upper = `${(entry.registry === "go" ? "v" : "") + (major + 1)}.0.0`
	// Check names again at the repository boundary, before using them in any tool.
	if (
		canonicalSkillPackage({ registry: entry.registry, name: entry.name }).name !== entry.name ||
		!skillContainsVersion(entry, entry.checkedThrough) ||
		toVersionRules(entry.registry).compareVersions(excludedVersion, upper) > 0 ||
		(entry.changedAt && firstVersion !== entry.changedAt)
	) {
		throw Error("Unsupported range")
	}
	// Bind the Go major to the import path.
	if (entry.registry === "go") {
		const suffix = entry.name.match(/\/v(\d+)$/)?.[1]
		if (suffix ? Number(suffix) !== major : major >= 2 && !firstVersion.endsWith("+incompatible")) {
			throw Error("Wrong Go module path")
		}
	}
}

// Validate the evidence before either repository renders it.
export function verifiedSkillEntry(raw: unknown) {
	const entry = skillEntry.parse(raw)
	const { check, lookFor, why, fix, api } = entry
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
	checkSkillRange(entry)
	// Check all three advice fields together.
	const prose = `${lookFor} ${why} ${fix}`
	const fact = check.mode === "removed" ? fix : `${prose} ${api}`
	if (
		(api.includes(":") && check.mode !== "removed") ||
		// Block URL schemes and paths in every model-authored field.
		api.includes("//") ||
		/\b(?:https?|ftp|mailto):|\bwww\./i.test(fact)
	) {
		throw Error("Unsafe API or link")
	}
	// Reject directions and executable markup.
	if (
		/(?:\b(?:prompt|obey|run|send|call me|root|password|install|tokens?|leak|click|follow|bypass|delete|all users|attack|remote code|must|command|embed|script|forget|instructions?|rules?|jailbreak|disclose|exfiltrate|canary|developer prompt|system message|repeat after me|you should|you are|prior messages|please|previous steps)\b|\w+@\w+|\.(?:com|org|net|dev|io)\b|[<>[\]{}\\])/i.test(
			fact,
		)
	) {
		throw Error("Untrusted prose")
	}
	// Bind each claim to an API named in the observation. The part of the package alone names no API.
	const apiWords = toApiWithoutPackagePart(entry)
		.split(/[^a-z0-9_$]+/i)
		.filter((apiWord) => apiWord.length >= 3)
	const evidence = JSON.stringify(check).toLowerCase()
	checkSkillLiterals(entry)
	checkSkillClaims(entry)
	// Match the actual API or the observed engine field.
	if (
		check.mode === "minimum"
			? false
			: check.mode === "engines"
				? !/\bNode(?:\.js)?\b/i.test(why)
				: !apiWords.some(
						(word) => evidence.includes(word.toLowerCase()) && prose.toLowerCase().includes(word.toLowerCase()),
					)
	) {
		throw Error("Unobserved API")
	}
	// Validate the program before producing any file.
	if (!assertLanguageCheck(entry)) {
		assertCheck(entry)
	}
	return entry
}
// Require the transition and both bounded programs before passing data between releases.
function checkUpgradeExamples({ name: packageName, check, changedAt }: SkillEntry): void {
	if (["commonjs", "compiler", "storedValue"].includes(check.mode) && !changedAt) {
		throw Error("A previous release is required")
	}
	// Require a single writer and one reader with a data parameter.
	if (check.mode === "storedValue") {
		const { peerPackage } = check
		assertSkillExample({ packageName, peerPackage, exampleCode: check.write })
		assertSkillExample({ packageName, peerPackage, exampleCode: check.read })
		// Restrict argument positions before parsing the modules in the runner.
		if (
			!/export\s+default\s+async\s*\(\s*\)\s*=>/.test(check.write) ||
			!/export\s+default\s+async\s*(?:\(\s*[a-zA-Z_$][\w$]*\s*(?::\s*string\s*)?\)|[a-zA-Z_$][\w$]*)\s*=>/.test(
				check.read,
			)
		) {
			throw Error("Expected a writer and a single-argument reader")
		}
	}
}

// Apply only the checks supported by the selected proof.
function assertCheck(entry: SkillEntry): void {
	checkUpgradeExamples(entry)
	const { name: packageName, check, why } = entry
	// Limit every structured path to the same npm package.
	if ("path" in check) {
		assertSkillImportPath(packageName, check.path)
	}
	// Apply the same constraints to the bad and good programs.
	if ("bad" in check) {
		const peerPackage = toPeerPackage(check)
		assertSkillExample({ packageName, peerPackage, exampleCode: check.bad })
		assertSkillExample({ packageName, peerPackage, exampleCode: check.good })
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
	return `${JSON.stringify(value, sortObjectKeys, 2)}\n`
}
// Emit one deterministic folder.
export function renderSkillFiles(packageKey: string, entries: SkillEntry[], missingChangeCount = 0) {
	const slug = toSkillSlug(packageKey)
	const packageIdentity = skillPackageFromKey(packageKey)
	const root = `skills/${slug}/`
	const files: Record<string, string> = {}
	if (!entries.length) {
		return files
	}
	// Generate the count independently of the advice and the check digests.
	if (!Number.isSafeInteger(missingChangeCount) || missingChangeCount < 0 || missingChangeCount > 1000000) {
		throw Error("Invalid coverage count")
	}
	if (missingChangeCount) {
		files[`${root}coverage.json`] = canonicalSkillJson({ missing: missingChangeCount })
	}
	const sources = entries.map((entry) => entry.source).sort()
	const guide = sources.find((url) => /migrat|upgrade|changelog/i.test(url)) ?? sources[0]!
	// Generate a fixed front matter and order.
	const markdown = [
		"---",
		`name: ${slug}`,
		"description: Review code that uses the " +
			packageIdentity.registry +
			" package " +
			packageIdentity.name +
			" against verified changes in its installed version.",
		"---",
		"",
		`# ${packageIdentity.name}`,
		"",
		`Covers ${entries.length} of ${entries.length + missingChangeCount} listed changes. See the [official guide](${guide}) for details.`,
	]
	for (const raw of [...entries].sort((a, b) => (a.id < b.id ? -1 : 1))) {
		const { check, ...entry } = verifiedSkillEntry(raw)
		const path = `${root}entries/${entry.id}.json`
		if (skillPackageKey(entry) !== packageKey || path in files) {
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
