// order the versions of Composer packages and read their constraints by Composer's rules

// one to four numbers. a date such as 20240101 is one number
const VERSION_NUMBERS_PATTERN = "v?(?<versionNumbers>\\d{1,15}(?:\\.\\d{1,15}){0,3})"

// what can follow the numbers: a stability with numbers of its own, the mark of a development version, and a build
const VERSION_STABILITY_PATTERN =
	"[._-]?(?<versionStability>stable|beta|b|rc|alpha|a|patch|pl|p)(?<stabilityNumbers>[.-]?\\d{1,15}(?:[.-]\\d{1,15})*)?"
const VERSION_PATTERN = new RegExp(
	`^${VERSION_NUMBERS_PATTERN}(?:${VERSION_STABILITY_PATTERN})?(?<developmentMark>[._-]?dev)?(?:\\+\\S+)?$`,
	"i",
)

// the stabilities in Composer's order. a version that names none is a release, and a patch follows its release
const STABILITY_NAMES = ["dev", "alpha", "beta", "rc", "stable", "patch"]
const STABILITY_SPELLINGS: Record<string, string> = { a: "alpha", b: "beta", p: "patch", pl: "patch" }
const DEVELOPMENT_STABILITY = STABILITY_NAMES.indexOf("dev")
const RELEASE_STABILITY = STABILITY_NAMES.indexOf("stable")

// where one version ends and the other goes on, the end comes before a number and after a development version
const VERSION_END_PART = -1
const DEVELOPMENT_VERSION_PART = -2

// a branch such as dev-main or 2.x-dev
const BRANCH_PATTERN = /^dev-|\.[x*]-dev$/i

// the wildcard of a numbered branch. Composer orders 2.x-dev after every release of 2
const BRANCH_WILDCARD_PATTERN = /\.[x*](?=-dev$)/i
const BRANCH_WILDCARD_NUMBER = ".9999999"

// a longer version or constraint is not read, so the work for one of them has a limit
const MAX_VERSION_LENGTH = 100
const MAX_CONSTRAINT_LENGTH = 1000

// the parts of one word in a constraint: `^`, `>=` or another operator, and a stability flag at the end
const OPERATOR_PATTERN = /^(\^|~|<>|!=|>=?|<=?|==?)?(.*)$/
const STABILITY_FLAG_PATTERN = /@(stable|rc|beta|alpha|dev)$/i

// a wildcard with up to three numbers before it, such as 1.2.* and x
const VERSION_WILDCARD_PATTERN = /^(?:v?(\d{1,15}(?:\.\d{1,15}){0,2})\.)?[x*](?:\.[x*])*$/i

// whether a version fits a bound, by the difference between the version and the bound
const OPERATOR_CHECKS = {
	"=": (partDifference: number) => partDifference === 0,
	"!=": (partDifference: number) => partDifference !== 0,
	"<": (partDifference: number) => partDifference < 0,
	"<=": (partDifference: number) => partDifference <= 0,
	">": (partDifference: number) => partDifference > 0,
	">=": (partDifference: number) => partDifference >= 0,
}

type ComposerVersion = {
	versionText: string
	versionNumbers: number[]
	// the stability's place in Composer's order and then its numbers. empty if the version names no stability
	stabilityParts: number[]
}

// one limit that a constraint sets
type VersionBound = {
	operator: keyof typeof OPERATOR_CHECKS
	versionParts: number[]
	versionText: string
}

/**
 * Orders two Composer versions with the earlier version first. Returns NaN if either one is a named branch or no
 * version.
 */
export function compareComposerVersions(firstVersion: string, secondVersion: string): number {
	const firstParsedVersion = readComposerVersion(firstVersion)
	const secondParsedVersion = readComposerVersion(secondVersion)
	return firstParsedVersion && secondParsedVersion
		? compareVersionParts(toVersionParts(firstParsedVersion), toVersionParts(secondParsedVersion))
		: Number.NaN
}

/**
 * Checks whether a version is a release. A patch such as 7.4.0-p1 is one, and a branch is none.
 */
export function isStableComposerVersion(composerVersion: string): boolean {
	const parsedVersion = readComposerVersion(composerVersion)
	return !!parsedVersion && (parsedVersion.stabilityParts[0] ?? RELEASE_STABILITY) >= RELEASE_STABILITY
}

/**
 * Checks whether a version is a branch, such as dev-main or 2.x-dev.
 */
export function isComposerBranch(composerVersion: string): boolean {
	return BRANCH_PATTERN.test(composerVersion)
}

/**
 * Checks whether a constraint allows a version. Returns undefined if the version or the constraint cannot be read.
 */
export function satisfiesComposerConstraint(composerVersion: string, versionConstraint: string): boolean | undefined {
	const parsedVersion = readComposerVersion(composerVersion)
	const constraintChoices = readConstraintChoices(versionConstraint)
	if (!parsedVersion || !constraintChoices) {
		return undefined
	}

	// allow the version if all bounds of one choice hold
	const versionParts = toVersionParts(parsedVersion)
	return constraintChoices.some((versionBounds) =>
		versionBounds.every((versionBound) =>
			OPERATOR_CHECKS[versionBound.operator](compareVersionParts(versionParts, versionBound.versionParts)),
		),
	)
}

/**
 * Returns the lowest version that a constraint allows, as the constraint writes it: 8.2 for `^8.2 || ^8.4`. Returns
 * undefined if the constraint has no lowest version or cannot be read.
 */
export function toLowestComposerVersion(versionConstraint: string): string | undefined {
	let lowestBound: VersionBound | undefined
	for (const versionBounds of readConstraintChoices(versionConstraint) ?? []) {
		// take the highest lower bound of a choice
		const [lowerBound] = versionBounds
			.filter(
				(versionBound) =>
					versionBound.operator === ">=" || versionBound.operator === ">" || versionBound.operator === "=",
			)
			.sort((firstBound, secondBound) => compareVersionParts(secondBound.versionParts, firstBound.versionParts))
		if (!lowerBound) {
			return undefined
		}

		// keep the lowest one of all choices
		if (!lowestBound || compareVersionParts(lowerBound.versionParts, lowestBound.versionParts) < 0) {
			lowestBound = lowerBound
		}
	}
	return lowestBound?.versionText
}

/**
 * Returns the version of a constraint that allows one version alone, such as `7.8.1` or `=7.8.1`.
 */
export function toExactComposerVersion(versionConstraint: string): string | undefined {
	// return no exact version for a constraint with a choice of versions
	const [versionBounds = []] = versionConstraint.includes("|") ? [] : (readConstraintChoices(versionConstraint) ?? [])
	const [versionBound, ...otherBounds] = versionBounds
	return versionBound?.operator === "=" && !otherBounds.length ? versionBound.versionText : undefined
}

/**
 * Returns the constraint that Composer writes for a release: `^8.1` for 8.1.3 and `^0.4.2` for 0.4.2.
 */
export function toCaretConstraint(composerVersion: string): string {
	const [majorNumber = 0, minorNumber = 0, patchNumber = 0] = readComposerVersion(composerVersion)?.versionNumbers ?? []
	return majorNumber === 0 ? `^0.${minorNumber}.${patchNumber}` : `^${majorNumber}.${minorNumber}`
}

function readComposerVersion(versionText: string): ComposerVersion | undefined {
	if (versionText.length > MAX_VERSION_LENGTH) {
		return undefined
	}

	// read the numbers, the stability and the mark of a development version
	const numberedVersion = versionText.trim().replace(BRANCH_WILDCARD_PATTERN, BRANCH_WILDCARD_NUMBER)
	const { versionNumbers, versionStability, stabilityNumbers, developmentMark } =
		numberedVersion.match(VERSION_PATTERN)?.groups ?? {}
	if (!versionNumbers) {
		return undefined
	}

	// place the stability, with its numbers after it
	const stabilityParts: number[] = []
	const stabilityName = versionStability?.toLowerCase() ?? (developmentMark ? "dev" : undefined)
	if (stabilityName) {
		stabilityParts.push(STABILITY_NAMES.indexOf(STABILITY_SPELLINGS[stabilityName] ?? stabilityName))
		stabilityParts.push(...(stabilityNumbers?.match(/\d+/g) ?? []).map(Number))
	}

	// put 1.0-beta2-dev before 1.0-beta2
	if (versionStability && developmentMark) {
		stabilityParts.push(DEVELOPMENT_VERSION_PART)
	}
	return { versionText, versionNumbers: versionNumbers.split(".").map(Number), stabilityParts }
}

// the parts of a version in the order in which Composer compares them: four numbers, then the stability
function toVersionParts(
	{ versionNumbers, stabilityParts }: ComposerVersion,
	missingStability = RELEASE_STABILITY,
): number[] {
	const [majorNumber = 0, minorNumber = 0, patchNumber = 0, buildNumber = 0] = versionNumbers
	return [
		majorNumber,
		minorNumber,
		patchNumber,
		buildNumber,
		...(stabilityParts.length ? stabilityParts : [missingStability]),
	]
}

function compareVersionParts(firstVersionParts: number[], secondVersionParts: number[]): number {
	// compare the parts up to the first one that differs
	for (let i = 0; i < Math.max(firstVersionParts.length, secondVersionParts.length); i++) {
		const partDifference = (firstVersionParts[i] ?? VERSION_END_PART) - (secondVersionParts[i] ?? VERSION_END_PART)
		if (partDifference !== 0) {
			return partDifference
		}
	}
	return 0
}

// the choices of a constraint, each with the bounds that must all hold. a choice with no bound allows every version.
// returns undefined if a part of the constraint cannot be read
function readConstraintChoices(versionConstraint: string): VersionBound[][] | undefined {
	if (versionConstraint.length > MAX_CONSTRAINT_LENGTH) {
		return undefined
	}
	const constraintChoices: VersionBound[][] = []
	for (const constraintChoiceText of versionConstraint.split(/\|\|?/)) {
		// drop the alias of `dev-main as 1.0`, write `1.0 - 2.0` with a bar and join each operator to its version
		const versionBoundTexts = constraintChoiceText
			.trim()
			.replace(/^([^,\s]+)\s+as\s+[^,\s]+$/, "$1")
			.replace(/(?<=\S)\s+-\s+/g, "|")
			.replace(/([<>=!])\s+/g, "$1")
			.split(/[\s,]+/)

		// skip a named branch, which allows no release
		if (versionBoundTexts.some((versionBoundText) => /^dev-/i.test(versionBoundText))) {
			continue
		}

		// leave the whole constraint unread if one bound cannot be read
		const choiceBounds = versionBoundTexts.map((versionBoundText) => readVersionBounds(versionBoundText))
		if (!choiceBounds.every((versionBounds) => versionBounds !== undefined)) {
			return undefined
		}
		constraintChoices.push(choiceBounds.flat())
	}
	return constraintChoices
}

// the bounds that one word of a constraint sets
function readVersionBounds(versionBoundText: string): VersionBound[] | undefined {
	// allow every version for a stability flag alone
	const stabilityFlag = versionBoundText.match(STABILITY_FLAG_PATTERN)?.[1]?.toLowerCase()
	const boundTextWithoutFlag = versionBoundText.replace(STABILITY_FLAG_PATTERN, "").replace(/#.*$/, "")
	const [lowVersionText = "", highVersionText] = (
		stabilityFlag && !boundTextWithoutFlag ? "*" : boundTextWithoutFlag
	).split("|")
	if (highVersionText !== undefined) {
		return readHyphenRange(lowVersionText, highVersionText)
	}

	// keep the numbers of 1.2.*, and allow every version for *
	const wildcardMatch = lowVersionText.match(VERSION_WILDCARD_PATTERN)
	if (wildcardMatch) {
		const wildcardVersion = readComposerVersion(wildcardMatch[1] ?? "")
		return wildcardVersion ? toNumberRange(wildcardVersion, wildcardVersion.versionNumbers.length) : []
	}

	// read a version with no operator as an exact one
	const [, constraintOperator = "=", versionText = ""] = lowVersionText.match(OPERATOR_PATTERN) ?? []
	const parsedVersion = readComposerVersion(versionText)
	return parsedVersion && toOperatorBounds(constraintOperator, parsedVersion, stabilityFlag)
}

function toOperatorBounds(
	constraintOperator: string,
	parsedVersion: ComposerVersion,
	stabilityFlag?: string,
): VersionBound[] {
	// keep every number up to the first one that is not zero for `^`
	const { versionNumbers, versionText } = parsedVersion
	if (constraintOperator === "^") {
		const firstNonzeroIndex = versionNumbers.slice(0, 3).findIndex((versionNumber) => versionNumber !== 0)
		return toNumberRange(
			parsedVersion,
			firstNonzeroIndex === -1 ? Math.min(versionNumbers.length, 3) : firstNonzeroIndex + 1,
		)
	}

	// keep every number but the last one for `~`
	if (constraintOperator === "~") {
		return toNumberRange(parsedVersion, Math.max(1, versionNumbers.length - 1))
	}
	if (constraintOperator === "=" || constraintOperator === "==") {
		return [{ operator: "=", versionParts: toVersionParts(parsedVersion), versionText }]
	}

	// leave the pre-releases of 2.0 out of `<2.0`, and let `>=2.0` have them. a flag such as @beta moves the limit
	const defaultStability =
		constraintOperator === "<" || constraintOperator === ">=" ? DEVELOPMENT_STABILITY : RELEASE_STABILITY
	const hasPrereleaseFlag = stabilityFlag && stabilityFlag !== "stable"
	const missingStability = hasPrereleaseFlag ? STABILITY_NAMES.indexOf(stabilityFlag) : defaultStability
	return [
		{
			operator: constraintOperator === "<>" ? "!=" : (constraintOperator as VersionBound["operator"]),
			versionParts: toVersionParts(parsedVersion, missingStability),
			versionText,
		},
	]
}

// `1.0 - 2.0` includes every version that starts with 2.0, and `1.0 - 2.0.3` ends at 2.0.3
function readHyphenRange(lowVersionText: string, highVersionText: string): VersionBound[] | undefined {
	const lowVersion = readComposerVersion(lowVersionText)
	const highVersion = readComposerVersion(highVersionText)
	if (!lowVersion || !highVersion) {
		return undefined
	}
	const isHighVersionPartial = highVersion.versionNumbers.length < 3 && !highVersion.stabilityParts.length
	return [
		toLowerBound(lowVersion),
		isHighVersionPartial
			? toUpperBound(highVersion, highVersion.versionNumbers.length)
			: { operator: "<=", versionParts: toVersionParts(highVersion), versionText: highVersionText },
	]
}

// the range from a version up to the next value of its last kept number: from 1.2.3 up to 2 if one number is kept
function toNumberRange(parsedVersion: ComposerVersion, keptNumberCount: number): VersionBound[] {
	return [toLowerBound(parsedVersion), toUpperBound(parsedVersion, keptNumberCount)]
}

function toLowerBound(parsedVersion: ComposerVersion): VersionBound {
	return {
		operator: ">=",
		versionParts: toVersionParts(parsedVersion, DEVELOPMENT_STABILITY),
		versionText: parsedVersion.versionText,
	}
}

function toUpperBound({ versionNumbers }: ComposerVersion, keptNumberCount: number): VersionBound {
	// raise the last kept number by one
	const nextVersionNumbers = versionNumbers.slice(0, keptNumberCount)
	nextVersionNumbers[keptNumberCount - 1] = (nextVersionNumbers[keptNumberCount - 1] ?? 0) + 1
	const versionText = nextVersionNumbers.join(".")
	const nextVersion = { versionText, versionNumbers: nextVersionNumbers, stabilityParts: [] }
	return { operator: "<", versionParts: toVersionParts(nextVersion, DEVELOPMENT_STABILITY), versionText }
}
