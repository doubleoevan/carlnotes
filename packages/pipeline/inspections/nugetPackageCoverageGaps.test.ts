// check the gaps that a nuget.org outage, a missing package, an unexpected reply and a missing version leave in a report
import { afterEach, expect, test } from "bun:test"
import { toDotnetBuildText, toFrameworkGroup } from "./dotnetPackageTestFixtures"
import { toInspectionReportCard } from "./inspectionReportCard"
import {
	JSON_LIST_URL,
	JSON_RELEASES,
	JSON_REPOSITORY,
	KITCHEN_PROJECT_PATH,
	RECIPES_FILE,
	readDotnetPackageReport,
	restoreNuget,
	stubNuget,
	toNugetRequests,
} from "./nugetPackageTestFixtures"
import { files as npmFiles } from "./packageChangeTestFixtures"

afterEach(restoreNuget)

const OUTAGE_REASON = "Couldn’t read the package metadata from NuGet."

// a project with Newtonsoft.Json and the packages given
function toShopFiles(packageNames: string[], packageVersion = "1.0.0"): Map<string, string> {
	const packageItems = packageNames.map(
		(packageName) => `<PackageReference Include="${packageName}" Version="${packageVersion}" />`,
	)
	const packageList = ['<PackageReference Include="Newtonsoft.Json" Version="13.0.1" />', ...packageItems].join("\n")
	return new Map([
		[
			KITCHEN_PROJECT_PATH,
			toDotnetBuildText(`${toFrameworkGroup("net8.0")}\n<ItemGroup>\n${packageList}\n</ItemGroup>`),
		],
		["src/Kitchen/Recipes.cs", RECIPES_FILE],
	])
}

const nugetOptions = {
	releasesByPackageName: {
		"Newtonsoft.Json": JSON_RELEASES,
		"Acme.Kettle": [{ version: "1.0.0", publishedAt: "2026-01-01T00:00:00Z" }],
	},
	repositories: { "acme/kettle": JSON_REPOSITORY },
}

test("a lookup that recovers leaves no gap", async () => {
	const { requestedUrls } = stubNuget({
		...nugetOptions,
		toFailureResponse: (requestedUrl, requestCount) =>
			requestedUrl.includes("nuget.org") && requestCount === 1
				? new Response("unavailable", { status: 503 })
				: undefined,
	})
	const { packageChanges, packageCoverageGaps } = await readDotnetPackageReport()
	expect(packageChanges).toMatchObject([{ packageName: "Newtonsoft.Json", targetPackageVersion: "13.1.0" }])
	expect(packageCoverageGaps).toEqual([])

	// the list and the file of the newest release each took one more try
	expect(toNugetRequests(requestedUrls)).toHaveLength(4)
})

test("an outage costs one package's retries, leaves one reason and still ends with a report", async () => {
	// nuget.org stays down past its retries, beside an npm package that has a change
	const { requestedUrls } = stubNuget({
		toFailureResponse: () => new Response("unavailable", { status: 503 }),
	})
	const {
		packageChanges,
		packageCoverageGaps,
		fixes: packageFixes,
		unfinishedSubjects,
	} = await readDotnetPackageReport({
		snapshotFiles: new Map([...npmFiles, ...toShopFiles(["Acme.Kettle", "Acme.Lid"])]),
		packageMetadata: [
			["package-lock.json", JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } })],
		],
	})

	// the npm package keeps its change and its Fix Prompt, and the report is graded on it
	expect(packageChanges.map(({ packageName }) => packageName)).toEqual(["pages"])
	expect(Object.keys(packageFixes)).toEqual([packageChanges[0]?.packageChangeActionId ?? ""])
	expect(unfinishedSubjects).toEqual([])

	// only the first package was asked about, five times, and every package has the one reason
	expect(requestedUrls).toEqual(Array.from({ length: 5 }, () => JSON_LIST_URL))
	expect(packageCoverageGaps).toEqual(
		["Newtonsoft.Json", "Acme.Kettle", "Acme.Lid"].map((packageName) => ({
			packageName,
			packageCoverageReason: OUTAGE_REASON,
		})),
	)
})

test("an outage that starts at a release's own file ends the lookups too", async () => {
	const { requestedUrls } = stubNuget({
		...nugetOptions,
		toFailureResponse: (requestedUrl) =>
			requestedUrl.endsWith(".nuspec") ? new Response("unavailable", { status: 503 }) : undefined,
	})
	const { packageChanges, packageCoverageGaps } = await readDotnetPackageReport({
		snapshotFiles: toShopFiles(["Acme.Kettle"]),
	})
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toEqual(
		["Newtonsoft.Json", "Acme.Kettle"].map((packageName) => ({ packageName, packageCoverageReason: OUTAGE_REASON })),
	)
	expect(requestedUrls).toHaveLength(6)
})

test("a repository of .NET alone publishes no numeric score after an outage", async () => {
	stubNuget({ toFailureResponse: () => new Response("unavailable", { status: 503 }) })
	const { packageChanges, packageCoverageGaps, unfinishedSubjects } = await readDotnetPackageReport()
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toEqual([{ packageName: "Newtonsoft.Json", packageCoverageReason: OUTAGE_REASON }])
	expect(unfinishedSubjects).toEqual(["stackHealth"])

	// the report card counts and grades nothing
	const reportCard = toInspectionReportCard({
		inspectionKind: "upgrades",
		findings: [],
		inspectedLineCount: 100,
		fixedCount: 0,
		unfinishedSubjects,
	})
	expect(reportCard).toMatchObject({ isPartial: true, score: null, subjects: [] })
})

test("a missing package and one in another shape each leave a gap of their own, with no retry", async () => {
	const { requestedUrls } = stubNuget({
		...nugetOptions,
		toFailureResponse: (requestedUrl) =>
			requestedUrl.includes("acme.lid") ? Response.json({ items: "none" }) : undefined,
	})
	const { packageChanges, packageCoverageGaps, unfinishedSubjects } = await readDotnetPackageReport({
		snapshotFiles: toShopFiles(["Acme.Mug", "Acme.Lid"]),
	})
	expect(packageChanges).toMatchObject([{ packageName: "Newtonsoft.Json" }])
	expect(packageCoverageGaps).toEqual([
		{ packageName: "Acme.Mug", packageCoverageReason: "NuGet did not list this package." },
		{ packageName: "Acme.Lid", packageCoverageReason: "Couldn’t parse the NuGet metadata." },
	])
	expect(unfinishedSubjects).toEqual([])

	// the listed package has two documents, and each of the others was asked for once
	expect(toNugetRequests(requestedUrls)).toHaveLength(4)
})

test("one limited package waits as long as nuget.org says and keeps its own gap, and the third in a row ends the lookups", async () => {
	const limitedNames = ["Acme.Cup", "Acme.Lid", "Acme.Mug", "Acme.Pan", "Acme.Pot", "Acme.Tin"]
	const { requestedUrls } = stubNuget({
		...nugetOptions,
		toFailureResponse: (requestedUrl) =>
			limitedNames.some((packageName) => requestedUrl.includes(packageName.toLowerCase()))
				? new Response("", { status: 429, headers: { "retry-after": "2" } })
				: undefined,
	})

	// a package that is still limited after its retries costs no other package
	const { packageChanges, packageCoverageGaps } = await readDotnetPackageReport({
		snapshotFiles: toShopFiles(["Acme.Cup", "Acme.Kettle"]),
	})
	const limitedReason = "NuGet limited requests for this package."
	expect(packageChanges).toMatchObject([{ packageName: "Newtonsoft.Json" }])
	expect(packageCoverageGaps).toEqual([{ packageName: "Acme.Cup", packageCoverageReason: limitedReason }])
	expect(Bun.sleep).toHaveBeenCalledWith(2_000)

	// a response ends a row of limited packages. after the third package of a row nobody asks about the next one
	const laterReport = await readDotnetPackageReport({
		snapshotFiles: toShopFiles(limitedNames.toSpliced(2, 0, "Acme.Kettle")),
	})
	expect(laterReport.packageCoverageGaps).toEqual(
		limitedNames.map((packageName, packageIndex) => ({
			packageName,
			packageCoverageReason: packageIndex < 4 ? limitedReason : OUTAGE_REASON,
		})),
	)
	expect(requestedUrls.some((requestedUrl) => requestedUrl.includes("acme.pot"))).toBe(true)
	expect(requestedUrls.some((requestedUrl) => requestedUrl.includes("acme.tin"))).toBe(false)
})

test("an installed version that nuget.org does not list has a gap and no change", async () => {
	stubNuget({
		releasesByPackageName: { "Newtonsoft.Json": JSON_RELEASES.slice(1) },
		repositories: { "acme/kettle": JSON_REPOSITORY },
	})
	const { packageChanges, packageCoverageGaps } = await readDotnetPackageReport()
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toContainEqual({
		packageName: "Newtonsoft.Json",
		packageCoverageReason: "The installed version 13.0.1 is missing from NuGet.",
	})
})
