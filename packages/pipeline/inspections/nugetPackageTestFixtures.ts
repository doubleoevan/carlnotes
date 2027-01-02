// a stub of nuget.org that returns the documents recorded from it and the packages that a test adds, and the .NET
// project that the Tech Stack tests share
import { mock, spyOn } from "bun:test"
import recording from "../fixtures/nuget-recording.json"
import { toDotnetBuildText, toFrameworkGroup } from "./dotnetPackageTestFixtures"
import { clearNugetRegistryReads } from "./nugetPackageEvidence"
import { type PackageRegistryStub, type StubRepository, stubPackageRegistry } from "./packageRegistryTestFixtures"
import { readPackageReport } from "./packageReportTestFixtures"

/**
 * The start of the addresses of a package's release list and of the files of a release.
 */
export const RELEASE_LISTS_URL = "https://api.nuget.org/v3/registration5-gz-semver2/"
export const RELEASE_FILES_URL = "https://api.nuget.org/v3-flatcontainer/"

/**
 * The address of the release list of Newtonsoft.Json.
 */
export const JSON_LIST_URL = `${RELEASE_LISTS_URL}newtonsoft.json/index.json`

/**
 * A release that a test adds to nuget.org.
 */
export type StubNugetRelease = {
	version: string
	// a release without a time is unlisted
	publishedAt?: string
	// the packages that the release needs, with their ranges, for each target framework
	frameworks?: Record<string, Record<string, string>>
	deprecation?: { reasons?: string[]; message?: string; alternatePackage?: { id: string; range?: string } }
	// what the release says about itself. each release comes from acme/kettle unless a test names another address
	repositoryUrl?: string | null
	commit?: string
	projectUrl?: string
	releaseNotes?: string
}

/**
 * Returns nuget.org's list of a package with the releases given. The oldest release comes first.
 */
export function toNugetReleaseList(packageName: string, stubReleases: StubNugetRelease[]): Record<string, unknown> {
	const listUrl = `${RELEASE_LISTS_URL}${packageName.toLowerCase()}/index.json`
	const [lowestVersion, highestVersion] = [stubReleases[0]?.version ?? "", stubReleases.at(-1)?.version ?? ""]
	return {
		"@id": listUrl,
		count: 1,
		items: [
			{
				"@id": `${listUrl}#page/${lowestVersion}/${highestVersion}`,
				count: stubReleases.length,
				lower: lowestVersion,
				upper: highestVersion,
				items: stubReleases.map((stubRelease) => toReleaseEntry(packageName, stubRelease)),
			},
		],
	}
}

// one entry of a list or of a separate page
function toReleaseEntry(
	packageName: string,
	{
		version: packageVersion,
		publishedAt,
		frameworks: packagesByFramework = {},
		deprecation: nugetDeprecation,
	}: StubNugetRelease,
): Record<string, unknown> {
	const dependencyGroups = Object.entries(packagesByFramework).map(([targetFramework, neededPackages]) => ({
		targetFramework,
		dependencies: Object.entries(neededPackages).map(([packageName, versionRange]) => ({
			id: packageName,
			range: versionRange,
		})),
	}))
	return {
		catalogEntry: {
			id: packageName,
			version: packageVersion,
			listed: !!publishedAt,
			published: publishedAt ?? "1900-01-01T00:00:00+00:00",
			dependencyGroups,
			...(nugetDeprecation ? { deprecation: { reasons: ["Other"], ...nugetDeprecation } } : {}),
		},
	}
}

/**
 * Returns the nuspec file of a release.
 */
export function toNugetSpecificationText(
	packageName: string,
	{
		version: packageVersion,
		repositoryUrl = "https://github.com/acme/kettle",
		commit: sourceCommit,
		projectUrl,
		releaseNotes,
	}: StubNugetRelease,
): string {
	const commitAttribute = sourceCommit ? ` commit="${sourceCommit}"` : ""
	const metadataElements = [
		`<id>${packageName}</id>`,
		`<version>${packageVersion}</version>`,
		repositoryUrl ? `<repository type="git" url="${repositoryUrl}"${commitAttribute} />` : "",
		projectUrl ? `<projectUrl>${projectUrl}</projectUrl>` : "",
		releaseNotes ? `<releaseNotes>${Bun.escapeHTML(releaseNotes)}</releaseNotes>` : "",
	]
	return `<?xml version="1.0" encoding="utf-8"?><package><metadata>${metadataElements.join("")}</metadata></package>`
}

type StubNuget = {
	// packages beside the recorded ones, by name. each one's oldest release comes first
	releasesByPackageName?: Record<string, StubNugetRelease[]>
	repositories?: Record<string, StubRepository>
	// the response of a request that fails, by the request's url and how many times that url was requested
	toFailureResponse?: (requestUrl: string, requestCount: number) => Response | undefined
}

// the stub that runs now. the next stub or the end of the test restores the real fetch
let activeStub: PackageRegistryStub | undefined

/**
 * Starts the stub in place of an earlier stub of the same test. No wait takes time.
 */
export function stubNuget({
	releasesByPackageName = {},
	repositories: stubRepositories = { "acme/kettle": {} },
	toFailureResponse,
}: StubNuget = {}): PackageRegistryStub {
	activeStub?.restoreFetch()
	spyOn(Bun, "sleep").mockImplementation(async () => {})

	// the recorded documents and the documents that the test adds
	const documentsByPath: Record<string, unknown> = { ...recording }
	for (const [packageName, stubReleases] of Object.entries(releasesByPackageName)) {
		const fileName = packageName.toLowerCase()
		documentsByPath[`v3/registration5-gz-semver2/${fileName}/index.json`] = toNugetReleaseList(
			packageName,
			stubReleases,
		)
		for (const stubRelease of stubReleases) {
			const filePath = `v3-flatcontainer/${fileName}/${stubRelease.version.toLowerCase()}/${fileName}.nuspec`
			documentsByPath[filePath] = toNugetSpecificationText(packageName, stubRelease)
		}
	}
	activeStub = stubPackageRegistry({
		registryHost: "api.nuget.org",
		toRegistryResponse: (requestPath) => {
			const stubDocument = documentsByPath[requestPath]
			if (stubDocument === undefined) {
				return new Response("<Error><Code>BlobNotFound</Code></Error>", { status: 404 })
			}
			return typeof stubDocument === "string" ? new Response(stubDocument) : Response.json(stubDocument)
		},
		repositories: stubRepositories,
		toFailureResponse,
	})
	return activeStub
}

/**
 * Starts the stub with the package Acme.Kettle, whose list has 40 separate pages of one release each: 0.0.0 to 39.0.0.
 */
export function stubLongReleaseList(): PackageRegistryStub {
	const releasePages = Array.from({ length: 40 }, (_, pageIndex) => ({
		"@id": `${RELEASE_LISTS_URL}acme.kettle/page/${pageIndex}.0.0/${pageIndex}.9.0.json`,
		lower: `${pageIndex}.0.0`,
		upper: `${pageIndex}.9.0`,
	}))

	// the list names its pages, and each page holds its release
	return stubNuget({
		toFailureResponse: (requestedUrl) => {
			const releasePage = releasePages.find((possiblePage) => possiblePage["@id"] === requestedUrl)
			if (releasePage) {
				const stubRelease = { version: releasePage.lower, publishedAt: "2026-01-01T00:00:00Z" }
				return Response.json({ ...releasePage, items: [toReleaseEntry("Acme.Kettle", stubRelease)] })
			}
			return requestedUrl.endsWith("/acme.kettle/index.json") ? Response.json({ items: releasePages }) : undefined
		},
	})
}

/**
 * Restores the real fetch and wait after a test, and forgets every version that the test proved public.
 */
export function restoreNuget(): void {
	activeStub?.restoreFetch()
	activeStub = undefined
	mock.restore()
	clearNugetRegistryReads()
}

/**
 * Lists the requests that went to nuget.org.
 */
export function toNugetRequests(requestedUrls: string[]): string[] {
	return requestedUrls.filter((requestedUrl) => requestedUrl.startsWith("https://api.nuget.org/"))
}

// the shared project. it declares the package on line 3 of its project file and calls it on line 7 of its class
export const KITCHEN_PROJECT_PATH = "src/Kitchen/Kitchen.csproj"
export const KITCHEN_PROJECT = toDotnetBuildText(
	`${toFrameworkGroup("net8.0")}\n<ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.1" /></ItemGroup>`,
)
export const RECIPES_FILE = `using Newtonsoft.Json;

namespace Kitchen;

public class Recipes
{
	public string Write(object recipe) => JsonConvert.SerializeObject(recipe);
}
`

// the releases that nuget.org and GitHub list for the package. the newest one adds to the called method
export const JSON_RELEASES: StubNugetRelease[] = [
	{ version: "13.0.1", publishedAt: "2025-01-01T00:00:00Z", frameworks: { "net6.0": {} } },
	{ version: "13.1.0", publishedAt: "2026-06-01T00:00:00Z", frameworks: { "net6.0": {} } },
]
export const JSON_REPOSITORY: StubRepository = {
	releases: [
		{
			tagName: "Newtonsoft.Json-13.1.0",
			publishedAt: "2026-06-01T00:00:00Z",
			body: "- Add a depth limit to `JsonConvert.SerializeObject`",
		},
		{ tagName: "Newtonsoft.Json-13.0.1", publishedAt: "2025-01-01T00:00:00Z", body: "- Fix a header" },
	],
}

type PackageReportOptions = Parameters<typeof readPackageReport>[0]

/**
 * Runs Tech Stack over the shared project, or over the files that a test gives, as of a day after every release.
 */
export function readDotnetPackageReport({
	snapshotFiles = new Map([
		[KITCHEN_PROJECT_PATH, KITCHEN_PROJECT],
		["src/Kitchen/Recipes.cs", RECIPES_FILE],
	]),
	...packageChangeRead
}: Partial<PackageReportOptions> = {}): ReturnType<typeof readPackageReport> {
	return readPackageReport({ snapshotFiles, asOf: new Date("2026-12-01T00:00:00Z"), ...packageChangeRead })
}
