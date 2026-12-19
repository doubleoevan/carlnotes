import { describe, expect, test } from "bun:test"
import { compareGoVersions, isPseudoVersion, isStableVersion, toMajorVersion } from "./packageVersions"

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
