// read a package's releases, and what one release says about itself, from nuget.org
import { z } from "zod"
import type { NugetDependency, NugetDependencyGroup } from "./nugetDependencyGroups"
import { isNugetPackageName } from "./nugetLock"
import { type NugetSpecification, parseNugetSpecification } from "./nugetSpecification"
import { compareNugetVersions, isNugetVersion, toNormalizedNugetVersion } from "./nugetVersions"
import { REGISTRY_CLIENT_HEADERS, type RegistryDocumentCache, readRegistryDocument } from "./packageRegistryFetch"

// where nuget.org lists the releases of a package, and where it keeps the files of each release
const RELEASE_LIST_URL_PREFIX = "https://api.nuget.org/v3/registration5-gz-semver2/"
const RELEASE_FILES_URL_PREFIX = "https://api.nuget.org/v3-flatcontainer/"

// a list in common use has 2.5 MB at most, and what a release says about itself has a few kilobytes
const MAX_RELEASE_LIST_BYTES = 8_000_000
const MAX_SPECIFICATION_BYTES = 1_000_000

// nuget.org puts 64 releases on a page. of a longer list only the newest pages and the pages with an installed version
// are read
const MAX_RELEASE_PAGES = 32
// the two versions that name a page, such as 1.3.0.1/4.19.3.json
const PAGE_PATH_PATTERN = /^[\w.-]+\/[\w.-]+\.json$/

/** Why an author deprecated a release, and the package that takes its place. */
export type NugetDeprecation = { reasons: string[]; alternatePackage?: NugetDependency }

/** A release as nuget.org lists it. */
export type NugetRelease = {
	packageVersion: string
	// undefined for a release that its author unlisted
	publishedAt?: string
	dependencyGroups: NugetDependencyGroup[]
	deprecation?: NugetDeprecation
}

const listedPackageSchema = z
	.object({ id: z.string(), range: z.string().default("") })
	.transform(({ id: packageName, range: versionRange }): NugetDependency => ({ packageName, versionRange }))
const releaseSchema = z.object({
	catalogEntry: z
		.object({
			version: z.string(),
			listed: z.boolean().default(true),
			published: z.string().default(""),
			dependencyGroups: z
				.array(
					z.object({ targetFramework: z.string().optional(), dependencies: z.array(listedPackageSchema).default([]) }),
				)
				.default([]),
			deprecation: z
				.object({ reasons: z.array(z.string()).default([]), alternatePackage: listedPackageSchema.optional() })
				.optional(),
		})
		.transform(
			({ version: writtenVersion, listed: isListed, published: publishedTime, ...releaseFields }): NugetRelease => ({
				// a build text after a plus never counts
				packageVersion: writtenVersion.replace(/\+.*$/, ""),
				// an unlisted release has the year 1900
				publishedAt: isListed && !publishedTime.startsWith("1900") ? publishedTime : undefined,
				...releaseFields,
			}),
		),
})

// a page of a list. a long list has only the address of each page, and the page itself has the releases
const releasePageSchema = z.object({
	"@id": z.string(),
	lower: z.string(),
	upper: z.string(),
	items: z.array(releaseSchema).optional(),
})
const releaseListSchema = z.object({ items: z.array(releasePageSchema) })
type ReleasePage = z.infer<typeof releasePageSchema>

// the pages that nuget.org returned last. a document of one page has one entry
const releasePagesByDocumentUrl: RegistryDocumentCache<ReleasePage[]> = new Map()

type ReadNugetReleasesOptions = {
	packageName: string
	// the versions that the inspected repository has. a package that takes another one's place has none
	installedVersions: string[]
	signal?: AbortSignal
}

/** The releases that were read, and whether the list has pages between them that were not. */
type NugetReleaseList = { nugetReleases: NugetRelease[]; hasUnreadPages: boolean }

/**
 * Reads the releases of a package from its lowest installed version up.
 */
export async function readNugetReleases({
	packageName,
	installedVersions,
	signal,
}: ReadNugetReleasesOptions): Promise<NugetReleaseList> {
	// send nothing for a name that nuget.org can't list
	signal?.throwIfAborted()
	if (!isNugetPackageName(packageName)) {
		throw new Error("Invalid package name")
	}
	const packageUrl = `${RELEASE_LIST_URL_PREFIX}${packageName.toLowerCase()}/`
	const releasePages = await readReleaseDocument({
		documentUrl: `${packageUrl}index.json`,
		parsePages: (releaseDocument) => releaseListSchema.parse(releaseDocument).items,
		signal,
	})

	// read the pages one after the other, because one of them can be large
	const { neededPages, hasUnreadPages } = selectNeededPages(releasePages, installedVersions)
	const releaseEntries: z.infer<typeof releaseSchema>[] = []
	for (const neededPage of neededPages) {
		const [releasePage = neededPage] = neededPage.items
			? [neededPage]
			: await readReleaseDocument({
					documentUrl: toPageUrl(neededPage, packageUrl),
					parsePages: (pageDocument) => [releasePageSchema.parse(pageDocument)],
					signal,
				})
		releaseEntries.push(...(releasePage.items ?? []))
	}

	// leave out a release whose version has another form than NuGet's
	const nugetReleases = releaseEntries
		.map(({ catalogEntry }) => catalogEntry)
		.filter(({ packageVersion }) => isNugetVersion(packageVersion))
	return { nugetReleases, hasUnreadPages }
}

type ReadNugetSpecificationOptions = { packageName: string; packageVersion: string; signal?: AbortSignal }

/**
 * Reads what a release says about itself.
 */
export async function readNugetSpecification({
	packageName,
	packageVersion,
	signal,
}: ReadNugetSpecificationOptions): Promise<NugetSpecification> {
	signal?.throwIfAborted()
	if (!isNugetPackageName(packageName) || !isNugetVersion(packageVersion)) {
		throw new Error("Invalid package version")
	}
	const fileName = packageName.toLowerCase()
	return readRegistryDocument({
		documentUrl: `${RELEASE_FILES_URL_PREFIX}${fileName}/${toNormalizedNugetVersion(packageVersion)}/${fileName}.nuspec`,
		requestHeaders: REGISTRY_CLIENT_HEADERS,
		parseDocument: parseNugetSpecification,
		maxBytes: MAX_SPECIFICATION_BYTES,
		signal,
	})
}

/**
 * Forgets the lists that nuget.org returned.
 */
export function clearNugetReleaseLists(): void {
	releasePagesByDocumentUrl.clear()
}

type ReadReleaseDocumentOptions = {
	documentUrl: string
	parsePages: (registryDocument: unknown) => ReleasePage[]
	signal?: AbortSignal
}

function readReleaseDocument({ documentUrl, parsePages, signal }: ReadReleaseDocumentOptions): Promise<ReleasePage[]> {
	return readRegistryDocument({
		documentUrl,
		requestHeaders: REGISTRY_CLIENT_HEADERS,
		parseDocument: (documentText) => parsePages(JSON.parse(documentText)),
		maxBytes: MAX_RELEASE_LIST_BYTES,
		documentCache: releasePagesByDocumentUrl,
		signal,
	})
}

function selectNeededPages(
	releasePages: ReleasePage[],
	installedVersions: string[],
): { neededPages: ReleasePage[]; hasUnreadPages: boolean } {
	// a page before every installed version has nothing to compare
	const laterPages = releasePages
		.filter(
			(releasePage) =>
				!installedVersions.length ||
				installedVersions.some((installedVersion) => compareNugetVersions(releasePage.upper, installedVersion) >= 0),
		)
		.toSorted((firstPage, secondPage) => compareNugetVersions(firstPage.upper, secondPage.upper))

	// keep the newest pages and those with an installed version
	const installedPages = laterPages
		.slice(0, -MAX_RELEASE_PAGES)
		.filter((releasePage) =>
			installedVersions.some(
				(installedVersion) =>
					compareNugetVersions(releasePage.lower, installedVersion) <= 0 &&
					compareNugetVersions(releasePage.upper, installedVersion) >= 0,
			),
		)
	const neededPages = [...installedPages, ...laterPages.slice(-MAX_RELEASE_PAGES)]
	return { neededPages, hasUnreadPages: neededPages.length < laterPages.length }
}

// follow only an address that names a page of the same package
function toPageUrl({ "@id": pageUrl }: ReleasePage, packageUrl: string): string {
	const pageUrlPrefix = `${packageUrl}page/`
	if (!pageUrl.startsWith(pageUrlPrefix) || !PAGE_PATH_PATTERN.test(pageUrl.slice(pageUrlPrefix.length))) {
		throw new SyntaxError("A list of releases names a page outside the package")
	}
	return pageUrl
}
