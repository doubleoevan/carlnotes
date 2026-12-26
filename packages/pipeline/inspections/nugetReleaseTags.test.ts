// check which release tags of a repository count for one NuGet package
import { expect, test } from "bun:test"
import { readNugetReleaseTags } from "./nugetReleaseTags"
import type { RepositoryReader, RepositoryRelease } from "./repositoryReader"

const AS_OF = new Date("2026-06-01T00:00:00Z")

const toRelease = (tagName: string, releaseFields: Partial<RepositoryRelease> = {}): RepositoryRelease => ({
	tagName,
	name: null,
	publishedAt: "2026-05-01T00:00:00Z",
	body: "- Add a timer",
	...releaseFields,
})
const toCommit = (commitSeed: string): string => new Bun.CryptoHasher("sha1").update(commitSeed).digest("hex")

type ReadTagsOptions = {
	packageName?: string
	repositoryName?: string
	tagNames?: string[]
	releases?: RepositoryRelease[]
	listedVersions: string[]
	earliestInstalledVersion?: string
	// the commit of each tag and of each version. a tag without one is missing in the repository
	commitByTag?: Record<string, string>
	commitByVersion?: Record<string, string>
	failedTag?: string
}

// read the tags of acme's repository, and list the tags that were asked for
async function readTags({
	packageName = "Kettle.Core",
	repositoryName = "samovar",
	tagNames = [],
	releases: repositoryReleases = tagNames.map((tagName) => toRelease(tagName)),
	commitByTag = {},
	commitByVersion = {},
	failedTag,
	...otherOptions
}: ReadTagsOptions): Promise<{ versions: Record<string, string>; requestedTags: string[]; hasFailedRead: boolean }> {
	// GitHub's reply to a tag, or its failure
	const requestedTags: string[] = []
	const readTagCommit = async (_repository: unknown, tagName: string): Promise<string | undefined> => {
		requestedTags.push(tagName)
		if (tagName === failedTag) {
			throw new Error("GitHub returned 503")
		}
		return commitByTag[tagName]
	}

	// one installed version, and a stand-in for the commit of each release
	const { versionByTagName, hasFailedRead } = await readNugetReleaseTags({
		reader: { readTagCommit } as Partial<RepositoryReader> as RepositoryReader,
		repository: { githubOwner: "acme", githubName: repositoryName },
		packageName,
		releases: repositoryReleases,
		tagCommitCache: new Map(),
		readReleaseCommit: async (releaseVersion) => commitByVersion[releaseVersion],
		asOf: AS_OF,
		earliestInstalledVersion: "1.0.0",
		...otherOptions,
	})
	return { versions: Object.fromEntries(versionByTagName), requestedTags, hasFailedRead }
}

test("a tag with the package's own name and a version needs no commit", async () => {
	const tagNames = [
		"Kettle.Core/v5.0.0",
		"kettle.core-4.0.0",
		"Kettle.Core_3.0.0",
		"Kettle.Core@2.1.0",
		"Kettle.Core.2.2.0",
		"Kettle.Core.Email/v4.0.0",
		"Kettle/v3.0.0",
		"v2.0.0",
	]

	// `v2.0.0` is at the commit of release 2.0.0. the tag does not count, because other tags name the package
	const { versions: versionsByTag, requestedTags } = await readTags({
		tagNames,
		listedVersions: ["2.0.0", "2.1.0", "2.2.0", "3.0.0", "4.0.0", "5.0.0"],
		commitByTag: { "v2.0.0": toCommit("2") },
		commitByVersion: { "2.0.0": toCommit("2") },
	})
	expect(versionsByTag).toEqual({
		"Kettle.Core/v5.0.0": "5.0.0",
		"kettle.core-4.0.0": "4.0.0",
		"Kettle.Core_3.0.0": "3.0.0",
		"Kettle.Core@2.1.0": "2.1.0",
		"Kettle.Core.2.2.0": "2.2.0",
	})
	expect(requestedTags).toEqual([])
})

test("a plain tag counts in a repository that is named after the package", async () => {
	// serilog/serilog-aspnetcore has Serilog.AspNetCore, and ardalis/Result has Ardalis.Result
	const tagNames = ["v2.0.0", "3.0", "other-3.0.0"]
	const listedVersions = ["2.0.0", "3.0.0"]
	for (const [packageName, repositoryName] of [
		["Kettle.Core", "kettle-core"],
		["Acme.Kettle", "Kettle"],
	]) {
		const { versions: versionsByTag, requestedTags } = await readTags({
			packageName,
			repositoryName,
			tagNames,
			listedVersions,
		})
		expect(versionsByTag).toEqual({ "v2.0.0": "2.0.0", "3.0": "3.0.0" })
		expect(requestedTags).toEqual([])
	}
})

test("any other tag counts only if it stands at the commit that the version was built from", async () => {
	const { versions: versionsByTag, requestedTags } = await readTags({
		tagNames: ["v4.0.0", "v4.0.0-rc.1", "core-3.0.0", "v2.0.0", "v1.0.0", "v9.0.0"],
		listedVersions: ["1.0.0", "2.0.0", "3.0.0", "4.0.0-rc.1", "4.0.0"],
		commitByTag: {
			"v4.0.0": toCommit("4"),
			"v4.0.0-rc.1": toCommit("4-rc.1"),
			"core-3.0.0": toCommit("3"),
			"v2.0.0": toCommit("another build"),
		},
		commitByVersion: {
			"4.0.0": toCommit("4").toUpperCase(),
			"4.0.0-rc.1": toCommit("4-rc.1"),
			"3.0.0": toCommit("3"),
			"2.0.0": toCommit("2"),
			"1.0.0": toCommit("1"),
		},
	})
	expect(versionsByTag).toEqual({ "v4.0.0": "4.0.0", "core-3.0.0": "3.0.0" })

	// no tag of a prerelease, of the installed version or of another package's version is asked for
	expect(requestedTags).toEqual(["v4.0.0", "core-3.0.0", "v2.0.0"])
})

test("two tags of one version at one commit belong to two packages, so neither counts", async () => {
	const { versions: versionsByTag } = await readTags({
		tagNames: ["core-2.0.0", "email-2.0.0", "core-3.0.0"],
		listedVersions: ["2.0.0", "3.0.0"],
		commitByTag: { "core-2.0.0": toCommit("2"), "email-2.0.0": toCommit("2"), "core-3.0.0": toCommit("3") },
		commitByVersion: { "2.0.0": toCommit("2"), "3.0.0": toCommit("3") },
	})
	expect(versionsByTag).toEqual({ "core-3.0.0": "3.0.0" })
})

test("a tag that the repository no longer has and a version with no commit give no notes and no failure", async () => {
	const {
		versions: versionsByTag,
		requestedTags,
		hasFailedRead,
	} = await readTags({
		tagNames: ["v3.0.0", "v2.0.0"],
		listedVersions: ["2.0.0", "3.0.0"],
		commitByVersion: { "3.0.0": toCommit("3") },
	})
	expect(versionsByTag).toEqual({})
	expect(requestedTags).toEqual(["v3.0.0"])
	expect(hasFailedRead).toBe(false)
})

test("at most the 40 newest tags are compared, and a failed read ends the comparison", async () => {
	const listedVersions = Array.from({ length: 50 }, (_, versionIndex) => `${51 - versionIndex}.0.0`)
	const versionCommits = listedVersions.map((listedVersion): [string, string] => [
		listedVersion,
		toCommit(listedVersion),
	])
	const readOptions = {
		tagNames: listedVersions.map((listedVersion) => `v${listedVersion}`),
		listedVersions,
		commitByVersion: Object.fromEntries(versionCommits),
		commitByTag: Object.fromEntries(
			versionCommits.map(([builtVersion, versionCommit]) => [`v${builtVersion}`, versionCommit]),
		),
	}
	const { versions: versionsByTag, requestedTags } = await readTags(readOptions)
	expect(requestedTags).toHaveLength(40)
	expect(Object.values(versionsByTag)).toEqual(listedVersions.slice(0, 40))

	// the reads that already run end, and the later ones never start
	const failedRead = await readTags({ ...readOptions, failedTag: "v51.0.0" })
	expect(failedRead.hasFailedRead).toBe(true)
	expect(failedRead.requestedTags.length).toBeLessThan(40)
})

test("a release with no text, one after the Inspection and a package without an installed version give nothing", async () => {
	const { versions: versionsByTag } = await readTags({
		releases: [
			toRelease("Kettle.Core-3.0.0", { publishedAt: "2026-07-01T00:00:00Z" }),
			toRelease("Kettle.Core-2.0.0", { body: "  \n" }),
			toRelease("Kettle.Core-1.5.0", { publishedAt: null }),
		],
		listedVersions: ["1.5.0", "2.0.0", "3.0.0"],
	})
	expect(versionsByTag).toEqual({})

	// a package that takes another one's place needs no notes
	const { requestedTags } = await readTags({
		tagNames: ["v2.0.0"],
		listedVersions: ["2.0.0"],
		commitByVersion: { "2.0.0": toCommit("2") },
		earliestInstalledVersion: undefined,
	})
	expect(requestedTags).toEqual([])
})
