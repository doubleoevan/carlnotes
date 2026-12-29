import type { SkillEntry } from "@carlnotes/contracts/packageSkills"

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

// Reject claims that go beyond the tested operation and its single observation.
export function checkSkillClaims({ check, why, lookFor, fix, api }: SkillEntry): void {
	const observed = check.mode === "runtime" || check.mode === "example" ? check.after : ""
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
		if (check.mode === "removed" && check.member.split(/::|\./).at(-1) === error) {
			continue
		}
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
		if ((check.mode === "types" || check.mode === "compiler") && name === `TS${check.diagnostic}`) {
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
