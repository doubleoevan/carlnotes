// the version rules of every ecosystem, the version forms of npm packages, Go modules, crates and Rust itself, and the
// version that a release tag ends in

import type { PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import { swiftVersion } from "@carlnotes/contracts/swiftPackage"
import { compareComposerVersions, isStableComposerVersion } from "./composerVersions"
import { compareMavenVersions, isStableMavenVersion } from "./mavenVersions"
import { compareNugetVersions, isStableNugetVersion } from "./nugetVersions"
import { comparePythonVersions, isStablePythonVersion } from "./pythonVersions"
import { compareGemVersions, isStableGemVersion } from "./rubyGemVersions"

// how an ecosystem orders its versions and tells a release from a pre-release
type VersionRules = {
	compareVersions: (firstVersion: string, secondVersion: string) => number
	isStableVersion: (packageVersion: string) => boolean
}
const SEMVER_RULES: VersionRules = { compareVersions: Bun.semver.order, isStableVersion }
const VERSION_RULES: Record<PackageEcosystem, VersionRules> = {
	npm: SEMVER_RULES,
	// Normalize a tag before it enters this list. A stored Swift release must match the offline verifier exactly.
	swift: { compareVersions: Bun.semver.order, isStableVersion: (version) => swiftVersion(version) === version },
	cocoapods: { compareVersions: comparePodVersions, isStableVersion: (version) => podVersion(version) === version },
	go: SEMVER_RULES,
	pypi: { compareVersions: comparePythonVersions, isStableVersion: isStablePythonVersion },
	cargo: SEMVER_RULES,
	maven: { compareVersions: compareMavenVersions, isStableVersion: isStableMavenVersion },
	composer: { compareVersions: compareComposerVersions, isStableVersion: isStableComposerVersion },
	nuget: { compareVersions: compareNugetVersions, isStableVersion: isStableNugetVersion },
	rubygems: { compareVersions: compareGemVersions, isStableVersion: isStableGemVersion },
}

// a release with no prerelease: 1.2.3 on npm, and v1.2.3 or v2.0.0+incompatible for a Go module
const STABLE_VERSION_PATTERN = /^(?:\d+\.\d+\.\d+|v\d+\.\d+\.\d+(?:\+incompatible)?)$/

// the commit time and hash that end the version that Go gives an untagged commit
const PSEUDO_VERSION_PATTERN = /^v\d+\.\d+\.\d+-(?:[\w.-]+\.)?\d{14}-[0-9a-f]{12}(?:\+incompatible)?$/

// a go line such as 1.24, 1.24.3 or 1.25rc1, and a toolchain line with go before the version
const GO_VERSION_PATTERN = /^(?:go)?(\d+)\.(\d+)(?:\.(\d+)|(beta|rc)(\d+))?/

// the numbers of a Rust version. the minor and patch numbers may be missing, and the rest of a toolchain channel may
// follow the numbers
const RUST_VERSION_PATTERN = /^(\d{1,9})(?:\.(\d{1,9}))?(?:\.(\d{1,9}))?(?:-.+)?$/

// a crate version: three numbers, then an optional prerelease and build
const CRATE_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

// one comparator of a Cargo requirement: an optional operator, then up to three parts that are numbers or wildcards,
// then an optional prerelease and build
const CARGO_COMPARATOR_PATTERN = /^(?:[=^~]|[<>]=?)?\s*(?:\d+|\*)(?:\.(?:\d+|\*)){0,2}(?:-[\w.-]+)?(?:\+[\w.-]+)?$/

/**
 * Returns the version rules of an ecosystem. A package with no ecosystem is an npm package.
 */
export function toVersionRules(ecosystem: PackageEcosystem = "npm"): VersionRules {
	return VERSION_RULES[ecosystem]
}

/**
 * Checks whether a version of an npm package or a Go module is a release instead of a prerelease or an untagged commit.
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

/**
 * Orders two Rust versions with the earlier version first. A missing minor or patch number counts as 0. What follows
 * the numbers of a toolchain channel, as in 1.85.0-beta.1, is ignored, because Cargo checks a rust-version against the
 * numbers alone. Returns undefined if either version names no number, as the stable channel does.
 */
export function compareRustVersions(firstVersion: string, secondVersion: string): number | undefined {
	const firstPaddedVersion = toThreePartVersion(firstVersion)
	const secondPaddedVersion = toThreePartVersion(secondVersion)
	if (!firstPaddedVersion || !secondPaddedVersion) {
		return undefined
	}
	return Bun.semver.order(firstPaddedVersion, secondPaddedVersion)
}

/**
 * Checks whether a text names a Rust version by its numbers, as 1.85 does and the stable channel does not.
 */
export function isRustVersionNumber(rustVersion: string): boolean {
	return toThreePartVersion(rustVersion) !== undefined
}

// a Rust version's numbers as three parts, or undefined for a text that starts with no number
function toThreePartVersion(rustVersion: string): string | undefined {
	const [, major, minor = "0", patch = "0"] = rustVersion.trim().match(RUST_VERSION_PATTERN) ?? []
	return major === undefined ? undefined : `${Number(major)}.${Number(minor)}.${Number(patch)}`
}

/**
 * Checks whether a text is a crate version in full: three numbers, then an optional prerelease and build.
 */
export function isCrateVersion(crateVersion: string): boolean {
	return CRATE_VERSION_PATTERN.test(crateVersion)
}

/**
 * Checks whether a crate version satisfies a Cargo requirement. As Cargo reads it, a comparator with no operator is a
 * caret requirement unless it has a wildcard, and a comma joins two comparators that must both hold.
 */
export function satisfiesCargoRequirement(crateVersion: string, cargoRequirement: string): boolean {
	// Bun accepts a text that is no range as any version, so check each comparator's form first
	const cargoComparators = cargoRequirement.split(",").map((cargoComparator) => cargoComparator.trim())
	if (!cargoComparators.every((cargoComparator) => CARGO_COMPARATOR_PATTERN.test(cargoComparator))) {
		return false
	}

	// name the caret that Cargo implies. a space joins two comparators for Bun, as a comma does for Cargo
	const semverRange = cargoComparators
		.map((cargoComparator) => (/^\d[^*]*$/.test(cargoComparator) ? `^${cargoComparator}` : cargoComparator))
		.map(removeBuildPart)
		.join(" ")
	return Bun.semver.satisfies(removeBuildPart(crateVersion), semverRange)
}

// Cargo never compares the build part of a version or a comparator. Bun reads a hyphen in that part as a prerelease
function removeBuildPart(versionText: string): string {
	return versionText.replace(/\+.*$/s, "")
}

/**
 * Checks whether a later release of a crate can break the code that uses the installed version. Cargo holds a crate to
 * the first number of its version that is not zero, so 0.8.0 can break code that uses 0.7.5 and 1.3.0 cannot break
 * code that uses 1.2.3.
 */
export function isBreakingCrateRelease(installedCrateVersion: string, laterCrateVersion: string): boolean {
	// the installed version with no operator is the caret requirement that names Cargo's compatible versions
	return !satisfiesCargoRequirement(laterCrateVersion, installedCrateVersion)
}

// a tag with the listed version that it ends in and the text in front of the version
export type VersionTag = { tagName: string; tagPrefix: string; releaseVersion: string }

/**
 * Returns a tag with the listed version that it ends in, or undefined for a tag that ends in none.
 */
export function toVersionTag(
	tagName: string,
	toListedVersion: (versionText: string) => string,
): VersionTag | undefined {
	// try each place where a version can start. the package's name can hold a number too, and a dot can join the two
	for (const { index: digitIndex } of tagName.matchAll(/(?<!\d\.?|^\.)\d/g)) {
		const releaseVersion = toListedVersion(tagName.slice(digitIndex))
		if (releaseVersion) {
			return { tagName, tagPrefix: tagName.slice(0, digitIndex), releaseVersion }
		}
	}
	return undefined
}

// Keep two-component releases addressable by the exact registry spelling.
export function podVersion(tag: string) {
	return /^v?(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/.test(tag) ? tag.replace(/^v/, "") : swiftVersion(tag)
}

export function comparePodVersions(first: string, second: string) {
	const complete = (value: string) => (/^\d+\.\d+$/.test(value) ? value + ".0" : value)
	return Bun.semver.order(complete(first), complete(second))
}
