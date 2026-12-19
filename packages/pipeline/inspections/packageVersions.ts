// parse and order the versions of npm packages and Go modules

// a release with no prerelease: 1.2.3 on npm, and v1.2.3 or v2.0.0+incompatible for a Go module
const STABLE_VERSION_PATTERN = /^(?:\d+\.\d+\.\d+|v\d+\.\d+\.\d+(?:\+incompatible)?)$/

// the commit time and hash that end the version that Go gives an untagged commit
const PSEUDO_VERSION_PATTERN = /^v\d+\.\d+\.\d+-(?:[\w.-]+\.)?\d{14}-[0-9a-f]{12}(?:\+incompatible)?$/

// a go line such as 1.24, 1.24.3 or 1.25rc1, and a toolchain line with go before the version
const GO_VERSION_PATTERN = /^(?:go)?(\d+)\.(\d+)(?:\.(\d+)|(beta|rc)(\d+))?/

/**
 * Checks whether a version is a release instead of a prerelease or an untagged commit.
 */
export function isStableVersion(version: string): boolean {
	return STABLE_VERSION_PATTERN.test(version)
}

/**
 * Checks whether a version names an untagged commit of a Go module.
 */
export function isPseudoVersion(version: string): boolean {
	return PSEUDO_VERSION_PATTERN.test(version)
}

/**
 * Returns the major number of a version.
 */
export function toMajorVersion(version: string): number {
	return Number.parseInt(version.replace(/^v/, ""), 10)
}

/**
 * Orders two Go versions with the earlier version first. A version with no patch number counts as patch 0.
 */
export function compareGoVersions(firstVersion: string, secondVersion: string): number {
	// compare each part until a part differs
	const secondParts = toGoVersionParts(secondVersion)
	for (const [partIndex, versionPart] of toGoVersionParts(firstVersion).entries()) {
		const partDifference = versionPart - (secondParts[partIndex] ?? 0)
		if (partDifference !== 0) {
			return partDifference
		}
	}

	// no part differs
	return 0
}

function toGoVersionParts(goVersion: string): number[] {
	const [, major = "0", minor = "0", patch = "0", prerelease, prereleaseNumber = "0"] =
		goVersion.match(GO_VERSION_PATTERN) ?? []

	// order a beta before a release candidate and both before the release
	if (prerelease) {
		return [Number(major), Number(minor), prerelease === "beta" ? 0 : 1, Number(prereleaseNumber)]
	}
	return [Number(major), Number(minor), 2, Number(patch)]
}
