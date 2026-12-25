// order the versions of NuGet packages by NuGet's rules, and read the version that a project asks for

// up to four numbers, then an optional prerelease tag and an optional build text
const NUGET_VERSION_PATTERN = /^(\d{1,10}(?:\.\d{1,10}){0,3})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

// how many numbers a version has. a missing number counts as 0
const VERSION_NUMBER_COUNT = 4

// a version with its numbers and the parts of its prerelease tag. a release has no part
type NugetVersion = { numbers: number[]; prereleaseParts: string[] }

// a range such as [1.2, 2.0), (,3.0] or [1.2.3]
const NUGET_RANGE_PATTERN = /^([[(])\s*([^\s,[\]()]*)\s*(?:(,)\s*([^\s,[\]()]*)\s*)?([\])])$/

/** The versions that a project allows. An end with no version is open. */
type NugetRange = {
	lowestVersion: string
	highestVersion: string
	// whether the range includes the versions at its ends
	isLowestIncluded: boolean
	isHighestIncluded: boolean
}

/**
 * Orders two NuGet versions with the earlier version first. The build text of a version never counts.
 */
export function compareNugetVersions(firstVersion: string, secondVersion: string): number {
	const firstParsedVersion = toNugetVersion(firstVersion)
	const secondParsedVersion = toNugetVersion(secondVersion)
	for (const [numberIndex, firstNumber] of firstParsedVersion.numbers.entries()) {
		// compare each number until a number differs
		const numberDifference = firstNumber - (secondParsedVersion.numbers[numberIndex] ?? 0)
		if (numberDifference !== 0) {
			return numberDifference
		}
	}

	// a prerelease comes before the release of the same numbers
	if (!firstParsedVersion.prereleaseParts.length || !secondParsedVersion.prereleaseParts.length) {
		return secondParsedVersion.prereleaseParts.length - firstParsedVersion.prereleaseParts.length
	}
	return comparePrereleaseParts(firstParsedVersion.prereleaseParts, secondParsedVersion.prereleaseParts)
}

/**
 * Checks whether a NuGet version is a release and not a prerelease.
 */
export function isStableNugetVersion(nugetVersion: string): boolean {
	return isNugetVersion(nugetVersion) && !toNugetVersion(nugetVersion).prereleaseParts.length
}

/**
 * Checks whether a text is one NuGet version and not a range or a floating version.
 */
export function isNugetVersion(versionText: string): boolean {
	return NUGET_VERSION_PATTERN.test(versionText)
}

/**
 * Writes a version as nuget.org writes it in an address: three numbers, a fourth one only if it is not 0, and the
 * prerelease tag in lower case. The build text is left out.
 */
export function toNormalizedNugetVersion(nugetVersion: string): string {
	const { numbers: versionNumbers, prereleaseParts } = toNugetVersion(nugetVersion)
	const numberText = (versionNumbers.at(-1) ? versionNumbers : versionNumbers.slice(0, -1)).join(".")
	return prereleaseParts.length ? `${numberText}-${prereleaseParts.join(".")}` : numberText
}

/**
 * Returns the version that NuGet installs for a range with no lockfile, which is the lowest one that fits. Returns
 * undefined for a version that can move, such as 1.2.*, and for a range that does not start at a version.
 */
export function toLowestNugetVersion(rangeText: string): string | undefined {
	const nugetRange = toNugetRange(rangeText)
	return nugetRange?.isLowestIncluded && isNugetVersion(nugetRange.lowestVersion) ? nugetRange.lowestVersion : undefined
}

/**
 * Checks whether a text is a range, one version or a version that can move.
 */
export function isNugetRange(rangeText: string): boolean {
	return toNugetRange(rangeText) !== undefined
}

/**
 * Checks whether two texts allow the same versions, such as 1.2 and [1.2.0, ).
 */
export function isSameNugetRange(firstRangeText: string, secondRangeText: string): boolean {
	const [firstRange, secondRange] = [toNugetRange(firstRangeText), toNugetRange(secondRangeText)]
	return (
		!!firstRange &&
		!!secondRange &&
		// both ends have to be the same
		firstRange.isLowestIncluded === secondRange.isLowestIncluded &&
		firstRange.isHighestIncluded === secondRange.isHighestIncluded &&
		isSameRangeEnd(firstRange.lowestVersion, secondRange.lowestVersion) &&
		isSameRangeEnd(firstRange.highestVersion, secondRange.highestVersion)
	)
}

// an open end and a version that can move are compared as written
function isSameRangeEnd(firstVersion: string, secondVersion: string): boolean {
	return isNugetVersion(firstVersion) && isNugetVersion(secondVersion)
		? compareNugetVersions(firstVersion, secondVersion) === 0
		: firstVersion.toLowerCase() === secondVersion.toLowerCase()
}

function toNugetRange(rangeText: string): NugetRange | undefined {
	// a version alone allows itself and each later version
	const trimmedText = rangeText.trim()
	const writtenRange = /^[[(]/.test(trimmedText) ? trimmedText : `[${trimmedText},)`
	const [, openingBracket, lowestVersion = "", commaSign, highestVersion = "", closingBracket] =
		writtenRange.match(NUGET_RANGE_PATTERN) ?? []

	// [1.2.3] allows one version. any other end is a version, an open end or a version that can move
	const upperVersion = commaSign ? highestVersion : lowestVersion
	const isReadableRange = [lowestVersion, upperVersion].every(
		(versionText) => !versionText || versionText.includes("*") || isNugetVersion(versionText),
	)
	if (!openingBracket || !isReadableRange || (!lowestVersion && !upperVersion)) {
		return undefined
	}
	return {
		lowestVersion,
		highestVersion: upperVersion,
		isLowestIncluded: openingBracket === "[" && !!lowestVersion,
		isHighestIncluded: closingBracket === "]" && !!upperVersion,
	}
}

// a text that is no version counts as 0.0.0.0
function toNugetVersion(versionText: string): NugetVersion {
	const [, numberText = "", prereleaseTag] = versionText.match(NUGET_VERSION_PATTERN) ?? []
	const writtenNumbers = numberText.split(".").map(Number)
	const versionNumbers = Array.from(
		{ length: VERSION_NUMBER_COUNT },
		(_, numberIndex) => writtenNumbers[numberIndex] ?? 0,
	)

	// NuGet reads the tag in any letter case
	return { numbers: versionNumbers, prereleaseParts: prereleaseTag?.toLowerCase().split(".") ?? [] }
}

// a number comes before a word, and the shorter of two tags with the same start comes first
function comparePrereleaseParts(firstParts: string[], secondParts: string[]): number {
	for (const [partIndex, firstPart] of firstParts.entries()) {
		const secondPart = secondParts[partIndex]
		if (secondPart === undefined) {
			return 1
		}

		// compare the first parts that differ
		if (firstPart === secondPart) {
			continue
		}

		// compare two numbers by value and two words by their letters
		const [isFirstNumber, isSecondNumber] = [/^\d+$/.test(firstPart), /^\d+$/.test(secondPart)]
		if (isFirstNumber && isSecondNumber) {
			return Number(firstPart) - Number(secondPart)
		}
		// put the number before the word
		if (isFirstNumber !== isSecondNumber) {
			return isFirstNumber ? -1 : 1
		}
		return firstPart < secondPart ? -1 : 1
	}

	// no part differs. the longer tag comes later
	return firstParts.length - secondParts.length
}
