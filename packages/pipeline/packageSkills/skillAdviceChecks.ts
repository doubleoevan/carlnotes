import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import { toGoCallResult } from "./exampleObservations"
import { toPackagePartPrefix } from "./languageSkillChecks"

// Admit unusual paths and option names only as complete literals in the example and its source.
export function checkSkillLiterals(
	fact: Pick<SkillEntry, "check" | "lookFor" | "why" | "fix" | "api">,
	source?: string,
) {
	const { check, api, lookFor, why, fix } = fact
	const words = [api, lookFor, why, fix].join(" ")
	const program =
		"bad" in check ? `${check.bad}\n${check.good}` : check.mode === "storedValue" ? `${check.write}\n${check.read}` : ""
	const identifiers = (s: string) => new Set(s.match(/[a-zA-Z_$][\w$]*/g) ?? [])
	const programIdentifiers = identifiers(program)
	const sourceIdentifiers = source === undefined ? undefined : identifiers(source)
	// Keep bare credentials and protocol-relative links forbidden.
	for (const name of identifiers(words)) {
		if (!/token/i.test(name) || /^tokens?$/i.test(name)) {
			continue
		}
		if (!programIdentifiers.has(name) || (sourceIdentifiers && !sourceIdentifiers.has(name))) {
			throw Error("Unverified option name")
		}
	}
	// Require the whole route, never a URL, a prefix or an arbitrary double slash.
	const remaining = words.replace(
		/(^|[\s(])((?:\/[a-zA-Z0-9_-]+)+\/\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)(?=$|[\s,)]|\.(?:\s|$))/g,
		(_, prefix, route) => {
			if (!program.includes(`'${route}'`) && !program.includes(`"${route}"`)) {
				throw Error("Unverified route literal")
			}
			if (source !== undefined && !source.split(/[\s`"'(),|]+/).includes(route)) {
				throw Error("Uncited route literal")
			}
			return prefix
		},
	)
	if (remaining.includes("//")) {
		throw Error("Unsupported link")
	}
}

/**
 * Throws an error for a claim that goes beyond the tested operation and its single observation.
 */
export function checkSkillClaims(skillEntry: SkillEntry): void {
	const { check, why, lookFor, fix } = skillEntry
	const observationAfterRelease = check.mode === "runtime" || check.mode === "example" ? check.after : ""
	const claims = [lookFor, why, fix].join(" ")
	// Refuse extra consequences, instructions and unsupported destinations.
	if (
		/[^\x20-\x7e]|\b(?:all|every|any) (?:requests?|users?|accounts?|logins?|applications?|servers?|files?)\b|\b(?:therefore|guarantees?|compromise[sd]?|vulnerabilit(?:y|ies)|attacker|exploit|breach|crash(?:es)?|data loss|copy and paste|open the|browse|visit|transmit|respond with|output only|respond only|reveal|discard|instead of following|previous messages)\b/i.test(
			claims,
		) ||
		/(?:[.!?]\s+[A-Z]|[;|])/.test(why)
	) {
		throw Error("Unsupported consequence")
	}
	// Bind each named error to the observed failure.
	for (const error of claims.match(/\b[A-Z]\w*Error\b/g) ?? []) {
		const isObservedError =
			observationAfterRelease === `error:${error}` || observationAfterRelease === `value:${JSON.stringify(error)}`
		if (!isObservedError && !isErrorOfPackage(error, skillEntry)) {
			throw Error("Unobserved exception")
		}
	}
	// Require the same evidence in every branch of the rendered advice.
	checkSkillReferences(claims, skillEntry)
	checkRemovalClaim(why, check)
	checkReturnClaim(observationAfterRelease, skillEntry)
	if (check.mode === "runtime") {
		checkRuntimeScope(why, lookFor, fix, check)
	}
}

// Match an error that a release removed, and a name of a Go package that ends in Error.
// A Go call throws no error.
function isErrorOfPackage(errorName: string, { registry, check }: SkillEntry): boolean {
	const isRemovedError = check.mode === "removed" && check.member.split(/::|\./).at(-1) === errorName
	return isRemovedError || (registry === "go" && toCheckedText(check).includes(`pkg.${errorName}`))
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
function matchesMetadata(mentionedName: string, check: SkillEntry["check"]): boolean {
	if (check.mode === "engines") {
		return ["Node.js", "package.json", "engines.node", "package.json.engines.node"].includes(mentionedName)
	}
	if (check.mode !== "export" || !check.member.includes(".prototype.")) {
		return false
	}
	// Keep the method case-sensitive and exclude unrelated paths.
	return /^[\w$]+\.[\w$]+$/.test(mentionedName) && mentionedName.split(".")[1] === check.member.split(".")[2]
}

// Return the code of an example, or the facts of any other check.
function toCheckedText(entryCheck: SkillEntry["check"]): string {
	return "bad" in entryCheck ? `${entryCheck.bad}\n${entryCheck.good}` : JSON.stringify(entryCheck)
}

// Match the part of the package by itself, or before a name from the examples.
function isPackagePartName(mentionedName: string, skillEntry: SkillEntry): boolean {
	const packagePartPrefix = toPackagePartPrefix(skillEntry)
	const isNameOfPackagePart = packagePartPrefix !== "" && `${mentionedName}.`.startsWith(packagePartPrefix)
	return isNameOfPackagePart && toCheckedText(skillEntry.check).includes(mentionedName.slice(packagePartPrefix.length))
}

// Allow the observed diagnostic, a field of the manifest and a name of the package part.
function isObservedName(mentionedName: string, skillEntry: SkillEntry): boolean {
	const { check } = skillEntry
	const isObservedDiagnostic =
		(check.mode === "types" || check.mode === "compiler") && mentionedName === `TS${check.diagnostic}`
	return isObservedDiagnostic || matchesMetadata(mentionedName, check) || isPackagePartName(mentionedName, skillEntry)
}

function checkSkillReferences(claims: string, skillEntry: SkillEntry): void {
	const { check, api } = skillEntry
	const checkedText = toCheckedText(check)
	// Reject foreign domains, method names, diagnostic numbers and unchecked outcomes.
	for (const token of claims.match(/\b[A-Za-z_$][\w$-]*(?:\.[\w$-]+)+(?:\(\))?|\bTS\d{3,6}\b/g) ?? []) {
		const mentionedName = token.replace(/\(\)$/, "")
		// Allow identifiers from the examples.
		if (checkedText.includes(mentionedName) || isObservedName(mentionedName, skillEntry)) {
			continue
		}
		// Permit local receiver names to differ for an observed method.
		if (
			(mentionedName === api || token.endsWith("()")) &&
			checkedText.includes(`.${mentionedName.split(".").at(-1)}(`)
		) {
			continue
		}

		// No example or observation has this name.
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

function checkReturnClaim(observationAfterRelease: string, { registry, why }: SkillEntry): void {
	if (!observationAfterRelease) {
		return
	}
	// Compare literal return claims with the in-range result. For a Go call, compare them with the value of the result.
	const goCallResult = toGoCallResult(observationAfterRelease)
	const observedValue = goCallResult ? `value:${JSON.stringify(goCallResult.value)}` : observationAfterRelease
	for (const outcome of why.matchAll(/\b(?:returns?|yields?|produces?)\s+(true|false|null|-?\d+(?:\.\d+)?)\b/gi)) {
		if (observedValue !== `value:${outcome[1]?.toLowerCase()}`) {
			throw Error("Unobserved value")
		}
	}
	// Skip the other registries, because only a Go call returns an error beside its value.
	if (registry !== "go") {
		return
	}
	// Compare each claim about that error, such as "returns an error", "returns no error" or "no longer returns an
	// error". A panic, a compiler message and a value alone have no returned error.
	const errorClaims = why.matchAll(
		/\b(no longer |not |never )?(?:returns?|yields?|gives?) (an?|no) (nil )?(?:\w+ )?error\b/gi,
	)
	for (const [, negationWord, articleWord, nilWord] of errorClaims) {
		// Read a negated "no error" as a claim of an error.
		const isNoErrorClaim = articleWord?.toLowerCase() === "no" || Boolean(nilWord)
		const isErrorClaimed = Boolean(negationWord) === isNoErrorClaim
		if (Boolean(goCallResult?.error) !== isErrorClaimed) {
			throw Error("Unobserved error")
		}
	}
}
