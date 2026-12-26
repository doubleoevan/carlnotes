import { expect, test } from "bun:test"
import {
	canGemRequirementsMeet,
	compareGemVersions,
	isGemVersion,
	isStableGemVersion,
	satisfiesGemRequirements,
	toExactGemVersion,
	toLowestGemVersion,
	toSeriesRequirement,
} from "./rubyGemVersions"

// the expected order, prereleases and requirements are what Gem::Version and Gem::Requirement of RubyGems 4.0.23 return
test("orders versions as RubyGems does: a word comes before a number", () => {
	const orderedVersions = [
		"0.0.0.pre.aeac186",
		"0.9.0.rc.2",
		"0.9.0.rc.10",
		"0.9.0",
		"0.9.0.1",
		"1.0.a",
		"1.0.0.a.2",
		"1.0.0.beta1",
		"1.0.0.beta10",
		"1.0.0-rc1",
		"1.0.0.rc1",
		"1",
		"1.0.0.1",
		"1.9",
		"1.10",
		"5.0.0",
		"5.1.0.beta1",
		"20240101",
		"20240101123456789012",
		"20240101123456789013",
	]
	expect(orderedVersions.toReversed().sort(compareGemVersions)).toEqual(orderedVersions)
})

test.each([
	["1", "1.0.0.0"],
	["1.0.0.rc1", "1.0rc1"],
	["1.0.0.rc.1", "1.0.0.rc1"],
	["1.0.0.a", "1.a"],
	["1.0.0.a.0", "1.0.0.0.a"],
	["1.9", "1.09"],
	["0", "0.0"],
	["2024.01.01", "2024.1.1"],
	["1.0-rc1", "1.0.pre.rc1"],
	[" 1.0\n", "1.0"],
])("%s equals %s", (firstVersion, secondVersion) => {
	expect(compareGemVersions(firstVersion, secondVersion)).toBe(0)
	expect(compareGemVersions(secondVersion, firstVersion)).toBe(0)
})

test("a text that RubyGems refuses has no place among the versions", () => {
	const refusedTexts = [
		"",
		"1.",
		".1",
		"1..2",
		"a.1",
		"v1.0",
		"1_0",
		"1,0",
		"1.0+build",
		"1.0.rc 1",
		"1.0\n2.0",
		"1.0.é",
		"\uff11.0",
		"-1",
	]
	expect(refusedTexts.filter(isGemVersion)).toEqual([])
	expect(compareGemVersions("1.0", "main")).toBeNaN()
	expect(compareGemVersions("main", "1.0")).toBeNaN()
})

test("a version with a letter or a dash is no stable release", () => {
	const listedVersions = ["7.1.3", "0.8.pre", "3.0.1.beta7", "6.4.3.0", "27.10.0", "1.0-1", "1.a.2", "main"]
	expect(listedVersions.filter(isStableGemVersion)).toEqual(["7.1.3", "6.4.3.0", "27.10.0"])
})

test.each([
	// ~> holds the numbers before the last one
	{
		requirementText: "~> 1",
		allowedVersions: ["1", "1.0", "1.1"],
		refusedVersions: ["1.rc1", "1.0.pre", "2", "2.pre", "0"],
	},
	{
		requirementText: "~> 1.1",
		allowedVersions: ["1.1", "1.1.0", "1.2"],
		refusedVersions: ["1.1.rc1", "2", "2.pre", "1.0"],
	},
	{
		requirementText: "~> 2.0.0",
		allowedVersions: ["2.0.0.0", "2.0.1"],
		refusedVersions: ["2.0.0.rc1", "2.1", "2.1.pre", "3"],
	},
	{
		requirementText: "~> 3.17.0.2",
		allowedVersions: ["3.17.0.2.1", "3.17.0.3"],
		refusedVersions: ["3.17.1", "3.17.0.1"],
	},
	{
		requirementText: "~> 3.0.0.rc20",
		allowedVersions: ["3.0.0.rc20", "3.0.0", "3.0.5"],
		refusedVersions: ["3.0.0.rc19", "3.1"],
	},
	{
		requirementText: "~> 0.15.a",
		allowedVersions: ["0.15.a", "0.15.0", "0.16"],
		refusedVersions: ["0.14.9", "1.pre", "1"],
	},
	// each other operator reads the order alone, so < 3.0.0 allows 3.0.0.rc1
	{
		requirementText: "= 0.1.3",
		allowedVersions: ["0.1.3", "0.1.3.0"],
		refusedVersions: ["0.1.3.1", "0.1.3.rc1", "0.2"],
	},
	{ requirementText: "0.1.3", allowedVersions: ["0.1.3"], refusedVersions: ["0.1.4"] },
	{ requirementText: "!= 2.5", allowedVersions: ["2.5.1", "2.4"], refusedVersions: ["2.5", "2.5.0"] },
	{ requirementText: "> 12", allowedVersions: ["12.1", "13.pre"], refusedVersions: ["12.0", "12.rc1"] },
	{ requirementText: "< 3.0.0", allowedVersions: ["3.0.0.rc1", "0"], refusedVersions: ["3.0.0", "4"] },
	{
		requirementText: "<= 2.5, >= 1.5",
		allowedVersions: ["2.5.0", "2.5.rc1", "1.5"],
		refusedVersions: ["2.5.1", "1.5.rc1", "0"],
	},
	{
		requirementText: ">= 3.216.0, ~> 3",
		allowedVersions: ["3.216.0", "3.217.pre"],
		refusedVersions: ["3.216.0.rc1", "3.1", "4"],
	},
	{ requirementText: "< 6.0.a, >= 5.2", allowedVersions: ["5.2", "5.9"], refusedVersions: ["6.0.a", "6.0.rc1", "6"] },
	{ requirementText: ">=1.0", allowedVersions: ["1.0"], refusedVersions: ["0.9"] },
])(
	"$requirementText allows the versions that RubyGems allows",
	({ requirementText, allowedVersions, refusedVersions }) => {
		const versionRequirements = requirementText.split(",")
		const fitsRequirement = (gemVersion: string): boolean | undefined =>
			satisfiesGemRequirements(gemVersion, versionRequirements)
		expect(allowedVersions.map(fitsRequirement)).toEqual(allowedVersions.map(() => true))
		expect(refusedVersions.map(fitsRequirement)).toEqual(refusedVersions.map(() => false))
	},
)

test("a gem with no requirement allows every version", () => {
	expect(satisfiesGemRequirements("1.0.0.rc1", [])).toBe(true)
})

test("a requirement or a version that RubyGems refuses gives no result", () => {
	expect(satisfiesGemRequirements("1.0", ["^ 1.0"])).toBeUndefined()
	expect(satisfiesGemRequirements("1.0", [">= 1.0, < 2"])).toBeUndefined()
	expect(satisfiesGemRequirements("1.0", [">= 0.9", ""])).toBeUndefined()
	expect(satisfiesGemRequirements("main", [">= 1.0"])).toBeUndefined()
})

test("the exact and the lowest version of a gem's requirements", () => {
	// an exact requirement has the operator = or none
	expect(toExactGemVersion(["= 7.1.2"])).toBe("7.1.2")
	expect(toExactGemVersion(["7.1.2"])).toBe("7.1.2")
	expect(toExactGemVersion(["~> 7.1.2"])).toBeUndefined()

	// the highest lower bound is the lowest version
	expect(toLowestGemVersion([">= 3.1", "< 4"])).toBe("3.1")
	expect(toLowestGemVersion([">= 3.1", "~> 3.2.1"])).toBe("3.2.1")
	expect(toLowestGemVersion(["< 4"])).toBeUndefined()
})

test.each([
	["a version inside both", ["~> 2.2", ">= 2.2.4"], true],
	["versions right after the lower limit", ["> 1.0", "< 1.1"], true],
	["versions right after one that is ruled out", [">= 1.0", "!= 1.0", "< 1.1"], true],
	["no lower limit", ["< 2.0", "!= 1.0"], true],
	["a prerelease", [">= 8.0.0.rc1", "< 8.0.0"], true],
	["two series", ["~> 2.2", ">= 3.1.0"], false],
	["an exact version outside the other", ["2.2.10", "~> 3.1"], false],
	["the limit itself", ["> 1.0", "<= 1.0"], false],
	["a requirement that cannot be read", ["^ 1.0", ">= 3.0"], true],
])("requirements with %s, %j, can have a version: %s", (_requirementKind, versionRequirements, canMeet) => {
	expect(canGemRequirementsMeet(versionRequirements)).toBe(canMeet)
})

test("the requirement that Bundler recommends for a release", () => {
	expect(["8.0.3", "12", "0.4.2.1"].map(toSeriesRequirement)).toEqual(["~> 8.0", "~> 12.0", "~> 0.4"])
})

test("a version of any length takes little time", () => {
	const startedAtMs = performance.now()
	// a long run of spaces with no version after it
	expect(satisfiesGemRequirements("1.0", [`${" ".repeat(200_000)}x y`])).toBeUndefined()
	expect(satisfiesGemRequirements("1.0", [`>=${" ".repeat(200_000)}x y`])).toBeUndefined()

	// each part repeats a sign that a version can have
	for (const repeatedPart of ["0.", "a.0", "1", "-", ".0a"]) {
		const hostileVersion = `1${repeatedPart.repeat(200_000)}`
		expect(isGemVersion(hostileVersion)).toBe(false)
		expect(satisfiesGemRequirements("1.0", [`>= ${hostileVersion}`])).toBeUndefined()
	}
	expect(performance.now() - startedAtMs).toBeLessThan(500)
})
