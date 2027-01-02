// stub GitHub's responses for the list of Open Source Releases: the most starred repositories with the packages of a
// test, the sizes of the registries, and the archive of the Skills
import { type SkillRegistry, skillRegistryIds } from "@carlnotes/contracts/packageSkills"
import { REPOSITORIES_PER_PAGE } from "./countPackageUses"
import type { StubRegistries } from "./majorReleaseTestFixtures"
import { REGISTRY_MANIFESTS } from "./registryManifests"

// the text of each registry's first manifest, with some packages in it
const MANIFEST_TEXT_BUILDERS: Record<SkillRegistry, (packageNames: string[]) => string> = {
	npm: (packageNames) => JSON.stringify({ dependencies: toVersionRanges(packageNames) }),
	pypi: (packageNames) => `[project]\ndependencies = ${JSON.stringify(packageNames)}`,
	go: (packageNames) => packageNames.map((modulePath) => `require ${modulePath} v1.0.0`).join("\n"),
	cargo: (packageNames) => ["[dependencies]", ...packageNames.map((crateName) => `${crateName} = "1"`)].join("\n"),
	maven: (packageNames) => {
		const dependencyElements = packageNames.map((packageName) => {
			const [groupId, artifactId] = packageName.split(":")
			return `<dependency><groupId>${groupId}</groupId><artifactId>${artifactId}</artifactId></dependency>`
		})
		return `<project><dependencies>${dependencyElements.join("")}</dependencies></project>`
	},
	nuget: (packageNames) => {
		const packageVersionElements = packageNames.map(
			(packageName) => `<PackageVersion Include="${packageName}" Version="1" />`,
		)
		return `<Project><ItemGroup>${packageVersionElements.join("")}</ItemGroup></Project>`
	},
	composer: (packageNames) => JSON.stringify({ require: toVersionRanges(packageNames) }),
	rubygems: (packageNames) => packageNames.map((gemName) => `gem "${gemName}"`).join("\n"),
	swift: (packageNames) => {
		const packageDeclarations = packageNames.map(
			(packageName) => `.package(url: "https://${packageName}", from: "1.0.0")`,
		)
		return `let package = Package(name: "Teapot", dependencies: [${packageDeclarations.join(", ")}])`
	},
}

/** What a test changes about GitHub's responses. */
export type StubGitHubResponses = {
	// the folders of the public Skills repository, or null if GitHub doesn't return its archive
	skillFolderNames?: string[] | null
	// the number of active repositories of each registry, or null if GitHub doesn't return them
	registrySizes?: Partial<Record<SkillRegistry, number>> | null
}

/**
 * Returns the archive of the public Skills repository with a Skill in each folder.
 */
export async function toSkillsArchiveResponse({
	skillFolderNames = ["acme-saucer"],
}: StubGitHubResponses): Promise<Response> {
	if (!skillFolderNames) {
		return new Response("Service Unavailable", { status: 503 })
	}
	const skillFileEntries = skillFolderNames.map((skillFolderName) => [
		`skills-HEAD/skills/${skillFolderName}/SKILL.md`,
		`# ${skillFolderName}`,
	])
	const archiveFiles = { "skills-HEAD/README.md": "# Skills", ...Object.fromEntries(skillFileEntries) }
	return new Response(await new Bun.Archive(archiveFiles, { compress: "gzip" }).blob())
}

type ToGitHubSearchResponseOptions = {
	stubPackages: StubRegistries
	stubGitHubResponses: StubGitHubResponses
	query: string
	variables: Record<string, unknown>
}

/**
 * Returns GitHub's response to a query of the list, or undefined for a query about one repository.
 */
export function toGitHubSearchResponse({
	stubPackages,
	stubGitHubResponses: { registrySizes = {} },
	query,
	variables,
}: ToGitHubSearchResponseOptions): Response | undefined {
	if (typeof variables.searchText === "string") {
		return toStarredRepositoriesResponse({
			stubPackages,
			searchText: variables.searchText,
			pageStart: Number(variables.pageStart ?? 0),
		})
	}

	// all registries have the same size unless a test says something else
	if (query.includes("{ repositoryCount }")) {
		const registrySizeEntries = skillRegistryIds.map((packageRegistry) => [
			packageRegistry,
			registrySizes && { repositoryCount: registrySizes[packageRegistry] ?? 40_000 },
		])
		return Response.json({ data: Object.fromEntries(registrySizeEntries) })
	}
}

// a page of the most starred repositories. a package with 90 uses is in the first 90 repositories of its registry's
// first language
function toStarredRepositoriesResponse({
	stubPackages,
	searchText,
	pageStart,
}: {
	stubPackages: StubRegistries
	searchText: string
	pageStart: number
}): Response {
	// read the language that the search names, and find the registry with this first language
	const [, searchedLanguage = ""] = searchText.match(/language:(\S+)/) ?? []
	const packageRegistry = skillRegistryIds.find(
		(registryId) => Object.keys(REGISTRY_MANIFESTS[registryId].repositoryCountByLanguage)[0] === searchedLanguage,
	)

	// a repository without a manifest has null in its place
	const packageEntries = Object.entries((packageRegistry && stubPackages[packageRegistry]) ?? {})
	const repositoryNodes = Array.from({ length: REPOSITORIES_PER_PAGE }, (_, i) => {
		// add each package that still has uses at this position
		const repositoryPosition = pageStart + i
		const packageNames = packageEntries
			.filter(([, { repositoryCount = 0 }]) => repositoryPosition < repositoryCount)
			.map(([packageName]) => packageName)

		// name the packages in the registry's first manifest
		const firstManifest =
			packageRegistry && packageNames.length > 0
				? { text: MANIFEST_TEXT_BUILDERS[packageRegistry](packageNames) }
				: null
		return { nameWithOwner: `${searchedLanguage}/${repositoryPosition}`, manifest0: firstManifest }
	})

	// every page has a next page
	const pageInfo = { hasNextPage: true, endCursor: String(pageStart + REPOSITORIES_PER_PAGE) }
	return Response.json({ data: { search: { pageInfo, nodes: repositoryNodes } } })
}

function toVersionRanges(packageNames: string[]): Record<string, string> {
	return Object.fromEntries(packageNames.map((packageName) => [packageName, "^1.0.0"]))
}
