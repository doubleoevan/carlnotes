// build the release evidence of a Go module from the Go module proxy and the module's GitHub repository

import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import {
	type GoModFile,
	type GoModuleRelease,
	readGoModFile,
	readGoModuleRelease,
	readGoModuleVersions,
} from "./goModuleProxy"
import { toGitHubModule, toGoModulePath } from "./goModules"
import { isUnknownPackageError } from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader, type PackageUpstream, recordPackageCoverageGap } from "./packageUpstreamEvidence"
import { isStableVersion, toMajorVersion } from "./packageVersions"
import type { RepositoryReader } from "./repositoryReader"

// the proxy serves the time and go.mod of each release separately. only the newest releases with notes are read
const MAX_RELEASES_READ = 40
const MAX_CONCURRENT_READS = 6

/**
 * Reads a module's releases after the versions installed in the repository.
 */
export type GoModuleEvidenceReader = (
	modulePath: string,
	installedVersions: string[],
) => Promise<PackageReleaseEvidence>

// one module path's releases
type GoModuleHistory = {
	versions: string[]
	// the latest release that its author still supports, or the latest commit of a module with no release
	latestRelease: GoModuleRelease
	latestModFile: GoModFile
}

/**
 * Creates the reader of a Go module's releases as of the time of the Inspection.
 */
export function createGoModuleEvidenceReader(
	repositoryReader = createGitHubRepositoryReader(),
	asOf = new Date(),
	{ scope = "inspection", signal }: { scope?: "inspection" | "releases" | "versions"; signal?: AbortSignal } = {},
): GoModuleEvidenceReader {
	const readUpstreamEvidence = createUpstreamEvidenceReader(repositoryReader, asOf)
	return async (modulePath, installedVersions) => {
		// the next major has a path of its own. this path's releases never name the next major
		const moduleHistory = await readModuleHistory(modulePath, asOf, signal)
		const releaseEvidence: PackageReleaseEvidence = {
			latestStablePackageVersion: moduleHistory.latestRelease.version,
			packageMetadataByVersion: toVersionMetadata(moduleHistory),
			publishedAtByPackageVersion: {},
			url: toPackagePageUrl("go", modulePath),
			changes: [],
			archived: false,
		}
		addRelease(releaseEvidence, moduleHistory.latestRelease)
		if (scope === "versions") {
			return releaseEvidence
		}
		if (scope === "inspection") {
			await addNextMajor(releaseEvidence, modulePath, asOf)
		}

		// an installed commit is in no version list. the time of the commit places the commit among the releases
		for (const installedVersion of new Set(installedVersions)) {
			await addInstalledVersion(releaseEvidence, modulePath, installedVersion)
		}

		// match the repository's release notes to the listed releases
		const packageUpstream = toPackageUpstream(modulePath, moduleHistory.latestRelease)
		if (packageUpstream) {
			await readUpstreamEvidence(releaseEvidence, packageUpstream)
		} else {
			recordPackageCoverageGap(releaseEvidence, "The listed repository isn’t a supported GitHub URL.")
		}

		// add each release's time and Go version
		if (scope === "inspection") {
			await addReleaseFacts(releaseEvidence, modulePath, installedVersions)
		}
		return releaseEvidence
	}
}

/**
 * Checks for proof that a module is public. Asking GitHub about its own repository tells no new party the module name.
 */
export async function isPublicGoModule(
	modulePath: string,
	repositoryReader: Pick<RepositoryReader, "readRepository"> = createGitHubRepositoryReader(),
): Promise<boolean> {
	if (modulePath.startsWith("golang.org/x/")) {
		return true
	}
	const gitHubModule = toGitHubModule(modulePath)
	if (!gitHubModule) {
		return false
	}

	// a failed read or a repository that GitHub does not report as public leaves the module unproven
	const gitHubRepository = await repositoryReader.readRepository(gitHubModule.repositoryUrl).catch(() => null)
	return gitHubRepository?.visibility === "public"
}

async function readModuleHistory(modulePath: string, asOf: Date, signal?: AbortSignal): Promise<GoModuleHistory> {
	// a module with no release has only its latest commit
	const moduleVersions = await readUsableModuleVersions(modulePath, signal)
	const newestVersion = moduleVersions.filter(isStableVersion).at(-1) ?? moduleVersions.at(-1)
	if (!newestVersion) {
		const latestRelease = await readGoModuleRelease(modulePath, undefined, signal)
		const latestModFile = await readGoModFile(modulePath, latestRelease.version, signal)
		return { versions: moduleVersions, latestRelease, latestModFile }
	}

	// the newest go.mod names every release that the author took back
	const latestModFile = await readGoModFile(modulePath, newestVersion, signal)
	const candidateVersions = moduleVersions.filter(
		(version) => isStableVersion(version) && !isRetractedVersion(latestModFile, version),
	)
	for (const candidateVersion of candidateVersions.reverse().slice(0, MAX_RELEASES_READ)) {
		// a retry can see a release that is newer than the original Inspection
		const latestRelease = await readGoModuleRelease(modulePath, candidateVersion, signal)
		if (Date.parse(latestRelease.publishedAt) <= asOf.getTime()) {
			return { versions: moduleVersions, latestRelease, latestModFile }
		}
	}
	const latestRelease = await readGoModuleRelease(modulePath, newestVersion, signal)
	return { versions: moduleVersions, latestRelease, latestModFile }
}

// list the versions that Go chooses from. a version marked +incompatible is from before the module had a go.mod, so Go
// leaves the version out once a release has a go.mod
async function readUsableModuleVersions(modulePath: string, signal?: AbortSignal): Promise<string[]> {
	const listedVersions = await readGoModuleVersions(modulePath, signal)
	const compatibleVersions = listedVersions.filter((listedVersion) => !listedVersion.endsWith("+incompatible"))
	const newestCompatibleVersion = compatibleVersions.at(-1)
	if (!newestCompatibleVersion || compatibleVersions.length === listedVersions.length) {
		return listedVersions
	}

	// check for a go line, because the proxy writes a go.mod without a go line for a release that has no go.mod
	const { goVersion } = await readGoModFile(modulePath, newestCompatibleVersion, signal)
	return goVersion ? compatibleVersions : listedVersions
}

function isRetractedVersion({ retractedRanges }: GoModFile, version: string): boolean {
	return retractedRanges.some(
		([firstVersion, lastVersion]) =>
			Bun.semver.order(firstVersion, version) <= 0 && Bun.semver.order(version, lastVersion) <= 0,
	)
}

function toVersionMetadata({
	versions: moduleVersions,
	latestModFile,
}: GoModuleHistory): PackageReleaseEvidence["packageMetadataByVersion"] {
	const versionEntries = moduleVersions.map((version) => {
		const isRetracted = isRetractedVersion(latestModFile, version)
		const deprecationMessage = latestModFile.deprecated ?? (isRetracted ? "Retracted" : undefined)
		const versionMetadata = {
			...(deprecationMessage ? { deprecated: deprecationMessage } : {}),
			...(isRetracted ? { isRetracted } : {}),
		}
		return [version, versionMetadata] as const
	})
	return Object.fromEntries(versionEntries)
}

function addRelease(releaseEvidence: PackageReleaseEvidence, moduleRelease: GoModuleRelease): void {
	releaseEvidence.publishedAtByPackageVersion[moduleRelease.version] = moduleRelease.publishedAt
	releaseEvidence.packageMetadataByVersion[moduleRelease.version] = {
		...releaseEvidence.packageMetadataByVersion[moduleRelease.version],
		gitHead: moduleRelease.commitSha,
	}
}

async function addNextMajor(releaseEvidence: PackageReleaseEvidence, modulePath: string, asOf: Date): Promise<void> {
	// the path ends in the module's own major. a path with no major holds v0 and v1
	const majorVersion = toMajorVersion(modulePath.match(/[/.](v\d+)$/)?.[1] ?? "v1")
	const nextModulePath = toGoModulePath(modulePath, `v${majorVersion + 1}.0.0`)
	try {
		const nextHistory = await readModuleHistory(nextModulePath, asOf)
		if (!isStableVersion(nextHistory.latestRelease.version)) {
			return
		}

		// the next major's releases come after the releases of this path
		Object.assign(releaseEvidence.packageMetadataByVersion, toVersionMetadata(nextHistory))
		releaseEvidence.latestStablePackageVersion = nextHistory.latestRelease.version
		addRelease(releaseEvidence, nextHistory.latestRelease)
	} catch (error) {
		// most modules have no next major
		if (!isUnknownPackageError(error)) {
			recordPackageCoverageGap(releaseEvidence, "Couldn’t check for the next major version.")
		}
	}
}

async function addInstalledVersion(
	releaseEvidence: PackageReleaseEvidence,
	modulePath: string,
	installedVersion: string,
): Promise<void> {
	// add the installed version's time. an installed version that the proxy cannot find leaves no gap
	try {
		addRelease(releaseEvidence, await readGoModuleRelease(modulePath, installedVersion))
	} catch (error) {
		if (!isUnknownPackageError(error)) {
			recordPackageCoverageGap(releaseEvidence, "Couldn’t read the installed version from the Go module proxy.")
		}
	}
}

function toPackageUpstream(modulePath: string, latestRelease: GoModuleRelease): PackageUpstream | null {
	// the tag holds the module's folder before its version
	const gitHubModule = toGitHubModule(modulePath)
	const repositoryUrl = latestRelease.repositoryUrl ?? gitHubModule?.repositoryUrl
	const tagFolder = latestRelease.tagName?.match(/^(?:(.+)\/)?v\d/)
	const moduleDirectory = tagFolder ? tagFolder[1] : gitHubModule?.directory
	return repositoryUrl
		? { ecosystem: "go", packageName: modulePath, repositoryUrl, directory: moduleDirectory || undefined }
		: null
}

// a release needs its time and its Go version before Tech Stack can recommend the release
async function addReleaseFacts(
	releaseEvidence: PackageReleaseEvidence,
	modulePath: string,
	installedVersions: string[],
): Promise<void> {
	// every release after the earliest installed version that has notes or is the latest release
	const earliestInstalledVersion = [...installedVersions].sort(Bun.semver.order)[0] ?? ""
	const notedVersions = new Set([
		...releaseEvidence.changes.map(({ version }) => version),
		releaseEvidence.latestStablePackageVersion,
	])
	const releaseVersions = [...notedVersions]
		.filter(
			(version) =>
				isStableVersion(version) &&
				(!earliestInstalledVersion || Bun.semver.order(version, earliestInstalledVersion) > 0),
		)
		.sort(Bun.semver.order)
		.slice(-MAX_RELEASES_READ)

	// one failure ends the reads. the proxy has already been retried
	let hasFailedRead = false
	await runWithConcurrency(releaseVersions, MAX_CONCURRENT_READS, async (version) => {
		if (hasFailedRead) {
			return
		}
		const releasePath = toGoModulePath(modulePath, version)
		try {
			const [moduleRelease, { goVersion }] = await Promise.all([
				readGoModuleRelease(releasePath, version),
				readGoModFile(releasePath, version),
			])
			addRelease(releaseEvidence, moduleRelease)
			releaseEvidence.packageMetadataByVersion[version] = {
				...releaseEvidence.packageMetadataByVersion[version],
				engines: { go: goVersion },
			}
		} catch {
			hasFailedRead = true
		}
	})

	// record one gap and keep what the proxy returned before the failure
	if (hasFailedRead) {
		recordPackageCoverageGap(releaseEvidence, "Couldn’t read every release from the Go module proxy.")
	}
}
