// find the declared gem that a used gem comes from. Ruby code uses the gems that a declared one brings in too: a Gemfile
// with rails names neither activerecord nor rack
import { appendItems } from "./appendItems"
import { type BroughtInGem, isShippedGem, listBroughtInGems } from "./gemDependencies"
import type { GemfileLock } from "./gemfileLock"

type GemOriginOptions = {
	declaredGemNames: ReadonlySet<string>
	// the lock that installs the gems, or undefined if no lock could be read
	gemfileLock: GemfileLock | undefined
}

/**
 * Lists the declared gems that a use can come from. More than one leaves the use open.
 */
export type GemOriginFinder = (usedGemNames: string[]) => string[]

// the gem that brings in nearly every gem that a Rails app uses with no line of its own
const RAILS_GEM = "rails"

// two declared gems that bring in the same gem already leave its uses open
const MAX_PARENT_GEMS = 2

/**
 * Creates the lookup of the declared gems behind the gems that a project's code uses.
 */
export function createGemOriginFinder({ declaredGemNames, gemfileLock }: GemOriginOptions): GemOriginFinder {
	const listNeededGems = (gemName: string): BroughtInGem[] =>
		gemfileLock ? listLockedGems(gemfileLock, gemName) : listBroughtInGems(gemName)
	const listExactVersionGems = (gemName: string): BroughtInGem[] =>
		listNeededGems(gemName).filter(({ isExactVersion }) => isExactVersion)

	// find who brings each gem in, first only by the requirements of one exact version
	const parentNameLookups = [listExactVersionGems, listNeededGems].map((listGems) =>
		findParentGems(declaredGemNames, listGems),
	)
	const railsGemNames = declaredGemNames.has(RAILS_GEM) ? [RAILS_GEM] : []
	const railsNamesByGem = findParentGems(railsGemNames, listNeededGems)

	// take the only declared gem that brings a gem in, or else Rails
	const findParentGem = (usedGemName: string): string[] => {
		const possibleParentNames = parentNameLookups.map((parentNamesByGem) => parentNamesByGem.get(usedGemName) ?? [])
		return possibleParentNames.find(({ length }) => length === 1) ?? railsNamesByGem.get(usedGemName) ?? []
	}

	// look among the declared gems first
	return (usedGemNames) => {
		const declaredOwners = usedGemNames.filter((usedGemName) => declaredGemNames.has(usedGemName))
		if (declaredOwners.length) {
			return declaredOwners
		}

		// a gem that Ruby ships needs no declared gem
		const addedGemNames = usedGemNames.filter((usedGemName) => !isShippedGem(usedGemName))
		return [...new Set(addedGemNames.flatMap(findParentGem))]
	}
}

function listLockedGems({ gemsByName }: GemfileLock, gemName: string): BroughtInGem[] {
	const neededGems = gemsByName.get(gemName)?.neededGems ?? []
	return neededGems.map(({ gemName: neededGemName, versionRequirements }) => ({
		gemName: neededGemName,
		isExactVersion: versionRequirements.some((versionRequirement) => versionRequirement.startsWith("= ")),
	}))
}

// list the first declared gems that bring each gem in, at any depth. each gem is followed once for each of its parents,
// so the work grows with the length of the lock alone
function findParentGems(
	declaredGemNames: Iterable<string>,
	listNeededGems: (gemName: string) => BroughtInGem[],
): Map<string, string[]> {
	const parentNamesByGem = new Map<string, string[]>()
	for (const declaredGemName of declaredGemNames) {
		// the list grows while the loop reads it
		const reachedGems = listNeededGems(declaredGemName)
		for (const { gemName: reachedGemName } of reachedGems) {
			// follow a gem again only for a parent that is new to it
			const parentNames = parentNamesByGem.getOrInsertComputed(reachedGemName, () => [])
			const isNewParent = parentNames.length < MAX_PARENT_GEMS && !parentNames.includes(declaredGemName)
			if (isNewParent) {
				parentNames.push(declaredGemName)
				appendItems(reachedGems, listNeededGems(reachedGemName))
			}
		}
	}

	return parentNamesByGem
}
