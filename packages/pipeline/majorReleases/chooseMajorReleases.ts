// choose the major releases that can take a place on the list, in the order of the list
import { isSamePackage, type SkillRegistry, skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import { DAY_MS } from "@carlnotes/contracts/time"
import { toGitHubRepositoryLabel } from "../inspections/githubRepositoryUrl"
import { MEMORY_SCORE_THRESHOLD } from "../review/scorePolicy"
import type { PackageUse } from "./countPackageUses"
import { type MajorRelease, toMajorVersionPart, YEAR_MS } from "./findMajorRelease"

// a release that is a year newer has one point more
const POINTS_START_MS = Date.UTC(2020, 0, 1)

// a package with more major versions a year loses points
const FREE_YEARLY_MAJOR_VERSION_COUNT = 2
// every further four packages of a registry rank as if they were a year older, so no registry fills the list
const PACKAGES_PER_LOST_POINT = 4
// about five weeks of age, so a small change of the counts doesn't swap two Findings every week
const LISTED_PACKAGE_POINTS = 0.1

// the score of a release without points
const START_RELEVANCE_SCORE = 0.65

/** A major release with its package's place among the packages of its registry. */
export type PlacedMajorRelease = MajorRelease & Pick<PackageUse, "registryPlace">

/** The package and the version that a Finding stores. */
export type FindingPackage = { packageKey: string; packageVersion: string }

/** The packages that one repository released together. They share one Finding. */
export type ReleaseFamily = {
	// the most used package without a Skill. the Finding has its name
	majorRelease: PlacedMajorRelease
	// the other packages that have no Skill
	otherMajorReleases: PlacedMajorRelease[]
	// whether another package of the family has a Skill
	hasPackageWithSkill: boolean
	rankingPoints: number
}

type ChooseMajorReleasesOptions = {
	majorReleases: PlacedMajorRelease[]
	// how many active public repositories the languages of each registry have
	registrySizes: Record<SkillRegistry, number>
	releasedAfter: Date
	hasSkill: (packageKey: string) => boolean
	// the packages of the Findings that take a place
	listedPackages: FindingPackage[]
	// the packages of the Findings that a person rated, bookmarked or commented on
	exemptPackages: FindingPackage[]
}

/**
 * Returns the families that can take a place, in the order of the list. New releases and most used packages come first.
 * The notes of the makers are not read yet, so a family can still drop out.
 */
export function chooseMajorReleases(options: ChooseMajorReleasesOptions): ReleaseFamily[] {
	const rankedReleaseFamilies = groupPackagesReleasedTogether(options.majorReleases)
		.map((releaseGroup) => toReleaseFamily(releaseGroup, options))
		.filter((releaseFamily) => releaseFamily !== null)
		.toSorted(compareFamiliesByPoints)

	// take one point from the fifth to the eighth package of a registry, two from the next four, and so on
	const betterPackageCountByRegistry = new Map<SkillRegistry, number>()
	return rankedReleaseFamilies
		.map((releaseFamily) => {
			// count the packages of the registry that rank higher
			const { registry: packageRegistry } = skillPackageFromKey(releaseFamily.majorRelease.packageKey)
			const betterPackageCount = betterPackageCountByRegistry.get(packageRegistry) ?? 0
			betterPackageCountByRegistry.set(packageRegistry, betterPackageCount + 1)
			return {
				...releaseFamily,
				rankingPoints: releaseFamily.rankingPoints - Math.floor(betterPackageCount / PACKAGES_PER_LOST_POINT),
			}
		})
		.toSorted(compareFamiliesByPoints)
}

/**
 * Returns the relevance score of a Finding for its points. A score never changes with time, so a Finding that is no
 * longer ranked keeps its order.
 */
export function toRelevanceScore(rankingPoints: number): number {
	return Math.max(MEMORY_SCORE_THRESHOLD, START_RELEVANCE_SCORE + rankingPoints / 100)
}

// put the packages together that one repository released within a day, in one registry and with the same major version
// the most used package comes first
function groupPackagesReleasedTogether(majorReleases: PlacedMajorRelease[]): PlacedMajorRelease[][] {
	const majorReleasesByGroupKey = Map.groupBy(majorReleases, ({ packageKey, packageVersion, repositoryUrl = "" }) => {
		const { registry: packageRegistry } = skillPackageFromKey(packageKey)
		return [
			packageRegistry,
			toGitHubRepositoryLabel(repositoryUrl) ?? packageKey,
			toMajorVersionPart(packageVersion),
		].join(" ")
	})
	return [...majorReleasesByGroupKey.values()].flatMap(groupPackagesReleasedWithinDay)
}

function groupPackagesReleasedWithinDay(majorReleases: PlacedMajorRelease[]): PlacedMajorRelease[][] {
	const releaseGroups: [PlacedMajorRelease, ...PlacedMajorRelease[]][] = []
	for (const majorRelease of majorReleases.toSorted(
		(firstMajorRelease, secondMajorRelease) => firstMajorRelease.registryPlace - secondMajorRelease.registryPlace,
	)) {
		// a package that follows more than a day later has a release of its own
		const publishedAtMs = majorRelease.publishedAt.getTime()
		const releaseGroup = releaseGroups.find(
			([mostUsedMajorRelease]) => Math.abs(mostUsedMajorRelease.publishedAt.getTime() - publishedAtMs) <= DAY_MS,
		)

		// the most used package starts a group
		if (releaseGroup) {
			releaseGroup.push(majorRelease)
		} else {
			releaseGroups.push([majorRelease])
		}
	}
	return releaseGroups
}

// return the family without the packages that have a Skill, or null if it can take no place
function toReleaseFamily(
	releaseGroup: PlacedMajorRelease[],
	{ registrySizes, releasedAfter, hasSkill, listedPackages, exemptPackages }: ChooseMajorReleasesOptions,
): ReleaseFamily | null {
	const [majorRelease, ...otherMajorReleases] = releaseGroup.filter(({ packageKey }) => !hasSkill(packageKey))
	if (!majorRelease || majorRelease.publishedAt < releasedAfter) {
		return null
	}

	// an exempt Finding takes no place, and its whole family takes none until the next major version
	// a thumbs-down turns the family down
	const hasExemptPackage = exemptPackages.some(
		(exemptPackage) =>
			hasReleaseOfPackage(releaseGroup, exemptPackage) &&
			toMajorVersionPart(exemptPackage.packageVersion) === toMajorVersionPart(majorRelease.packageVersion),
	)
	if (hasExemptPackage) {
		return null
	}

	// a package on the list has a small lead
	const hasListedPackage = listedPackages.some((listedPackage) => hasReleaseOfPackage(releaseGroup, listedPackage))
	return {
		majorRelease,
		otherMajorReleases,
		hasPackageWithSkill: 1 + otherMajorReleases.length < releaseGroup.length,
		rankingPoints: toReleasePoints(majorRelease, registrySizes) + (hasListedPackage ? LISTED_PACKAGE_POINTS : 0),
	}
}

function hasReleaseOfPackage(majorReleases: PlacedMajorRelease[], { packageKey }: FindingPackage): boolean {
	return majorReleases.some((majorRelease) => isSamePackage(majorRelease.packageKey, packageKey))
}

// a year of age weighs as much as a place that is four times worse
// place 3 of a registry with a tenth of the repositories counts like place 30 of the largest registry
function toReleasePoints(
	{ packageKey, registryPlace, publishedAt, yearlyMajorVersionCount }: PlacedMajorRelease,
	registrySizes: Record<SkillRegistry, number>,
): number {
	const { registry: packageRegistry } = skillPackageFromKey(packageKey)
	const comparablePlace = (registryPlace * Math.max(...Object.values(registrySizes))) / registrySizes[packageRegistry]

	// add a point for each year, and take points for a low place and for many major versions in a year
	const releaseDatePoints = (publishedAt.getTime() - POINTS_START_MS) / YEAR_MS
	return (
		releaseDatePoints -
		Math.log2(comparablePlace) / 2 -
		Math.log2(Math.max(1, yearlyMajorVersionCount / FREE_YEARLY_MAJOR_VERSION_COUNT))
	)
}

function compareFamiliesByPoints(firstReleaseFamily: ReleaseFamily, secondReleaseFamily: ReleaseFamily): number {
	return secondReleaseFamily.rankingPoints - firstReleaseFamily.rankingPoints
}
