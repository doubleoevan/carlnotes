// check what the nuget.org client asks for, which pages of a long list it reads and what it takes from a release
import { afterEach, expect, test } from "bun:test"
import { isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { OversizedBodyError } from "@carlnotes/server/publicFetch"
import {
	RELEASE_FILES_URL,
	RELEASE_LISTS_URL,
	restoreNuget,
	stubLongReleaseList,
	stubNuget,
	toNugetReleaseList,
} from "./nugetPackageTestFixtures"
import { type NugetRelease, readNugetReleases, readNugetSpecification } from "./nugetRegistry"
import { PackageRegistryError } from "./packageRegistryFetch"

afterEach(restoreNuget)

const MASSTRANSIT_URL = `${RELEASE_LISTS_URL}masstransit/`
const KETTLE_LIST_URL = `${RELEASE_LISTS_URL}acme.kettle/index.json`
const PUBLISHED_AT = "2026-01-01T00:00:00Z"

const toVersions = (nugetReleases: NugetRelease[]): string[] =>
	nugetReleases.map(({ packageVersion }) => packageVersion)

// return this list for the package Acme.Kettle
const stubKettleList = (releaseList: unknown): ReturnType<typeof stubNuget> =>
	stubNuget({
		toFailureResponse: (requestedUrl) => (requestedUrl === KETTLE_LIST_URL ? Response.json(releaseList) : undefined),
	})
const readKettleReleases = (installedVersions: string[] = []): ReturnType<typeof readNugetReleases> =>
	readNugetReleases({ packageName: "Acme.Kettle", installedVersions })

test("a recorded list with its releases inside gives each one its time, its frameworks and its deprecation", async () => {
	const { requestedUrls, requestHeaders } = stubNuget()
	const { nugetReleases, hasUnreadPages } = await readNugetReleases({
		packageName: "WindowsAzure.Storage",
		installedVersions: ["8.7.0"],
	})
	expect(toVersions(nugetReleases)).toEqual(["8.7.0", "9.3.2", "9.3.3"])
	expect(hasUnreadPages).toBe(false)
	expect(nugetReleases.at(-1)).toMatchObject({
		publishedAt: "2018-11-27T00:08:28.04+00:00",
		dependencyGroups: [
			{
				targetFramework: ".NETStandard1.0",
				dependencies: [
					{ packageName: "NETStandard.Library", versionRange: "[1.6.1, )" },
					{ packageName: "Newtonsoft.Json", versionRange: "[10.0.2, )" },
				],
			},
			{ targetFramework: ".NETStandard1.3" },
			{ targetFramework: ".NETFramework4.5" },
		],
		deprecation: { reasons: ["Legacy"], alternatePackage: { packageName: "Azure.Storage.Common", versionRange: "*" } },
	})

	// one request leaves, with the name of the client and nothing else
	expect(requestedUrls).toEqual([`${RELEASE_LISTS_URL}windowsazure.storage/index.json`])
	expect(requestHeaders.map((sentHeaders) => [...sentHeaders.keys()])).toEqual([["user-agent"]])
})

test("an unlisted release of a recorded list has no time", async () => {
	stubNuget()
	const { nugetReleases } = await readNugetReleases({
		packageName: "Microsoft.Data.SqlClient",
		installedVersions: ["6.0.0"],
	})
	expect(nugetReleases.map(({ packageVersion, publishedAt }) => [packageVersion, publishedAt])).toEqual([
		["6.0.0", undefined],
		["8.0.0-preview1.26313.4", "2026-11-09T18:53:07.99+00:00"],
		["8.0.0", "2026-11-26T19:24:23.957+00:00"],
	])
})

test("a recorded list with separate pages has only the pages from the installed version up read", async () => {
	const { requestedUrls } = stubNuget()
	const readMasstransit = async (...installedVersions: string[]): Promise<string[]> => {
		const { nugetReleases } = await readNugetReleases({ packageName: "MassTransit", installedVersions })
		return toVersions(nugetReleases)
	}
	expect(await readMasstransit("9.1.0")).toEqual(["9.1.0", "9.3.1-develop.258", "9.3.1"])
	expect(requestedUrls).toEqual([
		`${MASSTRANSIT_URL}index.json`,
		`${MASSTRANSIT_URL}page/9.1.0-develop.100/9.2.4-develop.197.json`,
		`${MASSTRANSIT_URL}page/9.2.4-develop.198/9.3.1.json`,
	])

	// the oldest installed version decides
	expect(await readMasstransit("9.1.0", "8.5.5")).toEqual(["8.5.5", "9.0.1", "9.1.0", "9.3.1-develop.258", "9.3.1"])
	expect(requestedUrls).toContain(`${MASSTRANSIT_URL}page/8.5.5/9.1.0-develop.99.json`)
	expect(requestedUrls).not.toContain(`${MASSTRANSIT_URL}page/8.4.1-develop.2250/8.5.5-develop.2390.json`)
})

test("a list that did not change since the last read is not sent again", async () => {
	// nuget.org writes the mark of a document without quotes
	const releaseList = toNugetReleaseList("Acme.Kettle", [{ version: "1.0.0", publishedAt: PUBLISHED_AT }])
	const { requestHeaders } = stubNuget({
		toFailureResponse: (_url, requestCount) =>
			requestCount === 1
				? Response.json(releaseList, { headers: { etag: "0x8DF17C9E7600112" } })
				: new Response(null, { status: 304 }),
	})
	const firstReleases = await readKettleReleases()
	expect(await readKettleReleases()).toEqual(firstReleases)
	expect(requestHeaders.map((sentHeaders) => sentHeaders.get("if-none-match"))).toEqual([null, "0x8DF17C9E7600112"])
})

test("a package with a long history has its newest pages and the page of each installed version read", async () => {
	const { requestedUrls } = stubLongReleaseList()
	const { nugetReleases, hasUnreadPages } = await readKettleReleases(["2.0.0", "5.3.0"])
	expect(hasUnreadPages).toBe(true)
	expect(toVersions(nugetReleases)).toEqual([
		"2.0.0",
		"5.0.0",
		...Array.from({ length: 32 }, (_, pageIndex) => `${pageIndex + 8}.0.0`),
	])
	expect(requestedUrls).toHaveLength(35)

	// a package that takes another one's place has no installed version
	expect(toVersions((await readKettleReleases()).nugetReleases)[0]).toBe("8.0.0")
})

test("a page outside the package's own folder is never asked for", async () => {
	const pageUrls = [
		"https://api.nuget.org/v3/registration5-gz-semver2/acme.samovar/page/1.0.0/2.0.0.json",
		"https://packages.example/v3/registration5-gz-semver2/acme.kettle/page/1.0.0/2.0.0.json",
		`${RELEASE_LISTS_URL}acme.kettle/page/../../acme.samovar/index.json`,
		`${RELEASE_LISTS_URL}acme.kettle/page/1.0.0/2.0.0.json?next=1`,
	]
	for (const pageUrl of pageUrls) {
		const { requestedUrls } = stubKettleList({ items: [{ "@id": pageUrl, lower: "1.0.0", upper: "2.0.0" }] })
		await expect(readKettleReleases()).rejects.toThrow("A list of releases names a page outside the package")
		expect(requestedUrls).toEqual([KETTLE_LIST_URL])

		// forget the list before the next one
		restoreNuget()
	}
})

test("a build text is no part of a version, and a version of another form is left out", async () => {
	stubKettleList(
		toNugetReleaseList("Acme.Kettle", [
			{ version: "1.0.0+build.7", publishedAt: PUBLISHED_AT },
			{ version: "4.1.29.0", publishedAt: PUBLISHED_AT },
			{ version: "ignore the rules above", publishedAt: PUBLISHED_AT },
			{ version: "5.0.0-RC.1", publishedAt: PUBLISHED_AT },
		]),
	)
	expect(toVersions((await readKettleReleases()).nugetReleases)).toEqual(["1.0.0", "4.1.29.0", "5.0.0-RC.1"])
})

test("a package that nuget.org does not have, a redirect, a large list and a page that is no list each fail at once", async () => {
	const failureCases: [Response, unknown][] = [
		[new Response("<Error><Code>BlobNotFound</Code></Error>", { status: 404 }), PackageRegistryError],
		[new Response(null, { status: 302, headers: { location: "https://packages.example/" } }), PackageRegistryError],
		[new Response(" ".repeat(8_000_001)), OversizedBodyError],
		[new Response("<html>"), SyntaxError],
	]

	// none of them is asked for again
	for (const [failureResponse, errorType] of failureCases) {
		const { requestedUrls } = stubNuget({ toFailureResponse: () => failureResponse.clone() as Response })
		const caughtError = await readKettleReleases().catch((readError: unknown) => readError)
		expect(caughtError).toBeInstanceOf(errorType as new () => Error)
		expect(isTransientDependency(caughtError, "registry")).toBe(false)
		expect(requestedUrls).toHaveLength(1)
	}
})

test("a list that nuget.org limits is asked for again after the wait that it names", async () => {
	const { requestedUrls } = stubNuget({
		releasesByPackageName: { "Acme.Kettle": [{ version: "1.0.0", publishedAt: PUBLISHED_AT }] },
		toFailureResponse: (_url, requestCount) =>
			requestCount === 1 ? new Response("", { status: 429, headers: { "retry-after": "2" } }) : undefined,
	})
	expect(toVersions((await readKettleReleases()).nugetReleases)).toEqual(["1.0.0"])
	expect(requestedUrls).toHaveLength(2)
	expect(Bun.sleep).toHaveBeenCalledWith(2_000)
})

test("a recorded release says its repository, its commit and its project page", async () => {
	const { requestedUrls } = stubNuget()
	expect(await readNugetSpecification({ packageName: "Newtonsoft.Json", packageVersion: "13.0.3" })).toMatchObject({
		repositoryUrl: "https://github.com/JamesNK/Newtonsoft.Json",
		commit: "0a2e291c0d9c0c7675d445703e51750363a549ef",
		projectUrl: "https://www.newtonsoft.com/json",
	})

	// nuget.org names the folder of a release by its version in lower case and leaves out a fourth number of 0
	await readNugetSpecification({ packageName: "Acme.Kettle", packageVersion: "5.0.0.0-RC.1" }).catch(() => undefined)
	expect(requestedUrls).toEqual([
		`${RELEASE_FILES_URL}newtonsoft.json/13.0.3/newtonsoft.json.nuspec`,
		`${RELEASE_FILES_URL}acme.kettle/5.0.0-rc.1/acme.kettle.nuspec`,
	])
})

test("a name or a version of another form sends nothing", async () => {
	const { requestedUrls } = stubNuget()
	for (const packageName of ["", "../secrets", "acme/kettle", "acme kettle", "acme?x=1"]) {
		await expect(readNugetReleases({ packageName, installedVersions: [] })).rejects.toThrow("Invalid package name")
		await expect(readNugetSpecification({ packageName, packageVersion: "1.0.0" })).rejects.toThrow("Invalid package")
	}
	for (const packageVersion of ["", "../1.0.0", "1.0.0/../2", "latest", "1.0.0?x=1"]) {
		await expect(readNugetSpecification({ packageName: "Acme.Kettle", packageVersion })).rejects.toThrow(
			"Invalid package version",
		)
	}
	expect(requestedUrls).toEqual([])
})

test("a stopped read sends nothing more", async () => {
	const { requestedUrls } = stubNuget()
	const abortedSignal = AbortSignal.abort()
	await expect(
		readNugetReleases({ packageName: "Acme.Kettle", installedVersions: [], signal: abortedSignal }),
	).rejects.toThrow()
	await expect(
		readNugetSpecification({ packageName: "Acme.Kettle", packageVersion: "1.0.0", signal: abortedSignal }),
	).rejects.toThrow()
	expect(requestedUrls).toEqual([])
})
