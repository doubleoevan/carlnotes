// read the published versions of a package from its registry, with no request to the package's repository
import type { PackageSkill } from "@carlnotes/contracts/packageSkills"
import { createGitHubRepositoryReader } from "../inspections/githubRepositoryReader"
import { createGoModuleEvidenceReader } from "../inspections/goModuleEvidence"
import { readGoModuleRelease } from "../inspections/goModuleProxy"
import { toGoModulePath } from "../inspections/goModules"
import { readMavenRelease, toMavenCoordinate } from "../inspections/mavenRegistry"
import { readNpmMetadata } from "../inspections/npmRegistry"
import { isUnknownPackageError, PackageRegistryError } from "../inspections/packageRegistryFetch"
import { type PackageReleaseEvidence, toNpmPackageUpstream } from "../inspections/packageReleaseEvidence"
import { UNREAD_REPOSITORY_REASON } from "../inspections/packageUpstreamEvidence"
import { toMajorVersion, toVersionRules } from "../inspections/packageVersions"
import { readRegistryEvidence } from "../packageSkills/skillPackageReleases"

/** The versions of a package that its registry lists. */
export type PackageHistory = {
	// a yanked, retracted, unlisted or deprecated version is not usable
	publishedVersions: { packageVersion: string; isUsableVersion: boolean }[]
	readPublishedAt: (packageVersion: string) => Promise<string | undefined>
	// where the registry says that the source is, and the package's folder there
	repositoryUrl?: string
	repositoryDirectory?: string
}

// refuse every read of a repository. the history needs only the repository's address, and the registry has the address
const REFUSING_REPOSITORY_READER = createGitHubRepositoryReader({
	fetchUrl: () => Promise.reject(new Error("The history of a package needs no repository")),
})

/**
 * Reads the versions of a package. A Go module's history includes its later major versions, which have paths of their
 * own. Throws an error if the registry doesn't respond.
 */
export async function readPackageHistory(packageIdentity: PackageSkill, signal?: AbortSignal): Promise<PackageHistory> {
	const { registry: packageRegistry, name: packageName } = packageIdentity
	switch (packageRegistry) {
		case "npm":
			return readNpmPackageHistory(packageName, signal)
		case "go":
			return {
				...toPackageHistory(await readGoMajorVersionEvidence(packageName, signal)),
				readPublishedAt: async (packageVersion) =>
					(await readGoModuleRelease(toGoModulePath(packageName, packageVersion), packageVersion, signal)).publishedAt,
			}
		case "maven":
			return {
				...toPackageHistory(await readReleaseEvidence(packageIdentity, signal)),
				readPublishedAt: async (packageVersion) =>
					(await readMavenRelease(toMavenCoordinate({ packageName, packageVersion }), signal)).publishedAt,
			}
		default:
			return toDatedPackageHistory(packageIdentity, await readReleaseEvidence(packageIdentity, signal))
	}
}

async function readNpmPackageHistory(packageName: string, signal?: AbortSignal): Promise<PackageHistory> {
	const packageMetadata = await readNpmMetadata(packageName, signal)
	const { repositoryUrl, directory } = toNpmPackageUpstream(packageName, packageMetadata) ?? {}

	// npm installs the version with the latest tag, so a higher version is still a trial
	const { compareVersions } = toVersionRules("npm")
	const { latest: latestVersion } = packageMetadata["dist-tags"]
	return {
		publishedVersions: Object.entries(packageMetadata.versions).map(([packageVersion, { deprecated }]) => ({
			packageVersion,
			isUsableVersion: !deprecated && compareVersions(packageVersion, latestVersion) <= 0,
		})),
		readPublishedAt: async (packageVersion) => packageMetadata.time[packageVersion],
		repositoryUrl,
		repositoryDirectory: directory,
	}
}

// only Swift packages are read from GitHub, because GitHub is their registry
function readReleaseEvidence(packageIdentity: PackageSkill, signal?: AbortSignal): Promise<PackageReleaseEvidence> {
	return readRegistryEvidence(packageIdentity, { signal, repositoryReader: REFUSING_REPOSITORY_READER })
}

function toPackageHistory({
	packageMetadataByVersion,
	packageRepositoryUrl,
}: PackageReleaseEvidence): Omit<PackageHistory, "readPublishedAt"> {
	return {
		publishedVersions: Object.entries(packageMetadataByVersion).map(
			([packageVersion, { deprecated, isRetracted }]) => ({
				packageVersion,
				isUsableVersion: !deprecated && !isRetracted,
			}),
		),
		repositoryUrl: packageRepositoryUrl,
	}
}

// the history of a package whose registry lists each version with its date
function toDatedPackageHistory(
	{ registry: packageRegistry }: PackageSkill,
	releaseEvidence: PackageReleaseEvidence,
): PackageHistory {
	// a Swift package has no dates without its releases on GitHub
	if (packageRegistry === "swift" && releaseEvidence.packageCoverageReasons?.includes(UNREAD_REPOSITORY_REASON)) {
		throw new Error(UNREAD_REPOSITORY_REASON)
	}

	// PyPI marks a whole project as inactive, but only the latest version has the mark here
	const { publishedAtByPackageVersion, packageMetadataByVersion, latestStablePackageVersion } = releaseEvidence
	const isInactiveProject =
		packageRegistry === "pypi" && !!packageMetadataByVersion[latestStablePackageVersion]?.deprecated
	const { publishedVersions, repositoryUrl } = toPackageHistory(releaseEvidence)
	return {
		publishedVersions: publishedVersions
			.filter(({ packageVersion }) => publishedAtByPackageVersion[packageVersion])
			.map(({ packageVersion, isUsableVersion }) => ({
				packageVersion,
				isUsableVersion: isUsableVersion && !isInactiveProject,
			})),
		readPublishedAt: async (packageVersion) => publishedAtByPackageVersion[packageVersion],
		repositoryUrl,
	}
}

// read the major version before the named one and every later one
// each major version has a module path of its own from version 2 on
async function readGoMajorVersionEvidence(modulePath: string, signal?: AbortSignal): Promise<PackageReleaseEvidence> {
	const readModuleEvidence = createGoModuleEvidenceReader(REFUSING_REPOSITORY_READER, new Date(), {
		scope: "releases",
		signal,
	})
	const namedMajorVersion = toMajorVersion(modulePath.match(/[/.](v\d+)$/)?.[1] ?? "v1")

	// go up until the proxy knows no next path
	const majorVersionEvidence: PackageReleaseEvidence[] = []
	for (let majorVersion = Math.max(1, namedMajorVersion - 1); ; majorVersion++) {
		try {
			majorVersionEvidence.push(await readModuleEvidence(toGoModulePath(modulePath, `v${majorVersion}.0.0`), []))
		} catch (error) {
			if (!isUnknownPackageError(error)) {
				throw error
			}

			// a missing version before the named one doesn't end the search
			if (majorVersion >= namedMajorVersion) {
				break
			}
		}
	}

	// the newest path says where the source is
	const newestMajorVersionEvidence = majorVersionEvidence.at(-1)
	if (!newestMajorVersionEvidence) {
		throw new PackageRegistryError(404)
	}
	return {
		...newestMajorVersionEvidence,
		packageMetadataByVersion: Object.assign(
			{},
			...majorVersionEvidence.map(({ packageMetadataByVersion }) => packageMetadataByVersion),
		),
	}
}
