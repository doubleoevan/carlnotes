// check whether bare version tags count as the releases of an npm package in a folder of a repository
import { expect, test } from "bun:test"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader } from "./packageUpstreamEvidence"
import {
	AS_OF,
	createStubPackageReader,
	PUBLISHED_AT,
	type StubPackageRepository,
	toVersionNotes,
} from "./packageUpstreamTestFixtures"

// reads the notes of an npm package whose metadata names a folder of the repository, as Vite's metadata does
async function readNpmFolderPackage(
	stubRepository: StubPackageRepository,
	{ packageName = "kettle", versions: packageVersions }: { packageName?: string; versions: string[] },
): Promise<{ releaseEvidence: PackageReleaseEvidence; tagReads: string[] }> {
	// give the root package.json another name, so no bare tag belongs to the package because of the root
	const { repositoryReader, tagReads } = createStubPackageReader(stubRepository)
	repositoryReader.readDefaultBranchCommit = async () => "a".repeat(40)
	repositoryReader.readFiles = async () => new Map([["package.json", '{ "name": "kettle-monorepo" }']])
	const releaseEvidence: PackageReleaseEvidence = {
		latestStablePackageVersion: packageVersions.at(-1) ?? "",
		packageMetadataByVersion: Object.fromEntries(packageVersions.map((packageVersion) => [packageVersion, {}])),
		publishedAtByPackageVersion: Object.fromEntries(
			packageVersions.map((packageVersion) => [packageVersion, PUBLISHED_AT]),
		),
		url: `https://www.npmjs.com/package/${packageName}`,
		changes: [],
		archived: false,
	}

	// read the upstream evidence with the folder that npm names
	await createUpstreamEvidenceReader(repositoryReader, AS_OF)(releaseEvidence, {
		ecosystem: "npm",
		packageName,
		repositoryUrl: "https://github.com/acme/kettle",
		directory: `packages/${packageName}`,
	})
	return { releaseEvidence, tagReads }
}

test("bare version tags belong to a package if package.json at the latest tag has the package's name and version", async () => {
	const kettleChangelog = [
		"## <small>[8.4.6](https://github.com/acme/kettle/compare/v8.4.5...v8.4.6) (2026-04-24)</small>\n\n* fix the lid",
		"## <small>[8.4.4](https://github.com/acme/kettle/compare/v8.4.3...v8.4.4) (2026-04-10)</small>\n\n* fix the spout",
		"## [8.4.0](https://github.com/acme/kettle/compare/v8.3.7...v8.4.0) (2026-04-01)\n\n### Features\n\n* add a timer",
	].join("\n\n")
	const stubRepository: StubPackageRepository = {
		releaseTagNames: ["v8.4.6", "create-kettle@9.4.2", "v8.4.5", "plugin-steam@8.1.0"],
		filesByTagName: {
			"v8.4.6": {
				"packages/kettle/package.json": '{ "name": "kettle", "version": "8.4.6" }',
				"packages/kettle/CHANGELOG.md": kettleChangelog,
				"packages/kettle-lid/package.json": '{ "name": "kettle-lid", "version": "8.4.1" }',
				"packages/kettle-base/package.json": '{ "name": "kettle-stand", "version": "8.4.6" }',
			},
		},
	}
	const kettleRead = await readNpmFolderPackage(stubRepository, {
		versions: ["8.3.7", "8.4.0", "8.4.4", "8.4.5", "8.4.6"],
	})
	const changelogUrl = "https://github.com/acme/kettle/blob/v8.4.6/packages/kettle/CHANGELOG.md"
	expect(
		kettleRead.releaseEvidence.changes.map(({ version: changeVersion, url: changeUrl }) => [changeVersion, changeUrl]),
	).toEqual([
		["8.4.0", changelogUrl],
		["8.4.4", changelogUrl],
		["8.4.5", "https://github.com/acme/kettle/releases/tag/v8.4.5"],
		["8.4.6", "https://github.com/acme/kettle/releases/tag/v8.4.6"],
	])
	expect(kettleRead.releaseEvidence.changes[1]?.text).toContain("fix the spout")
	expect(kettleRead.releaseEvidence.incomplete).toBeUndefined()

	// expect no notes for a sibling package with another version, another name or no package.json at the tag
	for (const packageName of ["kettle-lid", "kettle-base", "kettle-cup"]) {
		const siblingRead = await readNpmFolderPackage(stubRepository, { packageName, versions: ["8.4.5", "8.4.6"] })
		expect(siblingRead.releaseEvidence.changes).toEqual([])
	}

	// expect no read of package.json for a package whose tags have its name
	const taggedPackageRead = await readNpmFolderPackage(stubRepository, {
		packageName: "create-kettle",
		versions: ["9.4.2"],
	})
	expect(toVersionNotes(taggedPackageRead.releaseEvidence)).toEqual([["9.4.2", "Notes of create-kettle@9.4.2"]])
	expect(taggedPackageRead.tagReads).toEqual([])
})

test("a package.json that can't be read at the latest tag leaves no notes from bare tags and records the gap", async () => {
	const kettleVersions = ["8.4.5", "8.4.6"]
	const stubRepository = { releaseTagNames: ["v8.4.6", "v8.4.5"], filesByTagName: {} }
	const failedManifestRead = await readNpmFolderPackage(
		{ ...stubRepository, failingTagName: "v8.4.6" },
		{ versions: kettleVersions },
	)
	expect(failedManifestRead.releaseEvidence.changes).toEqual([])
	expect(failedManifestRead.releaseEvidence.packageCoverageReasons).toEqual([
		"Couldn’t read package.json at the tag of the latest release.",
	])

	// expect the same for a package.json that isn't valid JSON
	const filesByTagName = { "v8.4.6": { "packages/kettle/package.json": "{" } }
	const brokenManifestRead = await readNpmFolderPackage(
		{ ...stubRepository, filesByTagName },
		{ versions: kettleVersions },
	)
	expect(brokenManifestRead.releaseEvidence.changes).toEqual([])
	expect(brokenManifestRead.releaseEvidence.incomplete).toBe(true)
})
