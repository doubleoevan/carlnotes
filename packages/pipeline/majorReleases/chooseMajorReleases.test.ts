import { expect, test } from "bun:test"
import { type SkillRegistry, skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import {
	chooseMajorReleases,
	type PlacedMajorRelease,
	type ReleaseFamily,
	toRelevanceScore,
} from "./chooseMajorReleases"

// PyPI and npm have the same size. crates.io has a quarter of their repositories, and RubyGems a sixteenth
const REGISTRY_SIZES: Record<SkillRegistry, number> = {
	npm: 160_000,
	pypi: 160_000,
	cargo: 40_000,
	go: 40_000,
	maven: 40_000,
	nuget: 40_000,
	composer: 20_000,
	swift: 10_000,
	rubygems: 10_000,
}

function toPlacedMajorRelease(
	packageKey: string,
	majorReleaseFields: Partial<PlacedMajorRelease> = {},
): PlacedMajorRelease {
	return {
		packageKey,
		packageName: skillPackageFromKey(packageKey).name,
		packageVersion: "2.0.0",
		publishedAt: new Date("2026-06-01T12:00:00Z"),
		yearlyMajorVersionCount: 1,
		repositoryUrl: `https://github.com/acme/${packageKey.replace(/\W+/g, "-")}`,
		registryPlace: 1,
		...majorReleaseFields,
	}
}

function chooseReleaseFamilies(
	majorReleases: PlacedMajorRelease[],
	options: Partial<Parameters<typeof chooseMajorReleases>[0]> = {},
): ReleaseFamily[] {
	return chooseMajorReleases({
		majorReleases,
		registrySizes: REGISTRY_SIZES,
		releasedAfter: new Date("2025-12-31T00:00:00Z"),
		hasSkill: () => false,
		listedPackages: [],
		exemptPackages: [],
		...options,
	})
}

function toPackageKeys(releaseFamilies: ReleaseFamily[]): string[] {
	return releaseFamilies.map(({ majorRelease }) => majorRelease.packageKey)
}

test("a tool and its helper share one place, which has the tool's name", () => {
	const repositoryUrl = "https://github.com/eslint/eslint"
	const eslintRelease = toPlacedMajorRelease("eslint", { packageVersion: "10.0.0", repositoryUrl, registryPlace: 2 })

	// the helper came some minutes later, with a fix of its own
	const eslintHelperRelease = toPlacedMajorRelease("@eslint/js", {
		packageVersion: "10.0.1",
		publishedAt: new Date("2026-06-01T12:04:00Z"),
		repositoryUrl: "https://github.com/ESLint/eslint",
		registryPlace: 9,
	})
	const releaseFamilies = chooseReleaseFamilies([eslintHelperRelease, eslintRelease])
	expect(releaseFamilies).toHaveLength(1)
	expect(releaseFamilies[0]).toMatchObject({
		majorRelease: eslintRelease,
		otherMajorReleases: [eslintHelperRelease],
		hasPackageWithSkill: false,
	})
})

test("packages of two registries, of two major versions or of two days are two releases", () => {
	const repositoryUrl = "https://github.com/temporalio/sdk"
	const pythonRelease = toPlacedMajorRelease("pypi:temporalio", { repositoryUrl })
	const separateMajorReleases = [
		toPlacedMajorRelease("go:go.temporal.io/sdk", { repositoryUrl }),
		toPlacedMajorRelease("pypi:temporal-tools", { repositoryUrl, packageVersion: "3.0.0" }),
		toPlacedMajorRelease("pypi:temporal-late", { repositoryUrl, publishedAt: new Date("2026-06-02T12:01:00Z") }),
		// two packages whose registries name no repository
		toPlacedMajorRelease("pypi:kettle", { repositoryUrl: undefined }),
		toPlacedMajorRelease("pypi:teapot", { repositoryUrl: undefined }),
	]
	expect(chooseReleaseFamilies([pythonRelease, ...separateMajorReleases])).toHaveLength(6)
	expect(
		chooseReleaseFamilies([pythonRelease, toPlacedMajorRelease("pypi:temporal-helper", { repositoryUrl })]),
	).toHaveLength(1)
})

test("two major versions of a Go module in the counts lead to one release", () => {
	const goReleaseFields = { packageVersion: "v9.0.0", repositoryUrl: undefined }
	const releaseFamilies = chooseReleaseFamilies([
		toPlacedMajorRelease("go:example.com/kettle/v9", { ...goReleaseFields, registryPlace: 12 }),
		toPlacedMajorRelease("go:example.com/kettle/v9", { ...goReleaseFields, registryPlace: 3 }),
	])
	expect(releaseFamilies.map(({ majorRelease }) => majorRelease.registryPlace)).toEqual([3])
})

test("a package with a Skill takes no place, and its helpers stay as part of the Skill", () => {
	const repositoryUrl = "https://github.com/acme/kettle"
	const kettleRelease = toPlacedMajorRelease("kettle", { repositoryUrl, registryPlace: 1 })
	const helperRelease = toPlacedMajorRelease("kettle-lid", { repositoryUrl, registryPlace: 5 })
	const hasSkill = (packageKey: string): boolean => packageKey === "kettle"
	expect(chooseReleaseFamilies([kettleRelease], { hasSkill })).toEqual([])
	expect(chooseReleaseFamilies([kettleRelease, helperRelease], { hasSkill })).toMatchObject([
		{ majorRelease: helperRelease, otherMajorReleases: [], hasPackageWithSkill: true },
	])

	// the package of another registry has the same name and another key
	expect(
		toPackageKeys(chooseReleaseFamilies([toPlacedMajorRelease("pypi:kettle"), kettleRelease], { hasSkill })),
	).toEqual(["pypi:kettle"])
})

test("a package that was turned down returns with its next major version", () => {
	const repositoryUrl = "https://github.com/acme/kettle"
	const kettleRelease = toPlacedMajorRelease("go:example.com/kettle/v2", { packageVersion: "v2.1.0", repositoryUrl })
	const helperRelease = toPlacedMajorRelease("go:example.com/lid/v2", {
		packageVersion: "v2.0.0",
		repositoryUrl,
		registryPlace: 4,
	})
	const exemptPackages = [{ packageKey: "go:example.com/kettle/v2", packageVersion: "v2.0.0" }]
	expect(chooseReleaseFamilies([kettleRelease, helperRelease], { exemptPackages })).toEqual([])

	// each major version of a Go module has a path of its own
	const nextKettleRelease = toPlacedMajorRelease("go:example.com/kettle/v3", {
		packageVersion: "v3.0.0",
		repositoryUrl,
	})
	expect(chooseReleaseFamilies([nextKettleRelease], { exemptPackages })).toHaveLength(1)

	// below 1.0 the second number is the major version
	const turnedDownPackages = [{ packageKey: "lid", packageVersion: "0.28.0" }]
	expect(
		chooseReleaseFamilies([toPlacedMajorRelease("lid", { packageVersion: "0.28.1" })], {
			exemptPackages: turnedDownPackages,
		}),
	).toEqual([])
	expect(
		chooseReleaseFamilies([toPlacedMajorRelease("lid", { packageVersion: "0.29.0" })], {
			exemptPackages: turnedDownPackages,
		}),
	).toHaveLength(1)
})

test("a release from before the window takes no place", () => {
	const earlierMajorRelease = toPlacedMajorRelease("kettle", { publishedAt: new Date("2025-08-01T00:00:00Z") })
	expect(chooseReleaseFamilies([earlierMajorRelease])).toEqual([])
	expect(
		chooseReleaseFamilies([earlierMajorRelease], { releasedAfter: new Date("2024-12-31T00:00:00Z") }),
	).toHaveLength(1)
})

test("a year of age weighs as much as a place that is four times worse", () => {
	const olderFirstPlaceRelease = toPlacedMajorRelease("older", {
		publishedAt: new Date("2025-12-31T12:00:00Z"),
		registryPlace: 1,
	})
	const newerFourthPlaceRelease = toPlacedMajorRelease("newer", {
		publishedAt: new Date("2026-12-31T12:00:00Z"),
		registryPlace: 4,
	})
	const [firstFamily, secondFamily] = chooseReleaseFamilies([olderFirstPlaceRelease, newerFourthPlaceRelease])
	expect(Math.abs((firstFamily?.rankingPoints ?? 0) - (secondFamily?.rankingPoints ?? 1))).toBeLessThan(0.002)
	expect(
		toPackageKeys(chooseReleaseFamilies([olderFirstPlaceRelease, { ...newerFourthPlaceRelease, registryPlace: 3 }])),
	).toEqual(["newer", "older"])
	expect(
		toPackageKeys(chooseReleaseFamilies([olderFirstPlaceRelease, { ...newerFourthPlaceRelease, registryPlace: 5 }])),
	).toEqual(["older", "newer"])
})

test("a place in a small registry counts like a worse place in a large one", () => {
	// RubyGems has a sixteenth of npm's repositories
	const thirdPlaceGemRelease = toPlacedMajorRelease("rubygems:rake", { registryPlace: 3 })
	const [gemFamily, npmFamily] = [thirdPlaceGemRelease, toPlacedMajorRelease("kettle", { registryPlace: 48 })].flatMap(
		(majorRelease) => chooseReleaseFamilies([majorRelease]),
	)
	expect(gemFamily?.rankingPoints).toBeCloseTo(npmFamily?.rankingPoints ?? 0, 10)

	// at the same place the package of the larger registry comes first
	expect(
		toPackageKeys(chooseReleaseFamilies([thirdPlaceGemRelease, toPlacedMajorRelease("kettle", { registryPlace: 3 })])),
	).toEqual(["kettle", "rubygems:rake"])
})

test("every further four packages of a registry rank as if they were a year older", () => {
	const npmReleases = Array.from({ length: 9 }, (_, i) => toPlacedMajorRelease(`kettle-${i + 1}`))
	const rankingPoints = chooseReleaseFamilies(npmReleases).map((releaseFamily) => releaseFamily.rankingPoints)
	const [firstRankingPoints = 0] = rankingPoints
	expect(rankingPoints.map((familyPoints) => Math.round(firstRankingPoints - familyPoints))).toEqual([
		0, 0, 0, 0, 1, 1, 1, 1, 2,
	])

	// a crate ranks before the fifth package of npm, although its place counts like place 4 of npm
	const crateRelease = toPlacedMajorRelease("cargo:serde", { publishedAt: new Date("2026-07-01T00:00:00Z") })
	expect(toPackageKeys(chooseReleaseFamilies([...npmReleases, crateRelease])).indexOf("cargo:serde")).toBe(4)
})

test("a package with frequent major versions ranks below an equal one", () => {
	const steadyRelease = toPlacedMajorRelease("steady", { yearlyMajorVersionCount: 1 })
	const twiceYearlyRelease = toPlacedMajorRelease("twice", { yearlyMajorVersionCount: 2 })
	const frequentRelease = toPlacedMajorRelease("frequent", {
		yearlyMajorVersionCount: 6,
		publishedAt: new Date("2026-12-01T00:00:00Z"),
	})
	expect(toPackageKeys(chooseReleaseFamilies([frequentRelease, steadyRelease, twiceYearlyRelease]))).toEqual([
		"steady",
		"twice",
		"frequent",
	])
})

test("a package on the list keeps its lead over a package that is a little better", () => {
	const listedRelease = toPlacedMajorRelease("listed", { publishedAt: new Date("2026-06-01T00:00:00Z") })
	const threeWeeksNewerRelease = toPlacedMajorRelease("newer", { publishedAt: new Date("2026-06-22T00:00:00Z") })
	const listedPackages = [{ packageKey: "listed", packageVersion: "1.0.0" }]
	expect(toPackageKeys(chooseReleaseFamilies([listedRelease, threeWeeksNewerRelease]))).toEqual(["newer", "listed"])
	expect(toPackageKeys(chooseReleaseFamilies([listedRelease, threeWeeksNewerRelease], { listedPackages }))).toEqual([
		"listed",
		"newer",
	])

	// seven weeks are more than the lead
	const sevenWeeksNewerRelease = toPlacedMajorRelease("newer", { publishedAt: new Date("2026-07-20T00:00:00Z") })
	expect(toPackageKeys(chooseReleaseFamilies([listedRelease, sevenWeeksNewerRelease], { listedPackages }))).toEqual([
		"newer",
		"listed",
	])
})

test("the relevance score follows the points and never falls below the limit of Topic Memories", () => {
	expect(toRelevanceScore(6.47)).toBeCloseTo(0.7147, 6)
	expect(toRelevanceScore(-20)).toBe(0.6)
})
