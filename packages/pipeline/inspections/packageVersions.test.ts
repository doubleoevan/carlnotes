import { describe, expect, test } from "bun:test"
import type { PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	compareGoVersions,
	compareRustVersions,
	isBreakingCrateRelease,
	isPseudoVersion,
	isStableVersion,
	satisfiesCargoRequirement,
	toMajorVersion,
	toVersionRules,
} from "./packageVersions"

const UNTAGGED = "v0.0.0-20260110093000-abcdef123456"
const AFTER_A_TAG = "v1.2.4-0.20260110093000-abcdef123456"
const AFTER_A_PRERELEASE = "v1.3.0-rc.1.0.20260110093000-abcdef123456"

test("a release has no prerelease in either ecosystem", () => {
	for (const version of ["1.2.3", "v1.2.3", "v2.0.0+incompatible"]) {
		expect([version, isStableVersion(version)]).toEqual([version, true])
	}
	for (const version of ["1.2.3-beta.1", "v1.2.3-rc.1", UNTAGGED, AFTER_A_TAG, "1.2", "latest", "v1.2.3+build", ""]) {
		expect([version, isStableVersion(version)]).toEqual([version, false])
	}
})

test("a pseudo-version ends in a commit's time and hash", () => {
	for (const version of [UNTAGGED, AFTER_A_TAG, AFTER_A_PRERELEASE, `${UNTAGGED}+incompatible`]) {
		expect([version, isPseudoVersion(version)]).toEqual([version, true])
	}
	for (const version of ["v1.2.3", "v1.2.3-rc.1", "1.2.3"]) {
		expect([version, isPseudoVersion(version)]).toEqual([version, false])
	}
})

test("versions sort by number, with a commit between the tags around it", () => {
	const orderedVersions = [
		UNTAGGED,
		"v1.2.3",
		AFTER_A_TAG,
		"v1.2.4",
		"v1.3.0-rc.1",
		AFTER_A_PRERELEASE,
		"v1.3.0",
		"v1.10.0",
	]
	expect(orderedVersions.toReversed().sort(Bun.semver.order)).toEqual(orderedVersions)
	expect(["2.0.0", "10.0.0", "2.0.0-beta.1"].sort(Bun.semver.order)).toEqual(["2.0.0-beta.1", "2.0.0", "10.0.0"])
	expect(Bun.semver.order("v2.1.0+incompatible", "v2.0.9+incompatible")).toBe(1)
})

test("a range and a major number read the same way as before Go", () => {
	expect(Bun.semver.satisfies("20.1.0", ">=20")).toBe(true)
	expect(Bun.semver.satisfies("18.0.0", ">=20")).toBe(false)
	expect(["1.2.3", "v12.0.1", "v2.0.0+incompatible"].map(toMajorVersion)).toEqual([1, 12, 2])
})

// one version of each ecosystem that another ecosystem's rules would order or accept differently
test.each<[PackageEcosystem | undefined, string[], string]>([
	[undefined, ["1.0.0", "1.2.0", "1.10.0"], "1.10.0-rc.1"],
	["npm", ["1.0.0", "1.2.0", "1.10.0"], "1.10.0-rc.1"],
	["go", ["v1.2.3", "v1.10.0", "v2.0.0+incompatible"], "v1.11.0-rc.1"],
	["pypi", ["1.0", "1.0.post1", "1!0.5"], "1.0rc1"],
	["maven", ["5.3.39.RELEASE", "6.0.0.Final", "33.4.0-jre"], "6.1.0-M2"],
])("%s versions have one order and one stable rule", (ecosystem, orderedVersions, unstableVersion) => {
	const { compareVersions, isStableVersion: isStable } = toVersionRules(ecosystem)
	expect(orderedVersions.toReversed().sort(compareVersions)).toEqual(orderedVersions)
	expect(orderedVersions.filter(isStable)).toEqual(orderedVersions)
	expect(isStable(unstableVersion)).toBe(false)
})

describe("Go versions", () => {
	test.each([
		["1.24", "1.24.0", 0],
		["go1.24.3", "1.24.3", 0],
		["1.24.1", "1.24", 1],
		["1.9", "1.21", -1],
		["1.25beta1", "1.25rc1", -1],
		["1.25rc2", "1.25", -1],
	])("%s against %s", (firstVersion, secondVersion, expectedOrder) => {
		expect(Math.sign(compareGoVersions(firstVersion, secondVersion))).toBe(expectedOrder)
	})
})

test("two Rust versions are ordered by their numbers after padding to three parts", () => {
	// Bun.semver.order("1.85", "1.85.0") is 1, which would refuse a project on 1.85.0 a release that needs 1.85
	expect(compareRustVersions("1.85", "1.85.0")).toBe(0)
	expect(compareRustVersions("1.85.0", "1.85")).toBe(0)
	expect(compareRustVersions("1", "1.0.0")).toBe(0)
	expect(compareRustVersions("1.84.1", "1.85")).toBe(-1)
	expect(compareRustVersions("1.85.1", "1.85")).toBe(1)
	expect(compareRustVersions("1.100", "1.99.0")).toBe(1)
	expect(compareRustVersions(" 1.85.0\n", "1.85")).toBe(0)

	// a channel after the numbers is ignored, and a channel with no number has no order
	expect(compareRustVersions("1.85.0-beta.1", "1.85")).toBe(0)
	expect(compareRustVersions("1.84-x86_64-unknown-linux-gnu", "1.85")).toBe(-1)
	expect(compareRustVersions("stable", "1.85")).toBeUndefined()
	expect(compareRustVersions("1.85", "nightly-2026-05-01")).toBeUndefined()
	expect(compareRustVersions("", "1.85")).toBeUndefined()
	expect(compareRustVersions("1.85.0.1", "1.85")).toBeUndefined()
})

test("a crate version satisfies a Cargo requirement as Cargo reads it", () => {
	// a requirement with no operator is a caret requirement, which a later minor satisfies and the next major does not
	expect(satisfiesCargoRequirement("1.4.0", "1.2.3")).toBe(true)
	expect(satisfiesCargoRequirement("1.2.2", "1.2.3")).toBe(false)
	expect(satisfiesCargoRequirement("2.0.0", "1.2")).toBe(false)
	expect(satisfiesCargoRequirement("0.7.5", "0.7")).toBe(true)
	expect(satisfiesCargoRequirement("0.8.5", "0.7")).toBe(false)
	expect(satisfiesCargoRequirement("0.0.4", "0.0.3")).toBe(false)

	// an operator is kept, a comma joins two comparators and a star is a wildcard
	expect(satisfiesCargoRequirement("1.2.3", "=1.2.3")).toBe(true)
	expect(satisfiesCargoRequirement("1.2.4", "=1.2.3")).toBe(false)
	expect(satisfiesCargoRequirement("1.4.9", ">=1.2, <1.5")).toBe(true)
	expect(satisfiesCargoRequirement("1.5.0", ">=1.2, <1.5")).toBe(false)
	expect(satisfiesCargoRequirement("1.2.9", "~1.2")).toBe(true)
	expect(satisfiesCargoRequirement("1.3.0", "~1.2")).toBe(false)
	expect(satisfiesCargoRequirement("1.9.0", "1.*")).toBe(true)
	expect(satisfiesCargoRequirement("3.1.4", "*")).toBe(true)

	// a wildcard holds the numbers before it, so Cargo implies no caret for that comparator
	expect(satisfiesCargoRequirement("1.2.9", "1.2.*")).toBe(true)
	expect(satisfiesCargoRequirement("1.9.0", "1.2.*")).toBe(false)
	expect(satisfiesCargoRequirement("1.9.0", "^1.2.*")).toBe(true)

	// an empty comparator and a text that is no requirement satisfy nothing
	expect(satisfiesCargoRequirement("1.2.3", "")).toBe(false)
	expect(satisfiesCargoRequirement("1.2.3", ">=1.2,")).toBe(false)
	expect(satisfiesCargoRequirement("1.2.3", "latest")).toBe(false)

	// a build part of the lock version or the requirement is not compared, with or without a hyphen in it
	expect(satisfiesCargoRequirement("0.4.72+curl-8.6.0", "0.4")).toBe(true)
	expect(satisfiesCargoRequirement("0.4.72+curl-8.6.0", "=0.4.72")).toBe(true)
	expect(satisfiesCargoRequirement("0.4.72+curl-8.6.0", "0.5")).toBe(false)
	expect(satisfiesCargoRequirement("300.2.3+3.2.1", "300.2")).toBe(true)
	expect(satisfiesCargoRequirement("0.4.72+curl-8.6.0", "=0.4.72+curl-8.6.0")).toBe(true)
	expect(satisfiesCargoRequirement("0.4.73+curl-8.7.1", "=0.4.72+curl-8.6.0")).toBe(false)
})

test("a later crate release is breaking if it changes the first number that is not zero", () => {
	// a 1.x crate breaks at the next major, a 0.x crate at the next minor and a 0.0.x crate at each release
	expect(isBreakingCrateRelease("1.2.3", "1.3.0")).toBe(false)
	expect(isBreakingCrateRelease("1.2.3", "2.0.0")).toBe(true)
	expect(isBreakingCrateRelease("0.7.5", "0.7.9")).toBe(false)
	expect(isBreakingCrateRelease("0.7.5", "0.8.1")).toBe(true)
	expect(isBreakingCrateRelease("0.0.3", "0.0.4")).toBe(true)

	// an installed version with a build part is compared by its numbers
	expect(isBreakingCrateRelease("0.4.72+curl-8.6.0", "0.4.73")).toBe(false)
	expect(isBreakingCrateRelease("0.4.72+curl-8.6.0", "0.5.0")).toBe(true)
})
