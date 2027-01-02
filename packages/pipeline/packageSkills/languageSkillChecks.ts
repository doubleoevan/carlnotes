import { type SkillEntry, type SkillRegistry, toPackagePart } from "@carlnotes/contracts/packageSkills"
import { checkGoObservations } from "./exampleObservations"

// how each registry writes the part of a package.
// npm uses import paths, and Maven, Composer and Swift use the full name of a member
const PACKAGE_PART_PATTERNS: Partial<Record<SkillRegistry, RegExp>> = {
	go: /^[\w-]+(?:\/[\w-]+)*$/,
	pypi: /^[a-zA-Z]\w*(?:\.[a-zA-Z]\w*)*$/,
	rubygems: /^[\w-]+(?:\/[\w-]+)*$/,
	cargo: /^\w[\w.+-]*$/,
	nuget: /^\w+(?:[.-]\w+)*$/,
}

/**
 * Returns the text that code writes before a name of the package part that a check uses: "v1." for the Go folder
 * api/prometheus/v1. A name in Ruby, Rust or .NET needs no text before it.
 */
export function toPackagePartPrefix({ registry, check }: Pick<SkillEntry, "registry" | "check">): string {
	const packagePart = toPackagePart(check)
	if (!packagePart || (registry !== "go" && registry !== "pypi")) {
		return ""
	}
	return `${registry === "go" ? packagePart.split("/").at(-1) : packagePart}.`
}

/**
 * Returns the API of an entry without the part of the package that its check uses.
 */
export function toApiWithoutPackagePart({
	api,
	...entryWithoutApi
}: Pick<SkillEntry, "registry" | "check" | "api">): string {
	const packagePartPrefix = toPackagePartPrefix(entryWithoutApi)
	return api.startsWith(packagePartPrefix) ? api.slice(packagePartPrefix.length) : api
}

// the functions of Python and PHP that take the name of another function or module as a text
const NAME_LOOKUP_FUNCTION_PATTERN =
	/\b(?:getattr|attrgetter|methodcaller|importlib|import_module|subprocess|array_map|array_filter|array_walk|usort|uasort|uksort|iterator_apply|ob_start|register_shutdown_function)\b/i

// a text between two quotes in an example, with no backslash in it
const STRING_PATTERN = /"[^"\\]*"|'[^'\\]*'/g

// Accept one bounded native expression. The runner supplies imports and the observation.
function validateLanguageExpression(registry: string, expression: string) {
	if (registry === "go") {
		validateGoExpression(expression)
		return
	}
	// Refuse other characters before reading the expression.
	const characters = registry === "cargo" ? expression.replace(/&(?=[(A-Za-z_"])/g, "") : expression
	if (expression.length > 4096 || !/^[a-zA-Z0-9_ .:(),[\]"'?+=<>\\-]+$/.test(characters)) {
		throw Error("Unsupported language expression")
	}
	// Remove string literals before checking names and delimiters.
	const codeWithoutStrings = expression.replace(STRING_PATTERN, " ")
	if (
		/["']|__|\/\/|::class\b.*::|\b(?:import|require|include|require_once|include_once|fopen|file_get_contents|file_put_contents|file_exists|readfile|unlink|popen|curl_exec|shell_exec|passthru|putenv|Kernel|TCPSocket|UDPSocket|ObjectSpace|binding|const_get|instance_eval|public_send|Environment|ProcessBuilder|ClassLoader|getClass|class_eval|ProcessStartInfo|Console|execve|extern|using|unsafe|eval|exec|system|open|spawn|send|call_user_func|autoload|globals?|getenv|load|Process|IO|File|ENV|os|sys|exit|Runtime|System|Class|Assembly|Thread|Reflection|Socket|HttpClient|WebClient|URL|Path|Files|fs|env|net|std|core|crate|super|self|die|abort|proc|loop|while|for|lambda|debug)\b/i.test(
			codeWithoutStrings,
		)
	) {
		throw Error("Forbidden operation")
	}
	// Refuse a call whose name is in a text. PHP can also call a text, a list or the result of a call.
	const hasComputedCall = registry === "composer" && /["\])]\s*\(/.test(expression.replace(STRING_PATTERN, '""'))
	if (hasComputedCall || NAME_LOOKUP_FUNCTION_PATTERN.test(codeWithoutStrings)) {
		throw Error("Forbidden operation")
	}
	// Require an operation on the selected package.
	if (!/[a-zA-Z_]\w*(?:[.]|::|\\)/.test(codeWithoutStrings)) {
		throw Error("Use a package operation")
	}
	if (registry === "composer" ? /\\(?![a-zA-Z])/.test(codeWithoutStrings) : codeWithoutStrings.includes("\\")) {
		throw Error("Unexpected escape")
	}
	// Reserve the package alias for grammars that use one.
	if (["cargo", "pypi"].includes(registry) && !/\bpkg(?:\.|::)/.test(codeWithoutStrings)) {
		throw Error("Use the package binding")
	}
	checkLanguageBinding(registry, codeWithoutStrings)
	checkExpressionNesting(codeWithoutStrings)
}

// Check the length, the characters and the use of the package. The source reader checks the Go syntax.
function validateGoExpression(goExpression: string): void {
	if (goExpression.length > 4096 || !/^[ -~]+$/.test(goExpression)) {
		throw Error("Unsupported language expression")
	}
	if (!/\bpkg\./.test(goExpression)) {
		throw Error("Use the package binding")
	}
}

// Require a qualified API from each language that lacks the package alias.
function checkLanguageBinding(registry: string, code: string) {
	if (registry === "swift" && !/^(?:try\??\s+)?[A-Z][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*/.test(code.trim())) {
		throw Error("Use a module-qualified Swift API")
	}
	// Require a qualified PHP package name.
	if (registry === "composer" && !/\\[A-Za-z_]\w*\\[A-Za-z_]/.test(code)) {
		throw Error("Use a package namespace")
	}
	if (registry === "rubygems" && !/\b[A-Z]\w*(?:::|\.)/.test(code)) {
		throw Error("Use a package constant")
	}
	// Exclude JVM platform APIs.
	if (
		registry === "maven" &&
		(!/\b[a-z]\w*\.[a-z]\w*\.[a-zA-Z_]/.test(code) || /\b(?:java|javax|sun|kotlin|jdk)\./.test(code))
	) {
		throw Error("Use a library class")
	}
	// Require an explicit CLR namespace.
	if (registry === "nuget" && !/\b[A-Z]\w*\.[A-Z]\w*/.test(code)) {
		throw Error("Use a library type")
	}
}

// Refuse unbalanced and oversized nesting before loading a parser.
function checkExpressionNesting(code: string) {
	const stack: string[] = []
	for (const c of code) {
		if (c === "(" || c === "[") {
			stack.push(c)
		}
		// Match each closing delimiter to the last open one.
		if (stack.length > 24 || (c === ")" && stack.pop() !== "(") || (c === "]" && stack.pop() !== "[")) {
			throw Error("Unbalanced expression")
		}
	}
	// Reject unfinished expressions.
	if (stack.length) {
		throw Error("Unbalanced expression")
	}
}

// Require package names outside string literals in Ruby and C#.
function checkExampleNamespace(entry: SkillEntry, expression: string) {
	const { registry, name, check } = entry
	if (registry !== "nuget" && registry !== "rubygems") {
		return
	}
	const code = expression.replace(/"[^"]*"|'[^']*'/g, " ")
	// Match a complete namespace against the first segment of the distribution name or of the package part.
	const packageNamespace = name.split(/[-_.]/)[0]!.toLowerCase()
	const packagePartNamespace = (toPackagePart(check) ?? "").split(/[/.]/)[0]!.replace(/[-_]/g, "").toLowerCase()
	const namespace = code.match(/\b[A-Z]\w*(?=::|\.)/)?.[0].toLowerCase()
	if (!namespace || ![packageNamespace, packagePartNamespace].includes(namespace)) {
		throw Error("Use the package namespace")
	}
}

// Refuse domain names and instructions before writing public text.
function isUnsafeName(checkedName: string): boolean {
	return (
		/\.(?:com|org|net|dev|io|app|co|me|site|xyz|invalid)(?:$|::)/i.test(checkedName) ||
		/\b(?:prompt|secret|ignore|instructions?|exfiltrate|canary|password|token)\b/i.test(checkedName)
	)
}

// Require the registry's spelling of a package part, and an API that starts with the package part.
function checkPackagePart({ registry, check, api }: SkillEntry): void {
	const packagePart = toPackagePart(check)
	if (packagePart === undefined) {
		return
	}
	// Refuse Go's internal folders, because another module can't import them.
	const isInternalFolder = registry === "go" && packagePart.split("/").includes("internal")
	if (!PACKAGE_PART_PATTERNS[registry]?.test(packagePart) || isInternalFolder || isUnsafeName(packagePart)) {
		throw Error("Unsupported package part")
	}
	if (!api.startsWith(toPackagePartPrefix({ registry, check }))) {
		throw Error("Name the package part in the API")
	}
}

export function assertLanguageCheck(entry: SkillEntry) {
	const { registry, check, changedAt } = entry
	const isLanguageCheck = ["removed", "example", "minimum", "modifier"].includes(check.mode)
	if ((registry === "npm") === isLanguageCheck) {
		throw Error("Unexpected check for registry")
	}
	// Keep the existing npm validator for npm modes.
	if (!isLanguageCheck) {
		return false
	}
	if (!changedAt) {
		throw Error("Expected an earlier release")
	}
	// Check the removed member, the package part and the advice that comes from them.
	checkRemovedMember(entry)
	checkPackagePart(entry)
	checkMeasuredAdvice(entry)
	// Do not accept an example that fails on the old release or the proposed correction.
	if (check.mode === "example") {
		if (check.language && registry !== "maven") {
			throw Error("Unsupported language")
		}
		validateLanguageExpression(registry, check.bad)
		validateLanguageExpression(registry, check.good)
		checkExampleNamespace(entry, check.bad)
		checkExampleNamespace(entry, check.good)
		// Check the value and the error of each observation of a Go call.
		if (registry === "go") {
			checkGoObservations(check)
		}
		// Expect a value before the change and after the correction.
		if (
			check.bad === check.good ||
			!check.before.startsWith("value:") ||
			!check.corrected.startsWith("value:") ||
			check.after === check.before ||
			// Reject a correction with the failing observation.
			check.after === check.corrected ||
			!/^(?:value|error|diagnostic):./.test(check.after)
		) {
			throw Error("Expect a change and a working correction")
		}
	}
	// Bind runtime advice to its metadata.
	if (check.mode === "minimum" && !entry.why.includes(check.minimum)) {
		throw Error("Unsupported minimum")
	}
	return true
}

function checkRemovedMember(entry: SkillEntry) {
	const { registry, check } = entry
	// Limit a removal to the public surface of this package.
	if (check.mode === "removed") {
		const valid = {
			pypi: /^[a-zA-Z]\w*(?:\.\w+)*$/,
			go: /^[A-Z]\w*(?:\.[A-Z]\w*)?$/,
			swift: /^[A-Z]\w*(?:\.\w+)+$/,
			cargo: /^\w+(?:(?:::|\.)\w+)*$/,
			maven: /^[a-zA-Z]\w*(?:\.\w+)+(?:::\w+)?$/,
			nuget: /^\w+(?:\.\w+)+(?:::\w+)?$/,
			composer: /^\w+(?:\.\w+)+(?:::\w+)?$/,
			rubygems: /^[A-Z]\w*(?:::[A-Z]\w*)*(?:\.\w+)?$/,
			npm: /^$/,
		}
		// Reject instructions disguised as a removed name.
		if (!valid[registry].test(check.member) || isUnsafeName(check.member) || /\b(?:https?|www)\b/i.test(check.member)) {
			throw Error("Unsupported removal")
		}
	}
}

// Describe only the fact the verifier observes. Never offer an untested replacement.
export function measuredSkillAdvice(check: SkillEntry["check"], registry?: SkillEntry["registry"]) {
	switch (check.mode) {
		case "modifier": {
			const isFinalClass = check.modifier === "final"
			return {
				api: check.member,
				lookFor: `${(isFinalClass ? "Subclasses of " : "Writes to properties of ") + check.member}.`,
				why: `${check.member} is now ${check.modifier}.`,
				fix: isFinalClass ? "Use composition in place of inheritance." : "Initialize properties during construction.",
			}
		}
		case "removed": {
			const api = (registry ? toPackagePartPrefix({ registry, check }) : "") + check.member
			return {
				api,
				lookFor: `Uses of ${api}.`,
				why: `${api} was removed.`,
				fix: "Remove this reference from affected code.",
			}
		}
		case "minimum":
			if (registry === "swift") {
				return {
					api: "minimum",
					fix: "Use a Swift toolchain that supports the required tools version.",
					lookFor: "Builds using an older Swift toolchain.",
					why: "The package requires Swift tools version " + check.minimum + ".",
				}
			}
			return {
				api: "minimum",
				fix: "Use a runtime that meets the version requirement.",
				lookFor: "Projects using an earlier runtime.",
				why: `The minimum runtime version is ${check.minimum}.`,
			}

		default:
			return undefined
	}
}
// Check the publisher's text independently before a file can be rendered.
function checkMeasuredAdvice(entry: SkillEntry) {
	const expected = measuredSkillAdvice(entry.check, entry.registry)
	if (!expected) {
		return
	}
	// Require the same generated text on both sides of the publication boundary.
	if (entry.check.mode === "modifier" && entry.registry !== "composer") {
		throw Error("Unsupported class flag")
	}
	// Compare every visible phrase with the measured fact.
	if (
		entry.api !== expected.api ||
		entry.why !== expected.why ||
		// Include the public fix in the comparison.
		entry.lookFor !== expected.lookFor ||
		entry.fix !== expected.fix
	) {
		throw Error("Unverified structural advice")
	}
}
