// the tests of NuGet's version order and of the versions that a range allows
import { describe, expect, test } from "bun:test"
import {
	compareNugetVersions,
	isNugetVersion,
	isSameNugetRange,
	isStableNugetVersion,
	toLowestNugetVersion,
	toNormalizedNugetVersion,
} from "./nugetVersions"

describe("the order of NuGet versions", () => {
	test("orders versions from the earliest to the latest", () => {
		// each version comes before the next one
		const orderedVersions = [
			"0.9",
			"1.0.0-1",
			"1.0.0-2",
			"1.0.0-10",
			"1.0.0-ALPHA",
			"1.0.0-alpha.1",
			"1.0.0-beta",
			"1.0.0-rc.2",
			"1.0.0-rc.11",
			"1.0",
			"1.0.0.1",
			"1.0.1",
			"1.2.10",
			"1.10.0",
			"4.1.29.0",
			"2023.1.0",
		]
		const shuffledVersions = orderedVersions.toSorted(
			(firstVersion, secondVersion) => firstVersion.length - secondVersion.length,
		)
		expect(shuffledVersions.toSorted(compareNugetVersions)).toEqual(orderedVersions)
	})

	test("reads equal versions in each way of writing them", () => {
		const equalVersions = [
			["1.0", "1.0.0.0"],
			["1.2.3", "1.2.3+build.5"],
			["1.0.0-RC1", "1.0.0-rc1"],
			["01.2.3", "1.2.3"],
		] as const
		for (const [firstVersion, secondVersion] of equalVersions) {
			expect(compareNugetVersions(firstVersion, secondVersion)).toBe(0)
		}
	})

	test("gives equal versions the one form that nuget.org uses in an address", () => {
		const normalizedVersions = {
			"1.0": "1.0.0",
			"01.2.3": "1.2.3",
			"1.2.3.0": "1.2.3",
			"4.1.29.1": "4.1.29.1",
			"1.0.0-RC.1+build.5": "1.0.0-rc.1",
			"1.0.0--rc1": "1.0.0--rc1",
		}
		for (const [writtenVersion, normalizedVersion] of Object.entries(normalizedVersions)) {
			expect(toNormalizedNugetVersion(writtenVersion)).toBe(normalizedVersion)
		}
	})

	test("tells a release from a prerelease and from a range", () => {
		for (const releaseVersion of ["1.2.3", "4.1.29.0", "13.0", "1.0.0+sha.5114f85"]) {
			expect(isStableNugetVersion(releaseVersion)).toBe(true)
		}
		for (const otherVersion of ["1.0.0-rc1", "1.0.0--rc1", "[1.2.3]", "1.*", "", "latest"]) {
			expect(isStableNugetVersion(otherVersion)).toBe(false)
		}

		// tell one version from any other text
		expect(["1.0.0--rc1", "[1.2.3]", "1.*", "1.2.3.4.5"].map(isNugetVersion)).toEqual([true, false, false, false])
	})
})

describe("the ranges of NuGet versions", () => {
	test.each([
		["1.2.3", "1.2.3"],
		["[1.2.3]", "1.2.3"],
		["[ 1.2 , 2.0 )", "1.2"],
		["[1.2,)", "1.2"],
		["[1.0.0-rc1, 2.0]", "1.0.0-rc1"],
	])("installs the lowest version of %s", (rangeText, installedVersion) => {
		expect(toLowestNugetVersion(rangeText)).toBe(installedVersion)
	})

	test.each([
		// a version that can move
		"1.2.*",
		"*",
		"1.2.3-*",
		"[1.2.*, 2.0)",
		// a range that starts at no version
		"(1.2, 2.0)",
		"(,2.0]",
		"(,)",
		// a text that is no range
		"",
		"latest",
		"$(SerilogVersion)",
		"[1.2.3",
		"1.2.3]",
		"[1.2, 2.0, 3.0]",
	])("installs no known version of %p", (rangeText) => {
		expect(toLowestNugetVersion(rangeText)).toBeUndefined()
	})

	test("compares two ranges by the versions that they allow", () => {
		const sameRanges = [
			["1.2", "[1.2.0, )"],
			["[1.2.3]", "[1.2.3, 1.2.3]"],
			["10.0.*", "[10.0.*, )"],
			["[2.1.0,3.0.0)", "[2.1, 3.0)"],
			["1.0.0-RC1", "[1.0.0-rc1, )"],
		] as const
		for (const [firstRange, secondRange] of sameRanges) {
			expect(isSameNugetRange(firstRange, secondRange)).toBe(true)
		}

		// another version, another end and a text that is no range differ
		const otherRanges = [
			["1.2", "[1.3.0, )"],
			["[1.2.3]", "[1.2.3, )"],
			["10.0.*", "[10.1.*, )"],
			["[2.1.0,3.0.0)", "[2.1.0,3.0.0]"],
			["", ""],
		] as const
		for (const [firstRange, secondRange] of otherRanges) {
			expect(isSameNugetRange(firstRange, secondRange)).toBe(false)
		}
	})
})
