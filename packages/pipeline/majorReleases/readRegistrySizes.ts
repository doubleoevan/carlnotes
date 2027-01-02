// read how many active public repositories the languages of each registry have
import { type SkillRegistry, skillRegistryIds } from "@carlnotes/contracts/packageSkills"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { z } from "zod"
import { queryGitHub } from "./githubGraphql"
import { REGISTRY_MANIFESTS } from "./registryManifests"

// a repository with fewer stars or without a change in a year says little about the packages that developers use
const MIN_STAR_COUNT = 10
const ACTIVE_REPOSITORY_DAYS = 365

/**
 * Returns how many active public repositories the languages of each registry have. Throws an error if GitHub doesn't
 * return the number of every registry.
 */
export async function readRegistrySizes(now: Date, signal?: AbortSignal): Promise<Record<SkillRegistry, number>> {
	const activeSinceDay = toUtcDay(new Date(now.getTime() - ACTIVE_REPOSITORY_DAYS * DAY_MS))
	const searchFields = skillRegistryIds.map((packageRegistry) => {
		const registryLanguages = Object.keys(REGISTRY_MANIFESTS[packageRegistry].repositoryCountByLanguage)
		const languageFilters = registryLanguages.map((registryLanguage) => `language:${registryLanguage}`).join(" ")
		const searchText = `${languageFilters} stars:>=${MIN_STAR_COUNT} pushed:>=${activeSinceDay}`
		return `${packageRegistry}: search(query: "${searchText}", type: REPOSITORY, first: 1) { repositoryCount }`
	})

	// one request has the numbers of all registries
	const registrySearches = await queryGitHub({
		query: `query { ${searchFields.join(" ")} }`,
		dataSchema: z.record(z.enum(skillRegistryIds), z.object({ repositoryCount: z.number().positive() })),
		signal,
	})
	return Object.fromEntries(
		skillRegistryIds.map((packageRegistry) => [packageRegistry, registrySearches[packageRegistry].repositoryCount]),
	) as Record<SkillRegistry, number>
}
