import { createHash } from "node:crypto"
import { posix } from "node:path"
import type { InspectionClones } from "./inspectionClonePairs"
import type { CitedSite } from "./inspectionFindingReports"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { applicableRulebookEntries, type InspectionRulebook } from "./inspectionRulebook"
import { MAX_SUBJECT_CANDIDATES } from "./inspectionStaticChecks"
import type { ReportInspectionFindingCandidate } from "./qualityStaticChecks"

type FunctionDeclaration = CitedSite & { name: string; body: string }
type FunctionComparison = CitedSite & {
	keys: string[]
	hasThrow: boolean
	hasFailureReturn: boolean
	failureDecoderDigest?: string
	endLine: number
}
type FunctionRanges = Pick<InspectionRepositoryMapFile["symbols"][number], "line" | "endLine" | "name">[]

/**
 * Selects distinct function and method ranges for comparison.
 */
export function functionRanges(files: InspectionRepositoryMapFile[]): [string | string[], FunctionRanges][] {
	const entries: [string | string[], FunctionRanges][] = []
	const pathsByRanges = new Map<string, string[]>()
	for (const file of files) {
		// restrict comparisons to function and method declarations
		const functions = file.symbols.filter(({ kind }) => kind === "function" || kind === "method")
		// do not attribute a shared source range to a single function
		const symbols: FunctionRanges = []
		for (const declarations of Map.groupBy(functions, ({ line, endLine }) => `${line}-${endLine}`).values()) {
			const declaration = declarations[0]
			if (declaration && declarations.length === 1) {
				const { name, line, endLine } = declaration
				symbols.push({ name, line, endLine })
			}
		}
		// send no entry for a file without comparable functions
		if (symbols.length) {
			// Share the immutable ranges of identical declarations across the child process boundary.
			const paths = pathsByRanges.getOrInsertComputed(JSON.stringify(symbols), () => [])
			if (!paths.length) {
				entries.push([paths, symbols])
			}
			// Associate every copy with the same immutable ranges.
			paths.push(file.path)
		}
	}
	return entries
}

/**
 * Compares mapped implementations and applicable output rules across files.
 */
export function createQualityComparisons(
	ranges: ReturnType<typeof functionRanges>,
	rulebook: InspectionRulebook,
	candidateLimit = MAX_SUBJECT_CANDIDATES,
): {
	inspectFile: (path: string, text: string) => void
	report: (add: ReportInspectionFindingCandidate, clones: InspectionClones) => void
} {
	const byPath = new Map<string, FunctionRanges>()
	for (const [paths, functions] of ranges) {
		for (const path of typeof paths === "string" ? [paths] : paths) {
			byPath.set(path, functions)
		}
	}
	// Keep only rules that constrain the output.
	const rules = rulebook
		.map(({ path, scope, text }) => ({ path, scope, statements: outputRules(text) }))
		.filter((rule) => rule.statements.length > 0)
	const declarations: FunctionComparison[] = []
	const sharedKeys = new Map<string, string>()
	const conflicts: { site: CitedSite; guide: CitedSite }[] = []
	// reduce this file to declaration facts before processing the next one
	function inspectFile(path: string, text: string): void {
		const symbols = byPath.get(path)
		if (!symbols) {
			return
		}
		// compare declarations only with instructions that govern this file
		const lines = text.split("\n")
		const guides = applicableRulebookEntries(rules, path)
		for (const { line, endLine, name } of symbols) {
			const body = lines.slice(line - 1, endLine).join("\n")
			const currentFunction = { path, line, name, body }
			// match output rules separately from implementation pairs
			const keys = peerKeys(currentFunction).map((key) => sharedKeys.getOrInsert(key, key))
			if (guides.length && conflicts.length < candidateLimit) {
				linkOutput(currentFunction, guides, (site, guide) => conflicts.push({ site, guide }) < candidateLimit)
			}
			if (!keys.length) {
				continue
			}
			// keep no text or identifiers from the function body
			const hasThrow = /\bthrow\b/.test(body)
			const hasFailureReturn =
				/\breturn\s+(?:\{[^}]*\b(?:ok|success|failed|error)\s*:|(?:Err|Failure|Result\.failure)\s*\()/i.test(body)
			declarations.push({
				path,
				line,
				endLine,
				keys,
				hasThrow,
				hasFailureReturn,
				failureDecoderDigest: failureDecoder(body, hasThrow),
			})
		}
	}
	// keep deterministic evidence independent of clone search order
	function report(add: ReportInspectionFindingCandidate, clones: InspectionClones): void {
		// Free the per-file lookup tables before joining declarations by key.
		sharedKeys.clear()
		byPath.clear()
		for (const { site, guide } of conflicts) {
			add("conventions", site.path, site.line, "writtenRule", "Governing rule and output site", guide)
		}
		// Compare implementations after reporting their governing rules.
		linkImplementations(declarations, add, clones)
	}
	return { inspectFile, report }
}

function evidenceDigest(parts: unknown[]): string {
	return createHash("sha256").update(JSON.stringify(parts)).digest("hex")
}

// recognize a computed index used to choose a result across repeated implementations
function selectsByIndex(block: string): boolean {
	const selectedIndexName = block.match(/\breturn\s+\w+\[\s*(\w+)\s*\]/)?.[1]
	if (!selectedIndexName) {
		return false
	}

	// require the selected index to come from a call in this implementation
	for (const assignment of block.matchAll(/\b(\w+)\s*:?=\s*[\w.]+\s*\(/g)) {
		if (assignment[1] === selectedIndexName) {
			return true
		}
	}
	return false
}

// compare identical implementations and same-named calculations across modules
function peerKeys(declaration: FunctionDeclaration): string[] {
	const { name, body, path } = declaration
	const block = body.slice(body.indexOf("{") + 1, body.lastIndexOf("}")).trim()
	const constants = [...new Set(block.match(/\b\d+(?:\.\d+)?\b/g))].filter((value) => Number(value) > 1).sort()
	const fileExtension = posix.extname(path)
	const hasCalculation = /\b(?:Math\.\w+\(|\w+\s*[*/%]\s*[\w(])/.test(block)
	const hasConditionalExit = /\bif\s*\(/.test(block) && /\b(?:throw|return)\b/.test(block)
	// require an implementation rather than a signature, adapter or forwarded element
	const hasImplementation = body.includes("{") && body.includes("}") && !/^\s*return\s*</.test(block)
	// match substantive identical implementations or a common name and two shared numeric parameters
	const keys: string[] = []
	if (hasImplementation && block.length >= 32 && (hasCalculation || hasConditionalExit || selectsByIndex(block))) {
		keys.push(evidenceDigest(["body", fileExtension, block]))
	}
	if (hasImplementation && hasCalculation && constants.length >= 2) {
		keys.push(evidenceDigest(["numbers", fileExtension, name.toLowerCase(), constants]))
	}
	// compare sibling adapters with the same operation and incompatible error handling
	const words = name
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.toLowerCase()
		.split(/[ _]+/)
	// limit operation comparisons to returning siblings
	if (words.length >= 3 && /\breturn\b/.test(body)) {
		keys.push(`operation-${evidenceDigest([posix.dirname(path), words[0], words.at(-1)])}`)
	}
	return keys
}

function overlaps(span: CitedSite & { endLine: number }, currentFunction: FunctionComparison): boolean {
	return (
		span.path === currentFunction.path && span.line <= currentFunction.endLine && span.endLine >= currentFunction.line
	)
}

// use one key per pair even when both body and numeric constants match
function linkImplementations(
	declarations: FunctionComparison[],
	add: ReportInspectionFindingCandidate,
	clones: InspectionClones,
): void {
	const seen = new Map<string, FunctionComparison>()
	const pairs = new Set<string>()
	const clonePairsByLeftPath = Map.groupBy(clones.pairs, (pair) => pair.left.path)
	// leave existing long clone pairs at their established coordinates
	function covered(firstFunction: FunctionComparison, secondFunction: FunctionComparison): boolean {
		const matches = clonePairsByLeftPath.get(firstFunction.path) ?? []
		return matches.some(({ left, right }) => {
			// require both spans to overlap the same pair of functions
			return overlaps(left, firstFunction) && overlaps(right, secondFunction)
		})
	}
	// avoid a second comparison for the same two declaration sites
	function isNewPair(firstFunction: FunctionComparison, secondFunction: FunctionComparison): boolean {
		const key = JSON.stringify([firstFunction.path, firstFunction.line, secondFunction.path, secondFunction.line])
		if (pairs.has(key)) {
			return false
		}
		pairs.add(key)
		return !covered(firstFunction, secondFunction) && !covered(secondFunction, firstFunction)
	}
	// visit each implementation in stable source order
	for (const currentFunction of declarations.sort(
		(leftFunction, rightFunction) =>
			leftFunction.path.localeCompare(rightFunction.path) || leftFunction.line - rightFunction.line,
	)) {
		for (const key of currentFunction.keys) {
			const peer = seen.getOrInsert(key, currentFunction)
			if (peer.path === currentFunction.path) {
				continue
			}
			// compare failures independently of a match on the calculation
			if (key.startsWith("operation-")) {
				compareFailures(currentFunction, peer, add)
				continue
			}
			// report each pair once
			if (isNewPair(peer, currentFunction)) {
				add("duplication", peer.path, peer.line, "matchingFunctions", "Matching implementations", currentFunction)
			}
		}
	}
}

// bind the response check, decoder and transport to the same local value
function failureDecoder(body: string, hasThrow: boolean): string | undefined {
	const match = hasThrow
		? body.match(/\bthrow\s+(?:new\s+)?\w+\(\s*\(?\s*await\s+(\w+)\(\s*(\w+)\s*\)\s*\)?\s*\?\?/)
		: body.match(/\breturn\s+\(?\s*await\s+(\w+)\(\s*(\w+)\s*\)\s*\)?\s*\?\?/)
	if (!match) {
		return
	}
	// require a status check on this response
	const checks = body.matchAll(/\bif\s*\(\s*!?\s*(\w+)\.ok\s*\)/g)
	if (!Array.from(checks).some((check) => check[1] === match[2])) {
		return
	}
	// pair fallback values only across the same transport and decoder
	const client = Array.from(body.matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*await\s+([\w.]+)\s*\(/g)).find(
		(call) => call[1] === match[2],
	)?.[2]
	return client ? evidenceDigest([client, match[1]]) : undefined
}

function compareFailures(
	currentFunction: FunctionComparison,
	peer: FunctionComparison,
	add: ReportInspectionFindingCandidate,
): void {
	if (currentFunction.hasThrow === peer.hasThrow) {
		return
	}
	// compare a thrown error with a possible failure returned as a value
	const [anchor, other] = currentFunction.hasThrow ? [currentFunction, peer] : [peer, currentFunction]
	if (
		other.hasFailureReturn ||
		(anchor.failureDecoderDigest && anchor.failureDecoderDigest === other.failureDecoderDigest)
	) {
		add("consistency", anchor.path, anchor.line, "siblingFailures", "Sibling error handling", other)
	}
}

// index instructions that actually prescribe a logging or audit facility
function outputRules(text: string): { line: number; terms: Set<string> }[] {
	return text.split("\n").flatMap((line, index) => {
		if (
			!/\b(?:(?:must|shall|always|required to|only)\s+(?:use|send|log|record|write|call|route|report)|(?:logged|recorded|sent|written|routed)\s+(?:through|with|via|by|to)|never\s+(?:use\s+)?(?:console|print))\b/i.test(
				line,
			)
		) {
			return []
		}
		// distinguish an output rule from unrelated instructions in the same guide
		if (!/\b(?:audit|log(?:s|ger|ging)?|telemetry|sink|console|stdout|stderr|reportError)\b/i.test(line)) {
			return []
		}
		return [{ line: index + 1, terms: new Set(words(line)) }]
	})
}

function words(text: string): string[] {
	return text
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.toLowerCase()
		.split(/[^a-z]+/)
		.filter((term) => term.length >= 4)
		.map((term) => term.replace(/s$/, ""))
}

function linkOutput(
	currentFunction: FunctionDeclaration,
	rules: { path: string; statements: ReturnType<typeof outputRules> }[],
	link: (site: CitedSite, guide: CitedSite) => boolean,
): void {
	const outputLineIndex = currentFunction.body
		.split("\n")
		.findIndex((line) =>
			/\b(?:console|log|logger|logging|stdout|stderr)\s*\.\s*(?:log|info|warn|error|write|debug|print\w*)\s*\(|\b(?:print|println|printf)\s*\(/i.test(
				line,
			),
		)
	if (outputLineIndex === -1) {
		return
	}

	// require a reference to the operation or its containing module, never a generic ancestor
	const terms = words(
		[
			posix.basename(posix.dirname(currentFunction.path)),
			posix.basename(currentFunction.path),
			currentFunction.name,
		].join(" "),
	)
	for (const guide of rules) {
		const statement = guide.statements.find((rule) => terms.some((term) => rule.terms.has(term)))
		if (
			statement &&
			!link(
				{ path: currentFunction.path, line: currentFunction.line + outputLineIndex },
				{ path: guide.path, line: statement.line },
			)
		) {
			return
		}
	}
}
