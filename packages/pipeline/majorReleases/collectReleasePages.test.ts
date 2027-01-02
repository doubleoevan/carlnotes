import { afterEach, expect, spyOn, test } from "bun:test"
import { toUtcDay } from "@carlnotes/contracts/time"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as timeLimitedSignal from "@carlnotes/server/timeLimitedSignal"
import { collectReleasePages, type FindingPage } from "./collectReleasePages"
import {
	restoreRegistries,
	type StubMajorRelease,
	stubMajorReleases,
	toStubReleaseNotes,
	toStubReleaseUrl,
	toStubRepositoryName,
} from "./majorReleaseTestFixtures"
import * as readReleaseNotesModule from "./readReleaseNotes"

const NOW = new Date("2026-12-31T08:00:00Z")
const MAX_TOPIC_FINDINGS = 20

afterEach(() => {
	restoreConnectionPool()
	restoreRegistries()
})

type CollectStubPagesOptions = {
	findingPages?: FindingPage[]
	// the packages with a public Skill Topic
	skillPackageKeys?: string[]
	stubOptions?: Parameters<typeof stubMajorReleases>[1]
}

function collectStubPages(
	majorReleases: StubMajorRelease[],
	{ findingPages = [], skillPackageKeys = [], stubOptions }: CollectStubPagesOptions = {},
): ReturnType<typeof collectReleasePages> {
	stubConnectionPool(() => skillPackageKeys.map((packageKey) => [packageKey, "public"]))
	stubMajorReleases(majorReleases, stubOptions)
	return collectReleasePages({ findingPages, maxTopicFindings: MAX_TOPIC_FINDINGS, now: NOW })
}

// npm packages in the order of their use. each package is a day older than the package before it
function toNpmReleases(packageCount: number, newestDay = "2026-12-01"): StubMajorRelease[] {
	return Array.from({ length: packageCount }, (_, i) => ({
		packageRegistry: "npm",
		packageName: `kettle-${i + 1}`,
		repositoryCount: 200 - i,
		publishedAt: toUtcDay(new Date(Date.parse(newestDay) - i * 86_400_000)),
	}))
}

// the page that a Finding has from the last Scan
function toFindingPage({
	packageKey,
	packageName,
	findingPageFields = {},
}: {
	packageKey: string
	packageName: string
	findingPageFields?: Partial<FindingPage>
}): FindingPage {
	return {
		url: toStubReleaseUrl({ repositoryName: toStubRepositoryName(packageName), tagName: "v2.0.0" }),
		title: `${packageName} 2.0.0`,
		packageKey,
		packageVersion: "2.0.0",
		relevanceScore: 0.7,
		releaseNotesText: null,
		isExemptFinding: false,
		...findingPageFields,
	}
}

function toPageTitles(releasePages: { title: string }[]): string[] {
	return releasePages.map(({ title }) => title)
}

test("the list has a page for each place and ten more, and no further notes are read", async () => {
	const readNotesSpy = spyOn(readReleaseNotesModule, "readReleaseNotes")
	const { releasePages, unreadRegistries } = await collectStubPages(toNpmReleases(35))
	expect(toPageTitles(releasePages)).toEqual(Array.from({ length: 30 }, (_, i) => `kettle-${i + 1} 2.0.0`))
	expect(readNotesSpy).toHaveBeenCalledTimes(30)
	expect(unreadRegistries).toEqual([])
	expect(releasePages[0]).toEqual({
		url: "https://github.com/acme/kettle-1/releases/tag/v2.0.0",
		title: "kettle-1 2.0.0",
		packageKey: "kettle-1",
		packageVersion: "2.0.0",
		relevanceScore: expect.any(Number),
		releaseNotesText: toStubReleaseNotes("kettle-1"),
	})
})

test("a package that gets its Skill leaves its place to the next package", async () => {
	const { releasePages } = await collectStubPages(toNpmReleases(35), { skillPackageKeys: ["kettle-3"] })
	expect(releasePages).toHaveLength(30)
	expect(toPageTitles(releasePages)).not.toContain("kettle-3 2.0.0")
	expect(toPageTitles(releasePages)).toContain("kettle-31 2.0.0")

	// a folder in the repository of the Skills counts for a package that never had a Skill Topic
	const { releasePages: pagesWithSkillFolder } = await collectStubPages(toNpmReleases(35), {
		stubOptions: { skillFolderNames: ["kettle-4"] },
	})
	expect(toPageTitles(pagesWithSkillFolder)).not.toContain("kettle-4 2.0.0")
})

test("releases of the year before fill the places that the last year leaves free", async () => {
	const readReleaseNotesSpy = spyOn(readReleaseNotesModule, "readReleaseNotes")
	const recentReleases = toNpmReleases(14)
	const olderReleases = toNpmReleases(26, "2025-10-01").slice(14)
	const { releasePages } = await collectStubPages([...recentReleases, ...olderReleases])
	expect(toPageTitles(releasePages)).toHaveLength(26)

	// the notes of the last year's packages are read only once
	expect(readReleaseNotesSpy.mock.calls.map(([{ packageKey }]) => packageKey)).toHaveLength(26)

	// a full list has no release from before the last year
	const fullYearPageCollection = await collectStubPages([
		...toNpmReleases(20),
		...toNpmReleases(26, "2025-10-01").slice(20),
	])
	expect(toPageTitles(fullYearPageCollection.releasePages)).toEqual(
		Array.from({ length: 20 }, (_, index) => `kettle-${index + 1} 2.0.0`),
	)
})

test("a list with fewer releases than places has nothing from before the last two years", async () => {
	const { releasePages } = await collectStubPages([
		...toNpmReleases(5),
		{ packageRegistry: "npm", packageName: "teapot", repositoryCount: 150, publishedAt: "2024-12-01" },
	])
	expect(releasePages).toHaveLength(5)
	expect(toPageTitles(releasePages)).not.toContain("teapot 2.0.0")
})

// fail every request whose url begins with the text
function failRequests(urlStart: string): Parameters<typeof stubMajorReleases>[1] {
	return {
		toFailureResponse: (url) => (url.startsWith(urlStart) ? new Response("Unavailable", { status: 503 }) : undefined),
	}
}

test("a registry that is down keeps its pages, and the other registries are read", async () => {
	const errorSpy = spyOn(console, "error").mockImplementation(() => {})
	const warnSpy = spyOn(console, "warn").mockImplementation(() => {})
	const pypiReleases: StubMajorRelease[] = ["teapot", "saucer", "spoon", "tray"].map((packageName, i) => ({
		packageRegistry: "pypi",
		packageName,
		repositoryCount: 90 - i,
	}))
	const { releasePages, unreadRegistries } = await collectStubPages([...toNpmReleases(2), ...pypiReleases], {
		findingPages: [
			toFindingPage({ packageKey: "pypi:tray", packageName: "tray" }),
			toFindingPage({ packageKey: "pypi:saucer", packageName: "saucer", findingPageFields: { isExemptFinding: true } }),
			toFindingPage({ packageKey: "pypi:spoon", packageName: "spoon" }),
		],
		skillPackageKeys: ["pypi:spoon"],
		stubOptions: failRequests("https://pypi.org/"),
	})
	expect(unreadRegistries).toEqual(["pypi"])

	// a rated Finding takes no place, and the Finding of a package with a Skill takes none
	expect(toPageTitles(releasePages).toSorted()).toEqual(["kettle-1 2.0.0", "kettle-2 2.0.0", "tray 2.0.0"])
	expect(releasePages).toContainEqual(
		expect.objectContaining({ title: "tray 2.0.0", relevanceScore: 0.7, releaseNotesText: null }),
	)

	// the third failure in a row ends the reads of the registry
	expect(warnSpy).toHaveBeenCalledTimes(2)
	expect(errorSpy).toHaveBeenCalledTimes(1)
})

test("a registry that takes longer than ten minutes keeps its pages, and the other registries are read", async () => {
	spyOn(console, "error").mockImplementation(() => {})
	const toTimedOutSignal = (timeLimitMs: number, signal?: AbortSignal): AbortSignal =>
		// npm is the first registry
		timeLimitMs === 600_000 &&
		signalSpy.mock.calls.filter(([earlierTimeLimitMs]) => earlierTimeLimitMs === timeLimitMs).length === 1
			? AbortSignal.abort(new Error("ten minutes are over"))
			: (signal ?? new AbortController().signal)
	const signalSpy = spyOn(timeLimitedSignal, "toTimeLimitedSignal").mockImplementation(toTimedOutSignal)
	const { releasePages, unreadRegistries } = await collectStubPages(
		[...toNpmReleases(2), { packageRegistry: "pypi", packageName: "teapot", repositoryCount: 90 }],
		{ findingPages: [toFindingPage({ packageKey: "kettle-1", packageName: "kettle-1" })] },
	)
	expect(unreadRegistries).toEqual(["npm"])
	expect(toPageTitles(releasePages).toSorted()).toEqual(["kettle-1 2.0.0", "teapot 2.0.0"])
})

test("a listed package that can't be read keeps its page, and a new package waits for the next Scan", async () => {
	spyOn(console, "warn").mockImplementation(() => {})
	const { releasePages, unreadRegistries } = await collectStubPages(toNpmReleases(3), {
		findingPages: [toFindingPage({ packageKey: "kettle-2", packageName: "kettle-2" })],
		stubOptions: failRequests("https://registry.npmjs.org/kettle-2"),
	})
	expect(toPageTitles(releasePages).toSorted()).toEqual(["kettle-1 2.0.0", "kettle-2 2.0.0", "kettle-3 2.0.0"])
	expect(unreadRegistries).toEqual(["npm"])

	// a package without an earlier page takes no place
	const firstScanPageCollection = await collectStubPages(toNpmReleases(3), {
		stubOptions: failRequests("https://registry.npmjs.org/kettle-2"),
	})
	expect(toPageTitles(firstScanPageCollection.releasePages)).toEqual(["kettle-1 2.0.0", "kettle-3 2.0.0"])
	expect(firstScanPageCollection.unreadRegistries).toEqual([])
})

test("a listed package whose notes can't be read keeps its page", async () => {
	spyOn(console, "warn").mockImplementation(() => {})
	const linkedPageUrl = "https://kettle.example/blog/version-2"
	const npmReleases = toNpmReleases(3).map((stubMajorRelease, i) =>
		i === 1 ? { ...stubMajorRelease, releaseNotesText: `Read ${linkedPageUrl}` } : stubMajorRelease,
	)
	const { releasePages, unreadRegistries } = await collectStubPages(npmReleases, {
		findingPages: [
			toFindingPage({
				packageKey: "kettle-2",
				packageName: "kettle-2",
				findingPageFields: { url: linkedPageUrl, relevanceScore: 0.71 },
			}),
		],
		stubOptions: failRequests(linkedPageUrl),
	})
	expect(releasePages.find(({ packageKey }) => packageKey === "kettle-2")).toMatchObject({
		url: linkedPageUrl,
		relevanceScore: 0.71,
		releaseNotesText: null,
	})
	expect(unreadRegistries).toEqual(["npm"])
})

test("without the sizes, the Skills or any registry there is no list", async () => {
	spyOn(console, "error").mockImplementation(() => {})
	spyOn(console, "warn").mockImplementation(() => {})
	await expect(collectStubPages(toNpmReleases(2), { stubOptions: { registrySizes: null } })).rejects.toThrow()
	await expect(collectStubPages(toNpmReleases(2), { stubOptions: { skillFolderNames: null } })).rejects.toThrow("503")
	await expect(collectStubPages(toNpmReleases(2), { stubOptions: { skillFolderNames: [] } })).rejects.toThrow(
		"no Skill",
	)
	await expect(
		collectStubPages(toNpmReleases(5), { stubOptions: failRequests("https://registry.npmjs.org/") }),
	).rejects.toThrow("No package registry returned a new major version")
})

test("one address explains the packages of one family alone", async () => {
	// two packages of two repositories link the same page, and their versions come out months apart
	const sharedPageUrl = "https://kettle.example/migrate"
	const releaseNotesText = `Read ${sharedPageUrl}`
	const { releasePages } = await collectStubPages(
		[
			{ packageRegistry: "npm", packageName: "kettle", repositoryCount: 200, releaseNotesText },
			{
				packageRegistry: "npm",
				packageName: "teapot",
				repositoryCount: 199,
				releaseNotesText,
				publishedAt: "2026-05-01",
			},
		],
		{
			stubOptions: {
				publicPagesByUrl: {
					[sharedPageUrl]: () =>
						new Response(toStubReleaseNotes("kettle"), { headers: { "Content-Type": "text/plain" } }),
				},
			},
		},
	)
	expect(releasePages.map(({ packageKey, url }) => [packageKey, url])).toEqual([["kettle", sharedPageUrl]])
})

test("the helper of a package with a Skill needs notes that name the helper", async () => {
	const repositoryName = "acme/kettle"
	const helperRelease: StubMajorRelease = {
		packageRegistry: "npm",
		packageName: "@acme/lid",
		repositoryCount: 150,
		repositoryName,
	}
	const toReleasesWithNotes = (releaseNotesText: string): StubMajorRelease[] => [
		{ packageRegistry: "npm", packageName: "kettle", repositoryCount: 200, repositoryName, releaseNotesText },
		{ ...helperRelease, releaseNotesText },
	]

	// the notes are about the kettle alone
	const collectOptions = { skillPackageKeys: ["kettle"] }
	expect(
		(await collectStubPages(toReleasesWithNotes(toStubReleaseNotes("kettle")), collectOptions)).releasePages,
	).toEqual([])
	const { releasePages } = await collectStubPages(
		toReleasesWithNotes(`${toStubReleaseNotes("kettle")} @acme/lid closes by itself.`),
		collectOptions,
	)
	expect(toPageTitles(releasePages)).toEqual(["@acme/lid 2.0.0"])
})
