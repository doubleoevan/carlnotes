// order the versions of gems and read their requirements by the rules of RubyGems

import { OPERATOR_CHECKS, type VersionOperator } from "./versionOperators"

// a number, then numbers and words between dots. a dash starts a prerelease
const GEM_VERSION_PATTERN = /^\d+(?:\.[0-9a-z]+)*(?:-[0-9a-z-]+(?:\.[0-9a-z-]+)*)?$/i

// one requirement with no space around it: an optional operator and a version
const GEM_REQUIREMENT_PATTERN = /^(~>|!=|>=|<=|=|>|<)?\s*(\S+)$/

// a longer version is not read, so the work for one version has a limit
const MAX_VERSION_LENGTH = 100

// the operator that allows the later versions of one series: ~> 7.1.2 allows every 7.1 from 7.1.2 on
const SERIES_OPERATOR = "~>"

type VersionPart = bigint | string

type GemVersion = {
	// the numbers and words in the order in which RubyGems compares them. 1.0.0 has the part 1 alone
	versionParts: VersionPart[]
	// the numbers before the first word
	releaseNumbers: bigint[]
	isPrerelease: boolean
}

// one requirement with the version that it names
type VersionBound = {
	versionOperator: VersionOperator | typeof SERIES_OPERATOR
	versionText: string
	boundVersion: GemVersion
}

/**
 * Orders two gem versions with the earlier version first. Returns NaN if either text is no version.
 */
export function compareGemVersions(firstVersion: string, secondVersion: string): number {
	const firstGemVersion = readGemVersion(firstVersion)
	const secondGemVersion = readGemVersion(secondVersion)
	return firstGemVersion && secondGemVersion
		? compareVersionParts(firstGemVersion.versionParts, secondGemVersion.versionParts)
		: Number.NaN
}

/**
 * Checks whether a text is a version that RubyGems can read.
 */
export function isGemVersion(versionText: string): boolean {
	return readGemVersion(versionText) !== undefined
}

/**
 * Checks whether a gem version is a release. RubyGems counts each version with a letter as a prerelease.
 */
export function isStableGemVersion(gemVersion: string): boolean {
	return readGemVersion(gemVersion)?.isPrerelease === false
}

/**
 * Checks whether a gem version fits all of a gem's requirements, such as `~> 7.1` and `>= 7.1.2`. Returns undefined if
 * the version or a requirement cannot be read.
 */
export function satisfiesGemRequirements(gemVersion: string, versionRequirements: string[]): boolean | undefined {
	const parsedVersion = readGemVersion(gemVersion)
	const versionBounds = versionRequirements.map(readVersionBound)
	if (!parsedVersion || !versionBounds.every((versionBound) => versionBound !== undefined)) {
		return undefined
	}
	return versionBounds.every((versionBound) => fitsVersionBound(parsedVersion, versionBound))
}

/**
 * Checks whether some version could fit all of these requirements. A requirement that cannot be read rules nothing out.
 */
export function canGemRequirementsMeet(versionRequirements: string[]): boolean {
	// if any version fits, then so does the lowest one of the requirements or the version right after it
	const lowestVersion = toLowestGemVersion(versionRequirements) ?? "0"
	return [lowestVersion, `${lowestVersion}.0.1`].some(
		(gemVersion) => satisfiesGemRequirements(gemVersion, versionRequirements) !== false,
	)
}

/**
 * Returns the version of a requirement that allows one version alone, such as `7.1.2` or `= 7.1.2`.
 */
export function toExactGemVersion(versionRequirements: string[]): string | undefined {
	const exactBound = versionRequirements
		.map(readVersionBound)
		.find((versionBound) => versionBound?.versionOperator === "=")
	return exactBound?.versionText
}

/**
 * Returns the version at which a gem's requirements start, which is 7.1 for both `>= 7.1` and `> 7.1`. Returns
 * undefined if no requirement sets a lower bound.
 */
export function toLowestGemVersion(versionRequirements: string[]): string | undefined {
	// take the highest one of the lower bounds
	const [lowestBound] = versionRequirements
		.map(readVersionBound)
		.filter((versionBound) => versionBound !== undefined)
		.filter(({ versionOperator }) => ["=", ">=", ">", SERIES_OPERATOR].includes(versionOperator))
		.sort((firstBound, secondBound) =>
			compareVersionParts(secondBound.boundVersion.versionParts, firstBound.boundVersion.versionParts),
		)
	return lowestBound?.versionText
}

/**
 * Returns the requirement that Bundler recommends for a release: `~> 7.1` for 7.1.3.
 */
export function toSeriesRequirement(gemVersion: string): string {
	const [majorNumber = 0n, minorNumber = 0n] = readGemVersion(gemVersion)?.releaseNumbers ?? []
	return `${SERIES_OPERATOR} ${majorNumber}.${minorNumber}`
}

function readGemVersion(versionText: string): GemVersion | undefined {
	const trimmedText = versionText.trim()
	if (trimmedText.length > MAX_VERSION_LENGTH || !GEM_VERSION_PATTERN.test(trimmedText)) {
		return undefined
	}

	// drop the zeros at the end, and those between the release and the first word: 1.0.rc1 equals 1.rc1
	const writtenVersion = trimmedText.replaceAll("-", ".pre.")
	const comparedVersion = writtenVersion.replace(/(?<=[a-z.])[.0]+$/i, "").replace(/(?<=^|\.)[.0]+(?=[a-z])/i, "")

	// split the release from the first word on
	const [releaseText = "", prereleaseText] = writtenVersion.split(/(?=[a-z])/i, 2)
	return {
		versionParts: toVersionParts(comparedVersion),
		releaseNumbers: (releaseText.match(/\d+/g) ?? []).map(BigInt),
		isPrerelease: prereleaseText !== undefined,
	}
}

// a part can be a date with more digits than a number holds
function toVersionParts(versionText: string): VersionPart[] {
	const partTexts = versionText.match(/\d+|[a-z]+/gi) ?? []
	return partTexts.map((partText) => (/^\d/.test(partText) ? BigInt(partText) : partText))
}

function compareVersionParts(firstParts: VersionPart[], secondParts: VersionPart[]): number {
	for (let i = 0; i < Math.max(firstParts.length, secondParts.length); i++) {
		// count a missing part as 0
		const [firstPart = 0n, secondPart = 0n] = [firstParts[i], secondParts[i]]
		if (firstPart === secondPart) {
			continue
		}

		// put a word before a number, and order two parts of one kind by their value
		if (typeof firstPart !== typeof secondPart) {
			return typeof firstPart === "string" ? -1 : 1
		}
		return firstPart < secondPart ? -1 : 1
	}
	return 0
}

function readVersionBound(versionRequirement: string): VersionBound | undefined {
	const [, versionOperator = "=", versionText = ""] = versionRequirement.trim().match(GEM_REQUIREMENT_PATTERN) ?? []
	const boundVersion = readGemVersion(versionText)
	return (
		boundVersion && { versionOperator: versionOperator as VersionBound["versionOperator"], versionText, boundVersion }
	)
}

function fitsVersionBound(gemVersion: GemVersion, { versionOperator, boundVersion }: VersionBound): boolean {
	const versionDifference = compareVersionParts(gemVersion.versionParts, boundVersion.versionParts)
	if (versionOperator !== SERIES_OPERATOR) {
		return OPERATOR_CHECKS[versionOperator](versionDifference)
	}

	// end the series at the next value of the number before the last one. 8.0.beta is no version of ~> 7.1
	const seriesEndNumbers = boundVersion.releaseNumbers.slice(0, Math.max(1, boundVersion.releaseNumbers.length - 1))
	seriesEndNumbers.push((seriesEndNumbers.pop() ?? 0n) + 1n)
	return versionDifference >= 0 && compareVersionParts(gemVersion.releaseNumbers, seriesEndNumbers) < 0
}
