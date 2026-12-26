// find what rules a gem's release out of a project: the lines of the project and the other gems of its lock
import type { GemfileLock, NeededGem } from "./gemfileLock"
import { canGemRequirementsMeet, satisfiesGemRequirements, toExactGemVersion } from "./rubyGemVersions"
import { type GemDeclaration, type RubyProjectGroup, toGemspecName } from "./rubyProjects"
import { spendSteps, type WorkBudget } from "./workBudget"

/** The release that a gem moves to, with the gems that the release needs. */
export type GemUpgrade = { gemName: string; releaseVersion: string; neededGems: NeededGem[] }

/** A gem of the lock with the versions of another gem that it allows. None of them fits the release. */
export type BlockingGem = { blockingGemName: string; neededGemName: string; blockingRequirement: string }

/** A gem that the release needs, with the lines of the project that allow no fitting version of it. */
export type BlockedGem = NeededGem & { blockingDeclarations: GemDeclaration[] }

// how many requirements of a lock are compared with releases, which takes half a second at most. a release of a gem that
// 300 others need compares about 500
const MAX_COMPARED_REQUIREMENTS = 200_000

type GemNeed = NeededGem & { needingGemName: string }

// what each gem of a lock is needed by, and how many comparisons are left. every change of a project reads the same lock
type LockNeeds = { needsByGem: Map<string, GemNeed[]>; comparisonBudget: WorkBudget }
const needsByLock = new WeakMap<GemfileLock, LockNeeds>()

/**
 * Lists the lines that declare a gem in every project of a lock.
 */
export function listGemDeclarations({ rubyProjects }: RubyProjectGroup, gemName: string): GemDeclaration[] {
	return rubyProjects.flatMap(({ declarationsByGem }) => declarationsByGem.get(gemName) ?? [])
}

/**
 * Lists the gems that a release needs at a version that the project's own lines rule out.
 */
export function listBlockedGems(projectGroup: RubyProjectGroup, gemUpgrade: GemUpgrade): BlockedGem[] {
	return listMovedGems(projectGroup, gemUpgrade)
		.map((neededGem) => ({
			...neededGem,
			blockingDeclarations: listGemDeclarations(projectGroup, neededGem.gemName).filter(
				({ versionRequirements }) =>
					!canGemRequirementsMeet([...versionRequirements, ...neededGem.versionRequirements]),
			),
		}))
		.filter(({ blockingDeclarations }) => blockingDeclarations.length > 0)
}

/**
 * Lists the gems of the lock that rule out the release or a version of another gem that the release needs. Stops at the
 * limit of comparisons for one lock.
 */
export function listBlockingGems(projectGroup: RubyProjectGroup, gemUpgrade: GemUpgrade): BlockingGem[] {
	const { gemfileLock, rubyProjects } = projectGroup
	if (!gemfileLock) {
		return []
	}

	// leave out the projects' own gemspecs, which the lock repeats. the functions above list their lines. leave out each
	// part of the release too, such as actionpack for rails, because a part moves with the release
	const projectGemNames = rubyProjects.flatMap(({ gemspecManifests }) => gemspecManifests.map(toGemspecName))
	const partGemNames = gemUpgrade.neededGems
		.filter(({ versionRequirements }) => toExactGemVersion(versionRequirements))
		.map(({ gemName }) => gemName)
	const skippedGemNames = new Set([gemUpgrade.gemName, ...projectGemNames, ...partGemNames])

	// compare each need of the other gems with the release and with what the release needs
	const { needsByGem, comparisonBudget } = readLockNeeds(gemfileLock)
	const releaseNeed = { gemName: gemUpgrade.gemName, versionRequirements: [gemUpgrade.releaseVersion] }
	return [releaseNeed, ...listMovedGems(projectGroup, gemUpgrade)].flatMap((movedGem) =>
		(needsByGem.get(movedGem.gemName) ?? [])
			.filter(({ needingGemName }) => !skippedGemNames.has(needingGemName))
			.filter(({ versionRequirements }) => spendSteps(comparisonBudget, versionRequirements.length))
			.flatMap(({ needingGemName, versionRequirements }) => {
				const blockingRequirements = versionRequirements.filter(
					(versionRequirement) => !canGemRequirementsMeet([versionRequirement, ...movedGem.versionRequirements]),
				)
				const blockingRequirement = blockingRequirements.join(", ")
				return blockingRequirement
					? { blockingGemName: needingGemName, neededGemName: movedGem.gemName, blockingRequirement }
					: []
			}),
	)
}

// list the gems that the release needs at another version than the lock has
function listMovedGems({ gemfileLock }: RubyProjectGroup, { neededGems }: GemUpgrade): NeededGem[] {
	return neededGems.filter(({ gemName, versionRequirements }) => {
		const lockedVersion = gemfileLock?.gemsByName.get(gemName)?.gemVersion
		return !!lockedVersion && satisfiesGemRequirements(lockedVersion, versionRequirements) === false
	})
}

function readLockNeeds(gemfileLock: GemfileLock): LockNeeds {
	return needsByLock.getOrInsertComputed(gemfileLock, () => {
		const gemNeeds = [...gemfileLock.gemsByName].flatMap(([needingGemName, { neededGems }]) =>
			neededGems.map((neededGem) => ({ ...neededGem, needingGemName })),
		)
		return {
			needsByGem: Map.groupBy(gemNeeds, (gemNeed) => gemNeed.gemName),
			comparisonBudget: { remainingSteps: MAX_COMPARED_REQUIREMENTS },
		}
	})
}
