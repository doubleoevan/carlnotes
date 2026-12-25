// check what leaves the system for a private repository: the packages that nuget.org is asked about, and the feed
// addresses and credentials in a request, a Fix Prompt and a coverage reason
import { afterEach, expect, test } from "bun:test"
import { toDotnetBuildText, toFrameworkGroup } from "./dotnetPackageTestFixtures"
import { clearNugetRegistryReads } from "./nugetPackageEvidence"
import {
	JSON_LIST_URL,
	JSON_RELEASES,
	JSON_REPOSITORY,
	KITCHEN_PROJECT_PATH,
	RECIPES_FILE,
	RELEASE_FILES_URL,
	RELEASE_LISTS_URL,
	readDotnetPackageReport,
	restoreNuget,
	stubNuget,
	toNugetRequests,
} from "./nugetPackageTestFixtures"

afterEach(restoreNuget)

const UNCONFIRMED_VERSION_REASON =
	"Carl skipped the NuGet lookup because he couldn’t confirm this package version was public."
const JSON_REQUESTS = [JSON_LIST_URL, `${RELEASE_FILES_URL}newtonsoft.json/13.1.0/newtonsoft.json.nuspec`]

// every package below is on nuget.org at the version of the project. each release of Newtonsoft.Json needs a package
// that no project names
const nugetOptions = {
	releasesByPackageName: {
		"Newtonsoft.Json": JSON_RELEASES.map((jsonRelease) => ({
			...jsonRelease,
			frameworks: { "net6.0": { "Acme.Lid": "[1.0.0, )" } },
		})),
		"Acme.Kettle": [{ version: "2.0.0", publishedAt: "2026-01-01T00:00:00Z" }],
		"Acme.Pricing": [{ version: "1.4.0", publishedAt: "2026-01-01T00:00:00Z" }],
	},
	repositories: { "acme/kettle": JSON_REPOSITORY },
}

// a project with the packages given, each with its version
function toShopFiles(
	versionByPackageName: Record<string, string>,
	moreFiles: [string, string][] = [],
): Map<string, string> {
	const packageItems = Object.entries(versionByPackageName).map(
		([packageName, packageVersion]) => `<PackageReference Include="${packageName}" Version="${packageVersion}" />`,
	)
	const projectText = `${toFrameworkGroup("net8.0")}\n<ItemGroup>\n${packageItems.join("\n")}\n</ItemGroup>`
	return new Map([
		[KITCHEN_PROJECT_PATH, toDotnetBuildText(projectText)],
		["src/Kitchen/Recipes.cs", RECIPES_FILE],
		...moreFiles,
	])
}
const SHOP_PACKAGES = { "Newtonsoft.Json": "13.0.1", "Acme.Kettle": "2.0.0", "Acme.Pricing": "1.4.0" }
const readPrivateReport = (snapshotFiles = toShopFiles(SHOP_PACKAGES)): ReturnType<typeof readDotnetPackageReport> =>
	readDotnetPackageReport({ snapshotFiles, isPrivate: true })

test("a private repository asks nuget.org only about a package version that is on record as public", async () => {
	// with nothing on record no request leaves, not even one that would learn whether a package is public
	const firstStub = stubNuget(nugetOptions)
	const firstReport = await readPrivateReport()
	expect(firstStub.requestedUrls).toEqual([])
	expect(firstReport.packageChanges).toEqual([])
	expect(firstReport.packageCoverageGaps).toEqual(
		Object.keys(SHOP_PACKAGES).map((packageName) => ({
			packageName,
			packageCoverageReason: UNCONFIRMED_VERSION_REASON,
		})),
	)
	expect(firstReport.unfinishedSubjects).toEqual(["stackHealth"])

	// a public repository's read of one package puts that package on record
	await readDotnetPackageReport()
	expect(firstStub.requestedUrls[0]).toBe(JSON_LIST_URL)

	// the private repository now asks about that package and about no other
	const laterStub = stubNuget(nugetOptions)
	const laterReport = await readPrivateReport()
	expect(toNugetRequests(laterStub.requestedUrls)).toEqual(JSON_REQUESTS)
	expect(laterReport.packageChanges).toMatchObject([{ packageName: "Newtonsoft.Json", targetPackageVersion: "13.1.0" }])
	expect(laterReport.packageCoverageGaps.map(({ packageName }) => packageName)).toEqual(["Acme.Kettle", "Acme.Pricing"])
	expect(laterReport.unfinishedSubjects).toEqual([])
	expect(JSON.stringify(toNugetRequests(laterStub.requestedUrls))).not.toContain("acme")
})

test("a private repository asks nothing about a version that nuget.org never listed", async () => {
	stubNuget(nugetOptions)
	await readDotnetPackageReport()

	// the company builds a version of its own
	const laterStub = stubNuget(nugetOptions)
	const { packageCoverageGaps } = await readPrivateReport(toShopFiles({ "Newtonsoft.Json": "13.0.1-acme.2" }))
	expect(laterStub.requestedUrls).toEqual([])
	expect(packageCoverageGaps).toEqual([
		{ packageName: "Newtonsoft.Json", packageCoverageReason: UNCONFIRMED_VERSION_REASON },
	])
})

test("the record is checked right before each request", async () => {
	// put every package on record
	stubNuget(nugetOptions)
	await readDotnetPackageReport({ snapshotFiles: toShopFiles(SHOP_PACKAGES) })

	// the record of the later packages goes away while the first one is read
	const laterStub = stubNuget({
		...nugetOptions,
		toFailureResponse: (requestedUrl) => {
			if (requestedUrl === JSON_LIST_URL) {
				clearNugetRegistryReads()
			}
			return undefined
		},
	})
	const { packageCoverageGaps } = await readPrivateReport()
	expect(laterStub.requestedUrls).toContain(JSON_LIST_URL)
	expect(JSON.stringify(toNugetRequests(laterStub.requestedUrls))).not.toContain("acme")
	expect(packageCoverageGaps).toContainEqual({
		packageName: "Acme.Kettle",
		packageCoverageReason: UNCONFIRMED_VERSION_REASON,
	})
})

test("a private repository asks about a replacement only if that package is on record as public", async () => {
	const releasesByPackageName = {
		"Acme.Kettle": [
			{
				version: "2.0.0",
				publishedAt: "2024-01-01T00:00:00Z",
				deprecation: { reasons: ["Legacy"], alternatePackage: { id: "Acme.Samovar", range: "*" } },
			},
		],
	}
	const samovarReleases = [{ version: "3.0.0", publishedAt: "2026-01-01T00:00:00Z" }]
	const allReleases = { ...releasesByPackageName, "Acme.Samovar": samovarReleases }
	const snapshotFiles = toShopFiles({ "Acme.Kettle": "2.0.0" })

	// put the deprecated package on record with a public read of a nuget.org that does not list the replacement yet
	stubNuget({ releasesByPackageName })
	await readDotnetPackageReport({ snapshotFiles })

	// the private read withholds the replacement and keeps the review of the deprecated package
	const privateStub = stubNuget({ releasesByPackageName: allReleases })
	const privateReport = await readPrivateReport(snapshotFiles)
	expect(JSON.stringify(privateStub.requestedUrls)).not.toContain("samovar")
	expect(privateReport.packageCoverageGaps).toContainEqual({
		packageName: "Acme.Kettle",
		packageCoverageReason:
			"Carl skipped the NuGet lookup because he couldn’t confirm this replacement package was public.",
	})
	expect(privateReport.packageChanges).toMatchObject([{ packageChangeSummary: "Acme.Kettle 2.0.0 is deprecated." }])

	// once a public read returned the replacement, the private read asks about it too
	await readDotnetPackageReport({ snapshotFiles })
	const laterStub = stubNuget({ releasesByPackageName: allReleases })
	const laterReport = await readPrivateReport(snapshotFiles)
	expect(laterStub.requestedUrls).toContain(`${RELEASE_LISTS_URL}acme.samovar/index.json`)
	expect(laterReport.packageChanges).toMatchObject([{ packageChangeSummary: "Replace Acme.Kettle with Acme.Samovar" }])
})

test("no request and no text of a report holds a feed's address or a credential, and a mapped package is not looked up", async () => {
	// a company feed with a password serves the packages of the company
	const feedSettings = `<configuration>
	<packageSources>
		<add key="nuget.org" value="https://api.nuget.org/v3/index.json" />
		<add key="company" value="https://nuget.corp.example/v3/index.json" />
	</packageSources>
	<packageSourceCredentials>
		<company>
			<add key="Username" value="deploy" />
			<add key="ClearTextPassword" value="hunter2" />
		</company>
	</packageSourceCredentials>
	<packageSourceMapping>
		<packageSource key="nuget.org"><package pattern="*" /></packageSource>
		<packageSource key="company"><package pattern="Acme.*" /></packageSource>
	</packageSourceMapping>
</configuration>
`
	const snapshotFiles = toShopFiles(SHOP_PACKAGES, [["nuget.config", feedSettings]])

	// a public repository asks about the public package alone, and the private one about what that read recorded
	const publicStub = stubNuget(nugetOptions)
	const publicReport = await readDotnetPackageReport({ snapshotFiles })
	const privateStub = stubNuget(nugetOptions)
	const privateReport = await readPrivateReport(snapshotFiles)
	for (const { packageChanges, packageCoverageGaps } of [publicReport, privateReport]) {
		expect(packageChanges).toMatchObject([{ packageName: "Newtonsoft.Json" }])
		expect(packageCoverageGaps.map(({ packageName }) => packageName)).toEqual(["Acme.Kettle", "Acme.Pricing"])
	}

	// no request names another package or another server, and no header holds a credential for nuget.org
	for (const { requestedUrls, requestHeaders } of [publicStub, privateStub]) {
		expect(toNugetRequests(requestedUrls)).toEqual(JSON_REQUESTS)
		expect([...new Set(requestedUrls.map((requestedUrl) => new URL(requestedUrl).host))].toSorted()).toEqual([
			"api.github.com",
			"api.nuget.org",
		])
		const nugetHeaders = requestHeaders.filter((_, requestIndex) =>
			requestedUrls[requestIndex]?.includes("api.nuget.org"),
		)
		expect(nugetHeaders.map((sentHeaders) => [...sentHeaders.keys()])).toEqual([["user-agent"], ["user-agent"]])
	}

	// nothing that a reader or a coding agent is given names the feed or the credential
	const deliveredText = JSON.stringify([
		publicStub.requestedUrls,
		privateStub.requestedUrls,
		publicReport,
		privateReport,
	])
	expect(deliveredText).not.toMatch(/corp\.example|hunter2|deploy/)
})
