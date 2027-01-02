// a stub of every registry for the tests of the major releases
// the stub has the packages that a test names, and it records every request
import { mock, spyOn } from "bun:test"
import type { SkillRegistry } from "@carlnotes/contracts/packageSkills"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import { type StubGoModule, toGoProxyResponse } from "../inspections/goModuleTestFixtures"
import { type StubPom, toMavenCentralResponse } from "../inspections/mavenCentralTestFixtures"
import { clearMavenRegistryReads } from "../inspections/mavenRegistry"
import { toNugetReleaseList, toNugetSpecificationText } from "../inspections/nugetPackageTestFixtures"
import {
	type PackageRegistryStub,
	type StubRepository,
	stubPackageRegistry,
} from "../inspections/packageRegistryTestFixtures"
import { toPackagistList } from "../inspections/phpPackageTestFixtures"
import { toGemReleaseList } from "../inspections/rubyPackageTestFixtures"
import { toCrateMetadata } from "../inspections/rustPackageTestFixtures"
import { type StubGitHubResponses, toGitHubSearchResponse, toSkillsArchiveResponse } from "./githubSearchTestFixtures"
import { SKILLS_ARCHIVE_URL } from "./skillLookup"

/** The host of each registry, or each host of a registry that has several. */
export const REGISTRY_HOSTS: Record<SkillRegistry, string[]> = {
	npm: ["registry.npmjs.org"],
	pypi: ["pypi.org"],
	cargo: ["crates.io"],
	go: ["proxy.golang.org"],
	maven: ["repo1.maven.org"],
	nuget: ["api.nuget.org"],
	composer: ["repo.packagist.org"],
	rubygems: ["index.rubygems.org", "rubygems.org"],
	swift: ["api.github.com"],
}

/** A package that a test adds to a registry. */
export type StubPackage = {
	// the date of each version, the earliest version first
	publishedAtByVersion: Record<string, string>
	// the versions that the registry marks as yanked, retracted, unlisted or deprecated. Packagist, RubyGems.org and
	// Maven Central remove such a version from their list
	withdrawnVersions?: string[]
	// the version that npm installs. a test without this version gets the newest version without a hyphen
	latestVersion?: string
	// the GitHub repository that the registry names, such as acme/kettle
	repositoryName?: string
	// how many of the most starred repositories name the package
	repositoryCount?: number
}

/** The packages of each registry, by their names. */
export type StubRegistries = Partial<Record<SkillRegistry, Record<string, StubPackage>>>

// one version of a package that a test added
type StubVersion = { version: string; publishedAt: string; isWithdrawnVersion: boolean }

type StubRegistriesOptions = Pick<Parameters<typeof stubPackageRegistry>[0], "publicPagesByUrl" | "toFailureResponse"> &
	StubGitHubResponses & {
		// the tag HEAD has the files of a repository's default branch
		repositories?: Record<string, StubRepository>
	}

// the stub that runs now. the next stub or the end of the test restores the real fetch
let activeRegistryStub: PackageRegistryStub | undefined

/**
 * Starts the stub in place of an earlier stub of the same test. The rate limit that all processes share lets every
 * request through, and no wait takes time.
 */
export function stubRegistries(
	stubPackages: StubRegistries,
	{ repositories = {}, publicPagesByUrl, toFailureResponse, ...stubGitHubResponses }: StubRegistriesOptions = {},
): PackageRegistryStub {
	activeRegistryStub?.restoreFetch()
	clearMavenRegistryReads()
	spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValue(0)
	spyOn(Bun, "sleep").mockResolvedValue()

	// leave GitHub's api to the repositories of the stub, although GitHub is the registry of Swift packages
	const registryDocumentsByPath = toRegistryDocuments(stubPackages)
	activeRegistryStub = stubPackageRegistry({
		registryHost: Object.values(REGISTRY_HOSTS)
			.flat()
			.filter((registryHost) => registryHost !== "api.github.com"),
		toRegistryResponse: (requestPath) => {
			const registryDocument = registryDocumentsByPath[requestPath]
			if (registryDocument === undefined) {
				return toPathResponse(stubPackages, decodeURIComponent(requestPath))
			}
			return typeof registryDocument === "string" ? new Response(registryDocument) : Response.json(registryDocument)
		},
		repositories,
		toGraphqlQueryResponse: (query, variables) =>
			toGitHubSearchResponse({ stubPackages, stubGitHubResponses, query, variables }) ??
			toRepositoryQueryResponse({ repositories, query, variables }),
		publicPagesByUrl: { [SKILLS_ARCHIVE_URL]: () => toSkillsArchiveResponse(stubGitHubResponses), ...publicPagesByUrl },
		toFailureResponse,
	})
	return activeRegistryStub
}

/** A package that many repositories name, with a major version 2 that its maker explains on GitHub. */
export type StubMajorRelease = {
	packageRegistry: SkillRegistry
	packageName: string
	repositoryCount: number
	publishedAt?: string
	releaseNotesText?: string
	// a repository that several packages share. without it each package has a repository of its own
	repositoryName?: string
}

/**
 * Starts the stub with packages that each have a major version 2 and a release on GitHub that explains it.
 */
export function stubMajorReleases(
	majorReleases: StubMajorRelease[],
	{ repositories: otherRepositories, ...stubOptions }: StubRegistriesOptions = {},
): PackageRegistryStub {
	const stubPackages: StubRegistries = {}
	const majorReleaseRepositories: Record<string, StubRepository> = {}
	for (const stubMajorRelease of majorReleases) {
		const { packageRegistry, packageName, repositoryCount, publishedAt = "2026-11-01T12:00:00Z" } = stubMajorRelease
		const repositoryName = stubMajorRelease.repositoryName ?? toStubRepositoryName(packageName)

		// add the package to its registry
		const stubPackage: StubPackage = { publishedAtByVersion: { "2.0.0": publishedAt }, repositoryName, repositoryCount }
		stubPackages[packageRegistry] = { ...stubPackages[packageRegistry], [packageName]: stubPackage }

		// version 2 of a Go module has a path of its own
		if (packageRegistry === "go") {
			stubPackages.go = {
				...stubPackages.go,
				[packageName]: { publishedAtByVersion: { "v1.0.0": "2023-05-01" }, repositoryCount },
				[`${packageName}/v2`]: { publishedAtByVersion: { "v2.0.0": publishedAt }, repositoryName },
			}
		}

		// the maker explains the version in the text of its release
		const releaseNotesText = stubMajorRelease.releaseNotesText ?? toStubReleaseNotes(packageName)
		majorReleaseRepositories[repositoryName] = {
			releases: [{ tagName: "v2.0.0", publishedAt, body: releaseNotesText }],
		}
	}
	return stubRegistries(stubPackages, {
		...stubOptions,
		repositories: { ...majorReleaseRepositories, ...otherRepositories },
	})
}

/**
 * Returns the repository's name for a package that a test gives no repository. A Packagist name and a GitHub path are
 * the repository's name already.
 */
export function toStubRepositoryName(packageName: string): string {
	const nameWithOwner = packageName.replace(/^github\.com\//, "")
	return /^[\w-]+\/[\w.-]+$/.test(nameWithOwner)
		? nameWithOwner
		: `acme/${packageName.replace(/^\W+/, "").replace(/\W+/g, "-")}`
}

/**
 * Returns notes that explain a major version by themselves.
 */
export function toStubReleaseNotes(packageName: string): string {
	return `## Breaking changes\n\n${packageName} no longer boils without a lid. Pass the lid to the constructor, or the call throws an error. Projects that call boil() without one have to change it.`
}

/**
 * Restores the real fetch and the real wait after a test.
 */
export function restoreRegistries(): void {
	activeRegistryStub?.restoreFetch()
	activeRegistryStub = undefined
	mock.restore()
}

// GitHub's response to a query about one repository. each field of the query has the name of a tag, a folder or a file
// in quotes
function toRepositoryQueryResponse({
	repositories,
	query,
	variables: { owner, name },
}: {
	repositories: Record<string, StubRepository>
	query: string
	variables: Record<string, unknown>
}): Response {
	const stubRepository = repositories[`${owner}/${name}`]
	if (!stubRepository) {
		const missingRepositoryData = { repository: null, releases: null, folders: null, files: null }
		return Response.json({ data: missingRepositoryData, errors: [{ type: "NOT_FOUND" }] })
	}

	// a missing release, folder or file is null
	const nameWithOwner = stubRepository.currentRepositoryName ?? `${owner}/${name}`
	const toResponseFields = (
		fieldPattern: RegExp,
		toFieldValue: (requestedName: string) => unknown,
	): Record<string, unknown> =>
		Object.fromEntries(
			[...query.matchAll(fieldPattern)].map(([, fieldName = "", quotedName = ""]) => [
				fieldName,
				toFieldValue(JSON.parse(quotedName)) ?? null,
			]),
		)
	const branchFiles = stubRepository.filesByTag?.HEAD ?? {}
	return Response.json({
		data: {
			repository: { nameWithOwner },
			releases: toResponseFields(/(release\d+): release\(tagName: ("[^"]*")\)/g, (requestedTagName) => {
				const repositoryRelease = stubRepository.releases?.find(({ tagName }) => tagName === requestedTagName)
				return (
					repositoryRelease && {
						url: toStubReleaseUrl({ repositoryName: nameWithOwner, tagName: requestedTagName }),
						publishedAt: repositoryRelease.publishedAt,
						description: repositoryRelease.body,
					}
				)
			}),
			folders: toResponseFields(/(folder\d+): object\(expression: ("[^"]*")\)/g, (objectExpression) =>
				toStubFolder(Object.keys(branchFiles), objectExpression.replace("HEAD:", "")),
			),
			files: toResponseFields(/(file\d+): object\(expression: ("[^"]*")\)/g, (objectExpression) => {
				const fileText = branchFiles[objectExpression.replace("HEAD:", "")]
				return fileText === undefined ? null : { text: fileText }
			}),
		},
	})
}

/**
 * Returns the address of a release. GitHub encodes the signs of a tag, but not its slashes.
 */
export function toStubReleaseUrl({ repositoryName, tagName }: { repositoryName: string; tagName: string }): string {
	return `https://github.com/${repositoryName}/releases/tag/${encodeURIComponent(tagName).replaceAll("%2F", "/")}`
}

// the files that are directly in a folder
function toStubFolder(filePaths: string[], folderPath: string): { entries: { name: string; type: string }[] } | null {
	const pathStart = folderPath ? `${folderPath}/` : ""
	const folderEntries = filePaths
		.filter((filePath) => filePath.startsWith(pathStart) && !filePath.slice(pathStart.length).includes("/"))
		.map((filePath) => ({ name: filePath.slice(pathStart.length), type: "blob" }))
	return folderEntries.length > 0 || !folderPath ? { entries: folderEntries } : null
}

function listStubVersions({ publishedAtByVersion, withdrawnVersions = [] }: StubPackage): StubVersion[] {
	return Object.entries(publishedAtByVersion).map(([packageVersion, publishedAt]) => ({
		version: packageVersion,
		publishedAt: new Date(publishedAt).toISOString(),
		isWithdrawnVersion: withdrawnVersions.includes(packageVersion),
	}))
}

function toRepositoryUrl({ repositoryName }: StubPackage): string | null {
	return repositoryName ? `https://github.com/${repositoryName}` : null
}

// what each registry returns for a package, by the path below the registry's host
const DOCUMENT_BUILDERS_BY_REGISTRY: Partial<
	Record<SkillRegistry, (packageName: string, stubPackage: StubPackage) => Record<string, unknown>>
> = {
	npm: (packageName, stubPackage) => {
		const stubVersions = listStubVersions(stubPackage)
		const newestVersion = stubVersions.findLast(({ version }) => !version.includes("-"))?.version
		return {
			[encodeURIComponent(packageName)]: {
				"dist-tags": { latest: stubPackage.latestVersion ?? newestVersion },
				time: Object.fromEntries(stubVersions.map(({ version, publishedAt }) => [version, publishedAt])),
				versions: Object.fromEntries(
					stubVersions.map(({ version, isWithdrawnVersion }) => [
						version,
						isWithdrawnVersion ? { deprecated: "Broken build" } : {},
					]),
				),
				...(stubPackage.repositoryName && { repository: { url: `git+${toRepositoryUrl(stubPackage)}.git` } }),
			},
		}
	},
	pypi: (packageName, stubPackage) => {
		const stubVersions = listStubVersions(stubPackage)
		const repositoryUrl = toRepositoryUrl(stubPackage)
		return {
			[`simple/${packageName}/`]: {
				name: packageName,
				files: stubVersions.map(({ version, publishedAt, isWithdrawnVersion }) => ({
					filename: `${packageName}-${version}.tar.gz`,
					"upload-time": publishedAt,
					yanked: isWithdrawnVersion,
				})),
			},
			...Object.fromEntries(
				stubVersions.map(({ version }) => [
					`pypi/${packageName}/${version}/json`,
					{ info: { name: packageName, version, project_urls: repositoryUrl ? { Source: repositoryUrl } : {} } },
				]),
			),
		}
	},
	cargo: (packageName, stubPackage) => {
		const crateReleases = listStubVersions(stubPackage).map(({ isWithdrawnVersion, ...stubVersion }) => ({
			...stubVersion,
			isYanked: isWithdrawnVersion,
		}))
		const crateMetadata = toCrateMetadata(packageName, crateReleases)
		const crateDetails = { id: packageName, name: packageName, repository: toRepositoryUrl(stubPackage) }
		return { [`api/v1/crates/${packageName}`]: { ...crateMetadata, crate: crateDetails } }
	},
	nuget: (packageName, stubPackage) => {
		const lowercasePackageName = packageName.toLowerCase()
		const repositoryUrl = toRepositoryUrl(stubPackage)

		// a release without a time is unlisted
		const nugetReleases = listStubVersions(stubPackage).map(({ version, publishedAt, isWithdrawnVersion }) => ({
			version,
			publishedAt: isWithdrawnVersion ? undefined : publishedAt,
			repositoryUrl,
		}))
		return {
			[`v3/registration5-gz-semver2/${lowercasePackageName}/index.json`]: toNugetReleaseList(
				packageName,
				nugetReleases,
			),
			...Object.fromEntries(
				nugetReleases.map((nugetRelease) => [
					`v3-flatcontainer/${lowercasePackageName}/${nugetRelease.version}/${lowercasePackageName}.nuspec`,
					toNugetSpecificationText(packageName, nugetRelease),
				]),
			),
		}
	},
	// Packagist lists the newest version first, and a package's repository has the package's name
	composer: (packageName, stubPackage) => ({
		[`p2/${packageName}.json`]: toPackagistList(packageName, listUsableVersions(stubPackage).toReversed()),
	}),
	rubygems: (packageName, stubPackage) => {
		const gemReleases = listUsableVersions(stubPackage)
		return {
			[`info/${packageName}`]: toGemReleaseList(packageName, gemReleases),
			...Object.fromEntries(
				gemReleases.map(({ version }) => [
					`api/v2/rubygems/${packageName}/versions/${version}.json`,
					{ source_code_uri: toRepositoryUrl(stubPackage) },
				]),
			),
		}
	},
}

function listUsableVersions(stubPackage: StubPackage): StubVersion[] {
	return listStubVersions(stubPackage).filter(({ isWithdrawnVersion }) => !isWithdrawnVersion)
}

function toRegistryDocuments(stubPackages: StubRegistries): Record<string, unknown> {
	const registryDocuments = Object.entries(DOCUMENT_BUILDERS_BY_REGISTRY).flatMap(
		([packageRegistry, toPackageDocuments]) =>
			Object.entries(stubPackages[packageRegistry as SkillRegistry] ?? {}).map(([packageName, stubPackage]) =>
				toPackageDocuments(packageName, stubPackage),
			),
	)
	return Object.assign({}, ...registryDocuments)
}

// the Go proxy and Maven Central return several files for each version
function toPathResponse({ go = {}, maven = {} }: StubRegistries, requestPath: string): Response {
	return requestPath.startsWith("maven2/")
		? toMavenCentralResponse(toMavenReleases(maven), requestPath)
		: toGoProxyResponse(toGoModules(go), requestPath)
}

function toMavenReleases(mavenPackages: Record<string, StubPackage>): Parameters<typeof toMavenCentralResponse>[0] {
	const stubPoms: Record<string, StubPom> = {}
	const versionLists: Record<string, string[]> = {}
	for (const [packageName, stubPackage] of Object.entries(mavenPackages)) {
		const mavenVersions = listUsableVersions(stubPackage)
		versionLists[packageName] = mavenVersions.map(({ version }) => version)

		// each version has a POM of its own
		const [groupId, artifactId] = packageName.split(":")
		const scm = { url: toRepositoryUrl(stubPackage) ?? undefined }

		// the date in the POM's header is the date of the release
		for (const { version, publishedAt } of mavenVersions) {
			const lastModified = new Date(publishedAt).toUTCString()
			stubPoms[`${packageName}:${version}`] = { groupId, artifactId, version, scm, lastModified }
		}
	}
	return { stubPoms, versionLists, javaRequirements: {} }
}

// the newest version of a Go module retracts the withdrawn versions
// only a module without a go.mod of its own has a version 2 at its first path, and its go.mod has no go line
function toGoModules(goPackages: Record<string, StubPackage>): Record<string, StubGoModule> {
	return Object.fromEntries(
		Object.entries(goPackages).map(([modulePath, stubPackage]) => {
			const stubVersions = listStubVersions(stubPackage)
			const goLine = stubVersions.some(({ version }) => version.endsWith("+incompatible")) ? "" : "go 1.22\n"
			const retractLines = (stubPackage.withdrawnVersions ?? []).map(
				(withdrawnVersion) => `retract ${withdrawnVersion}\n`,
			)
			const goModText = [`module ${modulePath}\n`, goLine, ...retractLines].join("\n")

			// each version has the same go.mod
			const moduleReleases = stubVersions.map(({ version, publishedAt }) => [version, { publishedAt, goModText }])
			const repositoryUrl = toRepositoryUrl(stubPackage) ?? undefined
			return [
				modulePath,
				// a release names the repository only if the test does
				{ releases: Object.fromEntries(moduleReleases), repositoryUrl },
			]
		}),
	)
}
