// order the versions of Maven artifacts by Maven's rules

// the words that mark a version as a pre-release. a single letter counts only directly before a number
const PRERELEASE_WORDS = "alpha|beta|milestone|rc|cr|snapshot|pre|pr|preview|prerelease|dev|ea|[abm](?=\\d)"
const PRERELEASE_PATTERN = new RegExp(`(?<![a-z])(?:${PRERELEASE_WORDS})(?![a-z])`, "i")

// the first word that names neither a pre-release nor a release, with the text after it
const FLAVOR_PATTERN = new RegExp(`(?<![a-z])(?!(?:${PRERELEASE_WORDS}|release|final|ga|sp)(?![a-z]))[a-z].*$`, "is")

// a build's date with the letters before it and the numbers after it, such as `v20210927` in `9.4.44.v20210927`
const BUILD_DATE_PATTERN = /[.-]?(?<![a-z])[a-z]*(?:19|20)\d{6,12}(?:[.-]\d+)*/gi

// a version that is a date, such as `20040616`. it sorts above every numbered release of the same artifact
const DATE_VERSION_PATTERN = /^(?:19|20)\d{6}/
const DATE_VERSION_FLAVOR = "date"

// the qualifiers that Maven orders before every other word. an empty qualifier is the release itself
const QUALIFIER_ORDER = ["alpha", "beta", "milestone", "rc", "snapshot", "", "sp"]

// the other spellings of a qualifier, and the letters that shorten a qualifier directly before a number
const QUALIFIER_SPELLINGS: Record<string, string> = { cr: "rc", ga: "", final: "", release: "" }
const QUALIFIER_LETTERS: Record<string, string> = { a: "alpha", b: "beta", m: "milestone" }

// the kinds of a version's parts in Maven's order
const QUALIFIER = 0
const NUMBER_AFTER_HYPHEN = 1
const NUMBER_AFTER_DOT = 2

// one part of a version. Maven compares two parts by their kinds, then by their orders, then by their words
type VersionPart = {
	partKind: typeof QUALIFIER | typeof NUMBER_AFTER_HYPHEN | typeof NUMBER_AFTER_DOT
	// the number itself, or the place of a qualifier in Maven's order
	partOrder: number | bigint
	qualifier: string
}

// what the shorter of two versions counts as having where only the longer one has a part
const ZERO_PART: VersionPart = { partKind: NUMBER_AFTER_DOT, partOrder: 0n, qualifier: "" }
const RELEASE_PART: VersionPart = { partKind: QUALIFIER, partOrder: QUALIFIER_ORDER.indexOf(""), qualifier: "" }

/**
 * Orders two Maven versions with the earlier version first.
 */
export function compareMavenVersions(firstVersion: string, secondVersion: string): number {
	const firstParts = toVersionParts(firstVersion)
	const secondParts = toVersionParts(secondVersion)
	for (let i = 0; i < Math.max(firstParts.length, secondParts.length); i++) {
		// compare each part until a part differs
		const firstPart = firstParts[i] ?? toMissingPart(secondParts[i])
		const secondPart = secondParts[i] ?? toMissingPart(firstParts[i])
		const partDifference = compareVersionParts(firstPart, secondPart)
		if (partDifference !== 0) {
			return partDifference
		}
	}

	// no part differs
	return 0
}

/**
 * Checks whether a version is a release. A version is a pre-release only if one of its qualifiers says so.
 */
export function isStableMavenVersion(mavenVersion: string): boolean {
	return !PRERELEASE_PATTERN.test(mavenVersion)
}

/**
 * Checks whether a text names one exact version.
 */
export function isExactMavenVersion(mavenVersion: string): boolean {
	// a range, a plus sign at the end and a word such as LATEST leave the choice to the build tool
	return /^\w[\w.+-]*$/.test(mavenVersion) && !/\+$|^(?:latest|release)(?:\.|$)/i.test(mavenVersion)
}

/**
 * Lists the stable versions that have the installed version's flavor or none.
 */
export function listFlavorReleases(releaseVersions: string[], installedVersion: string): string[] {
	return releaseVersions.filter(
		(releasedVersion) =>
			isStableMavenVersion(releasedVersion) && matchesMavenFlavor({ installedVersion, releasedVersion }),
	)
}

/**
 * Returns the flavor of an artifact's newest release, such as `jre` for Guava. Returns an empty string if the same
 * release exists without a flavor.
 */
export function toNewestMavenFlavor(listedVersions: string[]): string {
	const newestVersionWithoutFlavor = listFlavorReleases(listedVersions, "").sort(compareMavenVersions).at(-1)

	// leave out the dates, because a date sorts above every numbered release
	const newestVersion = listedVersions
		.filter((listedVersion) => isStableMavenVersion(listedVersion) && !DATE_VERSION_PATTERN.test(listedVersion))
		.sort(compareMavenVersions)
		.at(-1)
	if (!newestVersion) {
		return ""
	}

	// the same release can exist without the flavor too. 1.20-jre is no form of the release 1.2
	const isPlainToo =
		newestVersionWithoutFlavor &&
		new RegExp(`^${RegExp.escape(newestVersionWithoutFlavor)}(?!\\.?\\d)`).test(newestVersion)
	return isPlainToo ? "" : toMavenFlavor(newestVersion)
}

/**
 * Checks whether a release has the installed version's flavor or none. The android jar of Guava never follows its jre
 * jar.
 */
export function matchesMavenFlavor({
	installedVersion,
	releasedVersion,
}: {
	installedVersion: string
	releasedVersion: string
}): boolean {
	// a release that names no flavor follows every version
	const releasedFlavor = toMavenFlavor(releasedVersion)
	return !releasedFlavor || releasedFlavor === toMavenFlavor(installedVersion)
}

/**
 * Returns the flavor that a version's qualifier names, such as `jre` in `33.4.0-jre`, or an empty string.
 */
export function toMavenFlavor(mavenVersion: string): string {
	// versions that are dates have a flavor of their own. the date of a build is no flavor
	if (DATE_VERSION_PATTERN.test(mavenVersion)) {
		return DATE_VERSION_FLAVOR
	}
	const undatedVersion = mavenVersion.replace(BUILD_DATE_PATTERN, "")
	return undatedVersion.match(FLAVOR_PATTERN)?.[0].toLowerCase() ?? ""
}

/**
 * Returns a version without its flavor, such as `33.4.0` for `33.4.0-jre`.
 */
export function removeMavenFlavor(mavenVersion: string): string {
	const mavenFlavor = toMavenFlavor(mavenVersion)
	return mavenFlavor && mavenVersion.toLowerCase().endsWith(mavenFlavor)
		? mavenVersion.slice(0, -mavenFlavor.length).replace(/[.-]$/, "")
		: mavenVersion
}

function toVersionParts(mavenVersion: string): VersionPart[] {
	// write each shortened qualifier in full. a digit next to a letter then starts a new part, as a hyphen does
	const separatedVersion = mavenVersion
		.toLowerCase()
		.replace(/(?<![a-z])[abm](?=\d)/g, (qualifierLetter) => QUALIFIER_LETTERS[qualifierLetter] ?? qualifierLetter)
		.replace(/(?<=\d)(?=[^\d.-])|(?<=[^\d.-])(?=\d)/g, "-")

	// read the parts from the last one. a zero or a release name counts only if a number after a dot follows it
	const reversedParts: VersionPart[] = []
	for (const partText of separatedVersion.split(/(?=[.-])/).reverse()) {
		const versionPart = toVersionPart(partText)
		const isEmptyPart =
			versionPart.partOrder === ZERO_PART.partOrder || versionPart.partOrder === RELEASE_PART.partOrder
		// keep a part that says something, and an empty part inside a run of numbers
		if (!isEmptyPart || reversedParts.at(-1)?.partKind === NUMBER_AFTER_DOT) {
			reversedParts.push(versionPart)
		}
	}
	return reversedParts.reverse()
}

// read one part with the separator in front of it. the first part has no separator and counts as after a dot
function toVersionPart(partText: string): VersionPart {
	const partValue = partText.replace(/^[.-]/, "") || "0"
	if (/^\d+$/.test(partValue)) {
		const partKind = partText.startsWith("-") ? NUMBER_AFTER_HYPHEN : NUMBER_AFTER_DOT
		return { partKind, partOrder: BigInt(partValue), qualifier: "" }
	}

	// place a word that Maven does not know after every word it knows
	const qualifier = QUALIFIER_SPELLINGS[partValue] ?? partValue
	const knownOrder = QUALIFIER_ORDER.indexOf(qualifier)
	return { partKind: QUALIFIER, partOrder: knownOrder === -1 ? QUALIFIER_ORDER.length : knownOrder, qualifier }
}

function toMissingPart(otherPart?: VersionPart): VersionPart {
	return otherPart?.partKind === NUMBER_AFTER_DOT ? ZERO_PART : RELEASE_PART
}

function compareVersionParts(firstPart: VersionPart, secondPart: VersionPart): number {
	for (const partField of ["partKind", "partOrder", "qualifier"] as const) {
		if (firstPart[partField] !== secondPart[partField]) {
			return firstPart[partField] < secondPart[partField] ? -1 : 1
		}
	}
	return 0
}
