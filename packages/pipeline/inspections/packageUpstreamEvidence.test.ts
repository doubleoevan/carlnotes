// check which release tags name a crate's versions, and where the crate's changelog is read
import { expect, spyOn, test } from "bun:test"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader } from "./packageUpstreamEvidence"
import {
	AS_OF,
	createStubPackageReader,
	PUBLISHED_AT,
	type StubCrate,
	type StubPackageRepository,
	toVersionNotes,
} from "./packageUpstreamTestFixtures"
import { RepositoryReadError } from "./repositoryReader"
import { SHOP_REPOSITORY, SLOW_TOML_TABLE } from "./repositoryReaderTestFixtures"

const MANIFEST_COVERAGE_REASON = "Couldn’t read Cargo.toml at some of the release tags."

const toPackageManifest = (crateName: string, crateVersion: string): string =>
	`[package]\nname = "${crateName}"\nversion = "${crateVersion}"\n`

/**
 * Adds the upstream evidence of one crate from a stubbed repository. Returns the evidence and the files that were read.
 */
async function readCrateUpstream(
	stubRepository: StubPackageRepository,
	stubCrate: StubCrate,
): Promise<{ releaseEvidence: PackageReleaseEvidence; tagReads: string[] }> {
	const { readCrate, tagReads } = createStubPackageReader(stubRepository)
	return { releaseEvidence: await readCrate(stubCrate), tagReads }
}

test("a tag named for the crate counts in each of its four forms without a manifest", async () => {
	const { releaseEvidence } = await readCrateUpstream(
		{
			releaseTagNames: [
				"kettle-v1.3.0",
				"kettle-macros-v1.3.0",
				"kettle-1.2.0",
				"kettle_derive-1.2.0",
				"kettle/v1.1.0",
				"teapot/v1.1.0",
				"kettle@1.0.0",
				"teapot@1.0.0",
			],
			filesByTagName: {},
		},
		{ crateVersions: ["1.0.0", "1.1.0", "1.2.0", "1.3.0"] },
	)
	expect(toVersionNotes(releaseEvidence)).toEqual([
		["1.0.0", "Notes of kettle@1.0.0"],
		["1.1.0", "Notes of kettle/v1.1.0"],
		["1.2.0", "Notes of kettle-1.2.0"],
		["1.3.0", "Notes of kettle-v1.3.0"],
	])

	// a tag that the repository does not have is no failed read
	expect(releaseEvidence.incomplete).toBeUndefined()
})

test("a bare version tag counts if the root manifest at the tag names the crate and the version", async () => {
	const { releaseEvidence, tagReads } = await readCrateUpstream(
		{
			releaseTagNames: ["v1.3.0", "1.2.0", "v1.1.0", "v1.0.0"],
			filesByTagName: {
				"v1.3.0": { "Cargo.toml": toPackageManifest("kettle", "1.3.0") },
				"1.2.0": { "Cargo.toml": toPackageManifest("kettle", "1.2.0") },
				// the manifest at this tag names another version, so the tag is not the release of 1.1.0
				"v1.1.0": { "Cargo.toml": toPackageManifest("kettle", "1.0.9") },
				"v1.0.0": { "Cargo.toml": toPackageManifest("kettle", "1.0.0") },
			},
		},
		{ crateVersions: ["1.0.0", "1.1.0", "1.2.0", "1.3.0"] },
	)
	expect(toVersionNotes(releaseEvidence)).toEqual([
		["1.2.0", "Notes of 1.2.0"],
		["1.3.0", "Notes of v1.3.0"],
	])

	// only a release after the installed version has its manifest read
	expect(tagReads).toContain("v1.1.0:Cargo.toml")
	expect(tagReads).not.toContain("v1.0.0:Cargo.toml")
	expect(releaseEvidence.incomplete).toBeUndefined()
})

test("a bare version tag does not count if the root manifest names another crate", async () => {
	const teapotWorkspace = `${toPackageManifest("teapot", "1.3.0")}\n[workspace]\nmembers = ["kettle"]\n`
	const { releaseEvidence, tagReads } = await readCrateUpstream(
		{
			releaseTagNames: ["v1.3.0", "v1.2.0", "v1.1.0"],
			filesByTagName: {
				// the root package owns the bare tags even if a member folder holds the crate
				"v1.3.0": { "Cargo.toml": teapotWorkspace, "kettle/Cargo.toml": toPackageManifest("kettle", "1.3.0") },
				"v1.2.0": { "Cargo.toml": toPackageManifest("teapot", "1.2.0") },
				// a manifest that does not parse names no crate
				"v1.1.0": { "Cargo.toml": '[package\nname = "kettle"\nversion = "1.1.0"\n' },
			},
		},
		{ crateVersions: ["1.0.0", "1.1.0", "1.2.0", "1.3.0"] },
	)
	expect(releaseEvidence.changes).toEqual([])
	expect(tagReads).not.toContain("v1.3.0:kettle/Cargo.toml")
	expect(releaseEvidence.incomplete).toBeUndefined()
})

test("a bare version tag counts for a member of a virtual workspace at the tag's version", async () => {
	const stubRepository: StubPackageRepository = {
		releaseTagNames: ["v1.3.0", "v1.2.0"],
		filesByTagName: {
			"v1.3.0": {
				"Cargo.toml": '[workspace]\nmembers = ["../outside/*", "./crates/*"]\n',
				"crates/kettle/Cargo.toml": toPackageManifest("kettle", "1.3.0"),
				"crates/kettle-macros/Cargo.toml": toPackageManifest("kettle-macros", "0.9.0"),
				"CHANGELOG.md": "## 1.3.0\n\n- Notes of every crate\n",
			},
			// the member takes the workspace's version at this tag
			"v1.2.0": {
				"Cargo.toml": '[workspace]\nmembers = ["crates/kettle", "crates/kettle-macros"]\npackage.version = "1.2.0"\n',
				"crates/kettle/Cargo.toml": '[package]\nname = "kettle"\nversion.workspace = true\n',
				"crates/kettle-macros/Cargo.toml": toPackageManifest("kettle-macros", "0.8.0"),
			},
		},
	}
	const kettleRead = await readCrateUpstream(stubRepository, { crateVersions: ["1.0.0", "1.2.0", "1.3.0"] })
	expect(toVersionNotes(kettleRead.releaseEvidence)).toEqual([
		["1.2.0", "Notes of v1.2.0"],
		["1.3.0", "Notes of v1.3.0"],
	])

	// the changelog is read in the member's folder, and no path leaves the repository
	expect(kettleRead.tagReads).toContain("v1.3.0:crates/kettle/CHANGELOG.md")
	expect(kettleRead.tagReads).not.toContain("v1.3.0:CHANGELOG.md")
	expect(kettleRead.tagReads.filter((tagRead) => tagRead.includes(".."))).toEqual([])

	// the other member is at another version at each tag, so no bare tag names its releases
	const macrosCrate = { crateName: "kettle-macros", crateVersions: ["0.8.0", "1.2.0", "1.3.0"] }
	const macrosRead = await readCrateUpstream(stubRepository, macrosCrate)
	expect(macrosRead.releaseEvidence.changes).toEqual([])
	expect(macrosRead.tagReads).toContain("v1.3.0:crates/kettle-macros/Cargo.toml")
})

test("the changelog is read in the crate's folder at a tag that has no release", async () => {
	const kettleChangelog =
		"# Changelog\n\n## 1.3.0\n\n- Added `Kettle::boil()`\n\n## 1.2.0\n\n- Added `Kettle::pour()`\n"
	const { releaseEvidence, tagReads } = await readCrateUpstream(
		{
			releaseTagNames: [],
			filesByTagName: {
				// a tag with the crate's name places a member of a workspace that has a root package too
				"kettle-v1.3.0": {
					"Cargo.toml": `${toPackageManifest("teapot", "2.0.0")}\n[workspace]\nmembers = ["kettle"]\n`,
					"kettle/Cargo.toml": toPackageManifest("kettle", "1.3.0"),
					"kettle/CHANGELOG.md": kettleChangelog,
					"CHANGELOG.md": "## 1.3.0\n\n- Added `Teapot::steep()`\n",
				},
			},
		},
		{ crateVersions: ["1.0.0", "1.2.0", "1.3.0"] },
	)
	const changelogUrl = "https://github.com/acme/kettle/blob/kettle-v1.3.0/kettle/CHANGELOG.md"
	expect(releaseEvidence.changes.map(({ version, url }) => [version, url])).toEqual([
		["1.2.0", changelogUrl],
		["1.3.0", changelogUrl],
	])
	expect(releaseEvidence.changes.at(-1)?.text).toContain("Kettle::boil()")
	expect(tagReads).not.toContain("kettle-v1.3.0:CHANGELOG.md")
})

test("a manifest read that fails ends the reads and records one gap", async () => {
	const tagVersions = ["1.6.0", "1.5.0", "1.4.0", "1.3.0", "1.2.0", "1.1.0"]
	const { releaseEvidence, tagReads } = await readCrateUpstream(
		{
			releaseTagNames: tagVersions.map((version) => `v${version}`),
			filesByTagName: Object.fromEntries(
				tagVersions.map((version) => [`v${version}`, { "Cargo.toml": toPackageManifest("kettle", version) }]),
			),
			failingTagName: "v1.6.0",
		},
		{ crateVersions: ["1.0.0", ...tagVersions.toReversed()] },
	)

	// the reads that had started with the failed read still count. no later tag is read
	expect(tagReads).toEqual(["v1.6.0:Cargo.toml", "v1.5.0:Cargo.toml", "v1.4.0:Cargo.toml", "v1.3.0:Cargo.toml"])
	expect(releaseEvidence.changes.map(({ version }) => version)).toEqual(["1.3.0", "1.4.0", "1.5.0"])
	expect(releaseEvidence.packageCoverageReasons).toEqual([MANIFEST_COVERAGE_REASON])
	expect(releaseEvidence.incomplete).toBe(true)
})

test("the crates of one repository read a tag's root manifest once", async () => {
	const { readCrate, tagReads } = createStubPackageReader({
		releaseTagNames: ["v1.3.0", "v1.2.0"],
		filesByTagName: Object.fromEntries(
			["1.3.0", "1.2.0"].map((version) => [
				`v${version}`,
				{
					"Cargo.toml": '[workspace]\nmembers = ["kettle", "kettle-macros"]\n',
					"kettle/Cargo.toml": toPackageManifest("kettle", version),
					"kettle-macros/Cargo.toml": toPackageManifest("kettle-macros", version),
				},
			]),
		),
	})
	const crateVersions = ["1.0.0", "1.2.0", "1.3.0"]
	const kettleNotes = toVersionNotes(await readCrate({ crateVersions }))
	expect(toVersionNotes(await readCrate({ crateName: "kettle-macros", crateVersions }))).toEqual(kettleNotes)
	expect(kettleNotes.map(([version]) => version)).toEqual(["1.2.0", "1.3.0"])

	// each crate reads its own manifest at both tags, and both crates share the two root manifests
	expect(tagReads.filter((tagRead) => tagRead.endsWith("Cargo.toml")).toSorted()).toEqual([
		"v1.2.0:Cargo.toml",
		"v1.2.0:kettle-macros/Cargo.toml",
		"v1.2.0:kettle/Cargo.toml",
		"v1.3.0:Cargo.toml",
		"v1.3.0:kettle-macros/Cargo.toml",
		"v1.3.0:kettle/Cargo.toml",
	])
})

test("a manifest that would take too long to parse ends the reads and records the gap", async () => {
	const { releaseEvidence } = await readCrateUpstream(
		{
			releaseTagNames: ["v1.3.0"],
			filesByTagName: { "v1.3.0": { "Cargo.toml": `${toPackageManifest("kettle", "1.3.0")}${SLOW_TOML_TABLE}` } },
		},
		{ crateVersions: ["1.0.0", "1.3.0"] },
	)
	expect(releaseEvidence.changes).toEqual([])
	expect(releaseEvidence.packageCoverageReasons).toEqual([MANIFEST_COVERAGE_REASON])
})

test("an upstream pyproject.toml that would take too long to parse leaves the gap of one that does not parse", async () => {
	// read a Python package whose repository has bare version tags and the root pyproject.toml given
	const readPythonUpstream = async (pyproject: string): Promise<PackageReleaseEvidence> => {
		const { repositoryReader } = createStubPackageReader({ releaseTagNames: ["v1.3.0"], filesByTagName: {} })
		repositoryReader.readDefaultBranchCommit = async () => "a".repeat(40)
		repositoryReader.readFiles = async () => new Map([["pyproject.toml", pyproject]])
		const releaseEvidence: PackageReleaseEvidence = {
			latestStablePackageVersion: "1.3.0",
			packageMetadataByVersion: { "1.0.0": {}, "1.3.0": {} },
			publishedAtByPackageVersion: { "1.0.0": PUBLISHED_AT, "1.3.0": PUBLISHED_AT },
			url: "https://pypi.org/project/kettle/",
			changes: [],
			archived: false,
		}

		// add what the repository shows to the evidence that PyPI gives
		const repositoryUrl = "https://github.com/acme/kettle"
		const readUpstreamEvidence = createUpstreamEvidenceReader(repositoryReader, AS_OF)
		await readUpstreamEvidence(releaseEvidence, { ecosystem: "pypi", packageName: "kettle", repositoryUrl })
		return releaseEvidence
	}

	// the project's own name in the file proves the bare tags
	const pyproject = '[project]\nname = "kettle"\n'
	expect(toVersionNotes(await readPythonUpstream(pyproject))).toEqual([["1.3.0", "Notes of v1.3.0"]])
	for (const unreadableText of [`${pyproject}${SLOW_TOML_TABLE}`, `${pyproject}[slow\nkey = `]) {
		const releaseEvidence = await readPythonUpstream(unreadableText)
		expect(releaseEvidence.changes).toEqual([])
		expect(releaseEvidence.packageCoverageReasons).toEqual([
			"Couldn’t verify the upstream root pyproject.toml for release tags.",
		])
	}
})

test("a rate limit pauses the reads of other repositories for a minute, and each package keeps its gap", async () => {
	// GitHub refuses every repository but the first
	const { readCrate, repositoryReader } = createStubPackageReader({
		releaseTagNames: ["kettle-v1.3.0"],
		filesByTagName: {},
	})
	const readRepository = spyOn(repositoryReader, "readRepository").mockImplementation(async (repositoryUrl) => {
		if (!repositoryUrl.endsWith("/kettle")) {
			throw new RepositoryReadError("failed", "GitHub returned 429", 429)
		}
		return SHOP_REPOSITORY
	})
	const nowSpy = spyOn(performance, "now").mockReturnValue(0)

	// read a crate whose repository has the name given, and return the crate's gaps
	const crateVersions = ["1.0.0", "1.3.0"]
	const readCoverageReasons = async (repositoryName: string): Promise<string[] | undefined> =>
		(await readCrate({ crateVersions, repositoryUrl: `https://github.com/acme/${repositoryName}` }))
			.packageCoverageReasons

	// the refused repository is asked about once. the next one leaves the same gap with no request
	const upstreamCoverageReasons = ["Couldn’t read the upstream GitHub repository."]
	expect(await readCoverageReasons("kettle")).toBeUndefined()
	expect(await readCoverageReasons("teapot")).toEqual(upstreamCoverageReasons)
	expect(await readCoverageReasons("grinder")).toEqual(upstreamCoverageReasons)
	expect(readRepository).toHaveBeenCalledTimes(2)

	// a repository that was read before the limit keeps its releases. a new one is asked about once the pause ends
	expect(await readCoverageReasons("kettle")).toBeUndefined()
	nowSpy.mockReturnValue(60_000)
	expect(await readCoverageReasons("grinder")).toEqual(upstreamCoverageReasons)
	expect(readRepository).toHaveBeenCalledTimes(3)
	nowSpy.mockRestore()
})

test("a repository that later packages use again is read once", async () => {
	const { readCrate, repositoryReader } = createStubPackageReader({
		releaseTagNames: ["kettle-v1.3.0"],
		filesByTagName: {},
	})
	const readReleases = spyOn(repositoryReader, "readReleases")
	const readUpstream = (repositoryName: string): Promise<PackageReleaseEvidence> =>
		readCrate({ crateVersions: ["1.0.0", "1.3.0"], repositoryUrl: `https://github.com/acme/${repositoryName}` })

	// one Inspection keeps the releases of four repositories. a second package uses the first one before the fifth is read
	for (const repositoryName of ["kettle", "teapot", "grinder", "filter", "kettle", "tray", "kettle"]) {
		await readUpstream(repositoryName)
	}
	expect(readReleases).toHaveBeenCalledTimes(5)
	readReleases.mockRestore()
})

test("only the newest 12 bare version tags have their manifests read", async () => {
	const tagVersions = Array.from({ length: 14 }, (_, i) => `1.${14 - i}.0`)
	const { releaseEvidence, tagReads } = await readCrateUpstream(
		{
			releaseTagNames: tagVersions.map((version) => `v${version}`),
			filesByTagName: Object.fromEntries(
				tagVersions.map((version) => [`v${version}`, { "Cargo.toml": toPackageManifest("kettle", version) }]),
			),
		},
		{ crateVersions: ["1.0.0", ...tagVersions.toReversed()] },
	)
	expect(releaseEvidence.changes.map(({ version }) => version)).toEqual(tagVersions.slice(0, 12).toReversed())
	expect(tagReads).not.toContain("v1.2.0:Cargo.toml")
	expect(tagReads).not.toContain("v1.1.0:Cargo.toml")
})
