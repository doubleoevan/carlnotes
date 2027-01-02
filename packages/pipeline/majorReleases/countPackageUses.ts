// count how many of the most starred public repositories name each package of a registry in their own manifest
import {
	type PackageSkill,
	packageSkill,
	type SkillRegistry,
	skillPackageKey,
	withoutGoMajorVersion,
} from "@carlnotes/contracts/packageSkills"
import { z } from "zod"
import { swiftModules } from "../inspections/swiftCalls"
import { queryGitHub } from "./githubGraphql"
import { REGISTRY_MANIFESTS } from "./registryManifests"

/** How many repositories one query reads. */
export const REPOSITORIES_PER_PAGE = 50

// the share of the requested repositories that GitHub has to return. a shorter list would take uses from every package
const MIN_RETURNED_REPOSITORY_SHARE = 0.9

// a longer manifest is not read. the longest manifest of 6,700 repositories has 399,621 characters
const MAX_MANIFEST_CHARACTERS = 500_000

// Google publishes these groups on its own Maven repository. Maven Central has no package of these groups, or only old
// versions
const GOOGLE_MAVEN_GROUP_PREFIXES = ["androidx.", "com.android.", "com.google.android."]

/** A package that repositories name, with its place among the packages of its registry. */
export type PackageUse = {
	packageKey: string
	// the name as most repositories write it
	packageName: string
	repositoryCount: number
	// packages that the same number of repositories name share a place
	registryPlace: number
}

// a repository of the search, with each of its manifests in a field named after the manifest's position
type RepositoryManifests = Record<string, unknown>

const repositorySearchResponse = z.object({
	search: z.object({
		pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
		nodes: z.array(z.record(z.string(), z.unknown()).nullable()),
	}),
})
const manifestFile = z.object({ text: z.string() })

/**
 * Counts the uses of a registry's packages, with the most used package first. Throws an error if GitHub doesn't return
 * the registry's repositories.
 */
export async function countPackageUses(packageRegistry: SkillRegistry, signal?: AbortSignal): Promise<PackageUse[]> {
	const { repositoryCountByLanguage } = REGISTRY_MANIFESTS[packageRegistry]
	const repositoriesOfLanguages = await Promise.all(
		Object.entries(repositoryCountByLanguage).map(([repositoryLanguage, repositoryCount]) =>
			readStarredRepositories({ packageRegistry, repositoryLanguage, repositoryCount, signal }),
		),
	)

	// count each repository once for a package, under the name that the repository writes
	const nameCountsByPackageKey = new Map<string, Map<string, number>>()
	for (const starredRepository of repositoriesOfLanguages.flat()) {
		for (const [packageKey, packageName] of listRepositoryPackages(packageRegistry, starredRepository)) {
			const nameCounts = nameCountsByPackageKey.getOrInsertComputed(packageKey, () => new Map())
			nameCounts.set(packageName, (nameCounts.get(packageName) ?? 0) + 1)
		}
	}

	// give each package its place
	return rankPackages(packageRegistry, nameCountsByPackageKey)
}

type ReadStarredRepositoriesOptions = {
	packageRegistry: SkillRegistry
	repositoryLanguage: string
	repositoryCount: number
	signal?: AbortSignal
}

// read the most starred repositories of a language with their manifests, one page after the other
async function readStarredRepositories({
	packageRegistry,
	repositoryLanguage,
	repositoryCount,
	signal,
}: ReadStarredRepositoriesOptions): Promise<RepositoryManifests[]> {
	const repositoryQuery = toRepositoryQuery(Object.keys(REGISTRY_MANIFESTS[packageRegistry].listDependenciesByPath))
	const searchText = `language:${repositoryLanguage} archived:false sort:stars`

	// each page starts where the page before it ended
	const repositoriesByName = new Map<unknown, RepositoryManifests>()
	let pageStart: string | null = null
	for (
		let readRepositoryCount = 0;
		readRepositoryCount < repositoryCount;
		readRepositoryCount += REPOSITORIES_PER_PAGE
	) {
		// a request with no start reads the first page
		const queryVariables: Record<string, unknown> = { searchText, pageStart }
		const { search: repositorySearch } = await queryGitHub({
			query: repositoryQuery,
			variables: queryVariables,
			dataSchema: repositorySearchResponse,
			signal,
		})

		// a repository can move to the next page between two requests, so keep each repository once
		for (const starredRepository of repositorySearch.nodes.filter((repositoryNode) => repositoryNode !== null)) {
			repositoriesByName.set(starredRepository.nameWithOwner, starredRepository)
		}

		// the last page has no next page
		pageStart = repositorySearch.pageInfo.endCursor
		if (!repositorySearch.pageInfo.hasNextPage) {
			break
		}
	}

	// a short list would take uses from every package
	if (repositoriesByName.size < repositoryCount * MIN_RETURNED_REPOSITORY_SHARE) {
		throw new Error(
			`GitHub returned ${repositoriesByName.size} of ${repositoryCount} ${repositoryLanguage} repositories`,
		)
	}
	return [...repositoriesByName.values()]
}

function toRepositoryQuery(manifestPaths: string[]): string {
	const manifestFields = manifestPaths.map(
		(manifestPath, manifestIndex) =>
			`${toManifestFieldName(manifestIndex)}: object(expression: "HEAD:${manifestPath}") { ... on Blob { text } }`,
	)
	return `query ($searchText: String!, $pageStart: String) {
		search(query: $searchText, type: REPOSITORY, first: ${REPOSITORIES_PER_PAGE}, after: $pageStart) {
			pageInfo { hasNextPage endCursor }
			nodes { ... on Repository { nameWithOwner ${manifestFields.join(" ")} } }
		}
	}`
}

function toManifestFieldName(manifestIndex: number): string {
	return `manifest${manifestIndex}`
}

// the packages that a repository names, each key once. a Go module has one key for all its major versions
function listRepositoryPackages(
	packageRegistry: SkillRegistry,
	starredRepository: RepositoryManifests,
): Map<string, string> {
	const packageNames = Object.values(REGISTRY_MANIFESTS[packageRegistry].listDependenciesByPath).flatMap(
		(listDependencies, manifestIndex) => {
			const manifestText =
				manifestFile.safeParse(starredRepository[toManifestFieldName(manifestIndex)]).data?.text ?? ""
			return listManifestPackages(manifestText, listDependencies)
		},
	)

	// leave out a name that is no package of the registry
	const packageEntries = packageNames.flatMap((packageName): [string, string][] => {
		const packageIdentity = packageSkill.safeParse({ registry: packageRegistry, name: packageName }).data
		return packageIdentity && isPackageInRegistry(packageIdentity)
			? [[withoutGoMajorVersion(skillPackageKey(packageIdentity)), packageIdentity.name]]
			: []
	})
	return new Map(packageEntries)
}

function listManifestPackages(manifestText: string, listDependencies: (manifestText: string) => string[]): string[] {
	if (!manifestText || manifestText.length > MAX_MANIFEST_CHARACTERS) {
		return []
	}

	// a broken or hostile manifest names no package
	try {
		return listDependencies(manifestText)
	} catch {
		return []
	}
}

// whether the registry has the package. a manifest can also name a package from another place
function isPackageInRegistry({ registry: packageRegistry, name: packageName }: PackageSkill): boolean {
	if (packageRegistry === "swift") {
		return !!swiftModules(packageName)
	}

	// Google's own Maven repository has the packages of these groups, and Maven Central doesn't
	return (
		packageRegistry !== "maven" ||
		!GOOGLE_MAVEN_GROUP_PREFIXES.some((mavenGroupPrefix) => packageName.startsWith(mavenGroupPrefix))
	)
}

function rankPackages(registry: SkillRegistry, nameCountsByPackageKey: Map<string, Map<string, number>>): PackageUse[] {
	const packageUses = [...nameCountsByPackageKey.values()].map((nameCounts) => {
		// take the name that most repositories write. of two equally common names, take the first in the alphabet
		const [[packageName] = [""]] = [...nameCounts].toSorted(
			([firstPackageName, firstNameCount], [secondPackageName, secondNameCount]) =>
				secondNameCount - firstNameCount || firstPackageName.localeCompare(secondPackageName),
		)

		// add up the repositories of every spelling
		const repositoryCount = [...nameCounts.values()].reduce((totalCount, nameCount) => totalCount + nameCount, 0)
		return { packageKey: skillPackageKey({ registry, name: packageName }), packageName, repositoryCount }
	})

	// put the most used package first, and packages with equal uses in alphabetical order
	const rankedPackageUses = packageUses.toSorted(
		(firstPackageUse, secondPackageUse) =>
			secondPackageUse.repositoryCount - firstPackageUse.repositoryCount ||
			firstPackageUse.packageKey.localeCompare(secondPackageUse.packageKey),
	)

	// two packages with the same number of uses share the better place
	const placeByRepositoryCount = new Map<number, number>()
	return rankedPackageUses.map((packageUse, packageIndex) => ({
		...packageUse,
		registryPlace: placeByRepositoryCount.getOrInsert(packageUse.repositoryCount, packageIndex + 1),
	}))
}
