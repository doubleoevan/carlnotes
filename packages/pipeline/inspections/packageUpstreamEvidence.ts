// read a package's release notes, changelog and maintenance from the GitHub repository that it was published from

import { toGitHubRepositoryUrl } from "@carlnotes/contracts/inspectionFindings"
import type { PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import { z } from "zod"
import { parseGitHubRepositoryUrl } from "./githubRepositoryUrl"
import type { RootArtifactReads } from "./mavenReleaseTags"
import type { TagCommitCache } from "./nugetReleaseTags"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { isPublished, type ReleaseNaming, toReleaseNaming } from "./packageReleaseNaming"
import { toVersionRules } from "./packageVersions"
import { parseRepositoryToml } from "./parseRepositoryToml"
import { distributionName } from "./pythonProjects"
import {
	isRepositoryPath,
	type RepositoryName,
	RepositoryReadError,
	type RepositoryReader,
	type RepositoryRelease,
} from "./repositoryReader"
import type { RootManifestReads } from "./rustReleaseTags"
import { setNewestEntry } from "./setNewestEntry"

// a changelog in a repository, and the commit, tag or branch to read it at
export type UpstreamChangelog = { path: string; commitOrTag: string }

// a package as its registry places it in a repository
export type PackageUpstream = {
	ecosystem: PackageEcosystem
	packageName: string
	repositoryUrl: string
	// the package's folder if its repository holds more than one package
	directory?: string
	// the changelog that a NuGet package links as its release notes
	changelog?: UpstreamChangelog
	// the lowest version of a crate, a Maven package or a NuGet package that the inspected repository uses. only the tags
	// of later versions are checked
	earliestInstalledVersion?: string
	// reads the tag that Maven Central names for a version of the package
	readReleaseTag?: (releaseVersion: string) => Promise<string | undefined>
	// reads the commit that NuGet names for a version of the package
	readReleaseCommit?: (releaseVersion: string) => Promise<string | undefined>
}

// the releases of one repository, which every package of the repository shares in one Inspection
export type UpstreamReleases = {
	archived: boolean
	incomplete: boolean
	packageCoverageReasons?: string[]
	releases: RepositoryRelease[]
	maintenance?: Promise<string | undefined>
	rootPackage?: string
	// the repository's root Cargo.toml by tag, once a crate of the repository reads one
	rootManifestReads?: RootManifestReads
	// the artifact that the root build file names by tag, once a Maven package of the repository reads one
	rootArtifactReads?: RootArtifactReads
	// the commit of each tag, once a NuGet package of the repository reads one
	tagCommitCache?: TagCommitCache
}

// how many repositories keep their releases for the next package
const MAX_SHARED_UPSTREAMS = 4

// how long no other repository is read after GitHub's rate limit outlasts a read's retries
const RATE_LIMIT_PAUSE_MS = 60_000

// the repositories that one Inspection reads
type UpstreamReads = {
	releasesByUpstreamKey: Map<string, Promise<UpstreamReleases>>
	// the end of the pause after a rate limit, on the clock of performance.now
	pauseEndMs: number
}

/**
 * Records why evidence is missing. The reason is a reviewed explanation because a raw error can hold provider details.
 */
export function recordPackageCoverageGap(
	coverage: Pick<PackageReleaseEvidence, "incomplete" | "packageCoverageReasons">,
	packageCoverageReason: string,
): void {
	coverage.incomplete = true
	coverage.packageCoverageReasons ??= []
	coverage.packageCoverageReasons.push(packageCoverageReason)
}

/**
 * Creates the reader that adds upstream evidence. Packages of one repository share its release pages in one Inspection.
 * After GitHub refuses a read for its rate, no other repository is read for a minute and each of its packages has a gap.
 */
export function createUpstreamEvidenceReader(
	reader: RepositoryReader,
	asOf: Date,
): (releaseEvidence: PackageReleaseEvidence, upstream: PackageUpstream) => Promise<void> {
	const upstreamReads: UpstreamReads = { releasesByUpstreamKey: new Map(), pauseEndMs: 0 }
	return async (releaseEvidence, upstream) => {
		try {
			const repository = parseGitHubRepositoryUrl(upstream.repositoryUrl)
			const sharedReleases = await readSharedReleases({ upstreamReads, reader, repository, releaseEvidence, upstream })
			await addUpstreamEvidence({ releaseEvidence, upstream, sharedReleases, reader, repository, asOf })
		} catch (error) {
			// keep what the registry verified if GitHub cannot supply release evidence
			recordPackageCoverageGap(
				releaseEvidence,
				error instanceof RepositoryReadError && error.failure === "notGitHubRepositoryUrl"
					? "The listed repository isn’t a supported GitHub URL."
					: "Couldn’t read the upstream GitHub repository.",
			)
		}
	}
}

type UpstreamReadOptions = {
	releaseEvidence: PackageReleaseEvidence
	upstream: PackageUpstream
	reader: RepositoryReader
	repository: RepositoryName
}

async function readSharedReleases({
	upstreamReads,
	releaseEvidence,
	upstream,
	reader,
	repository,
}: UpstreamReadOptions & { upstreamReads: UpstreamReads }): Promise<UpstreamReleases> {
	const repositoryUrl = toGitHubRepositoryUrl(repository)
	releaseEvidence.packageRepositoryUrl = repositoryUrl
	// Share release history within an ecosystem and repository.
	const { releasesByUpstreamKey } = upstreamReads
	const upstreamKey = `${upstream.ecosystem}:${repositoryUrl.toLowerCase()}`
	const pendingReleases = releasesByUpstreamKey.get(upstreamKey)
	// GitHub refuses every read while a rate limit lasts, so ask about no other repository until the pause ends
	if (!pendingReleases && performance.now() < upstreamReads.pauseEndMs) {
		throw new Error("GitHub reads are paused after a rate limit")
	}

	// start the read of the repository's releases
	const { ecosystem } = upstream
	const startReleaseRead = (): Promise<UpstreamReleases> =>
		readUpstreamReleases({ reader, repository, repositoryUrl, ecosystem }).catch((error) => {
			// a read that a rate limit refused past its own retries starts the pause
			if (error instanceof RepositoryReadError && error.httpStatus === 429) {
				upstreamReads.pauseEndMs = performance.now() + RATE_LIMIT_PAUSE_MS
			}
			throw error
		})
	const upstreamReleases = pendingReleases ?? startReleaseRead()

	// limit the retained release bodies if a selection spans many upstreams. a repository that is used again stays longer
	setNewestEntry({
		entries: releasesByUpstreamKey,
		maxEntries: MAX_SHARED_UPSTREAMS,
		key: upstreamKey,
		value: upstreamReleases,
	})
	return upstreamReleases
}

export type SharedEvidenceOptions = UpstreamReadOptions & { sharedReleases: UpstreamReleases; asOf: Date }

async function addUpstreamEvidence(options: SharedEvidenceOptions): Promise<void> {
	// apply shared release and coverage information
	const { releaseEvidence, sharedReleases, reader, repository, asOf } = options
	releaseEvidence.archived = sharedReleases.archived
	if (sharedReleases.incomplete) {
		// add the shared coverage gaps to the package's own coverage gaps
		releaseEvidence.incomplete = true
		releaseEvidence.packageCoverageReasons = [
			...(releaseEvidence.packageCoverageReasons ?? []),
			...(sharedReleases.packageCoverageReasons ?? []),
		]
	}

	// check the age of the latest release
	const latestDate = Date.parse(
		releaseEvidence.publishedAtByPackageVersion[releaseEvidence.latestStablePackageVersion] ?? "",
	)
	if (latestDate < asOf.getTime() - 365 * 86400000) {
		sharedReleases.maintenance ??= reader.readMaintenanceDate?.(repository)
		// record maintenance coverage
		releaseEvidence.maintenance = await sharedReleases.maintenance?.catch(() => {
			recordPackageCoverageGap(releaseEvidence, "Couldn’t verify the last maintenance commit.")
			return undefined
		})
	}

	// attach release evidence and remaining gaps
	await addReleaseEvidence(options).catch(() => {
		recordPackageCoverageGap(releaseEvidence, "Couldn’t read the package changelog at the published commit or tag.")
	})
}

const releaseDepth = new Map<string, number>()

/**
 * Rechecks earlier release pages and reads up to three more pages per visit.
 */
export async function readReleasePages(
	reader: RepositoryReader,
	repository: RepositoryName,
	coverage?: Pick<PackageReleaseEvidence, "incomplete" | "packageCoverageReasons">,
): Promise<RepositoryRelease[]> {
	// limit both the number of remembered depths and the pages read for any one repository
	const releaseDepthKey = JSON.stringify([repository.githubOwner, repository.githubName])
	const releasePageLimit = Math.min(24, (releaseDepth.get(releaseDepthKey) ?? 0) + 3)
	const repositoryReleases: RepositoryRelease[] = []
	for (let page = 1; page <= releasePageLimit; page++) {
		// if an older page fails, keep the newer verified notes and retry that page on the next visit
		const releasePage = await reader.readReleases(repository, 100, page).catch(() => null)
		if (!releasePage) {
			if (coverage) {
				recordPackageCoverageGap(coverage, `Couldn’t read GitHub release page ${page}.`)
			}
			break
		}
		repositoryReleases.push(...releasePage)
		// another page could reveal package-specific tags in what looks like a single-package history
		if (coverage && page === releasePageLimit && releasePage.length === 100) {
			recordPackageCoverageGap(coverage, `Reached the GitHub history limit of ${repositoryReleases.length} releases.`)
		}
		if (releasePage.length < 100) {
			// stop at the last page. the depth is remembered so an unchanged long history stays visible on the next read
			break
		}
	}

	rememberReleaseDepth(releaseDepthKey, Math.floor(repositoryReleases.length / 100))
	return repositoryReleases
}

// remember the greatest depth read for a repository. a slower visit must not undo the progress of another Inspection
function rememberReleaseDepth(releaseDepthKey: string, depth: number): void {
	const greatestDepth = Math.max(releaseDepth.get(releaseDepthKey) ?? 0, depth)
	setNewestEntry({ entries: releaseDepth, maxEntries: 256, key: releaseDepthKey, value: greatestDepth })
}

// keep page failures with the releases so every package of the repository reports the same coverage
async function readUpstreamReleases({
	reader,
	repository,
	repositoryUrl,
	ecosystem,
}: {
	reader: RepositoryReader
	repository: RepositoryName
	repositoryUrl: string
	ecosystem: PackageEcosystem
}): Promise<UpstreamReleases> {
	const upstreamRepository = await reader.readRepository(repositoryUrl)
	const coverage: Pick<UpstreamReleases, "incomplete" | "packageCoverageReasons"> = { incomplete: false }
	const releases = await readReleasePages(reader, repository, coverage)
	// a bare version tag or a root changelog of an npm or PyPI package counts only in a repository of that one package.
	// the other ecosystems prove the package at each tag or publish one package from a repository
	const needsRoot =
		(ecosystem === "npm" || ecosystem === "pypi") &&
		!coverage.incomplete &&
		(releases.length === 0 || releases.some((release) => !release.tagName.includes("@")))
	// load root metadata only if needed
	const rootPackage = needsRoot
		? await readRootPackage(reader, upstreamRepository, ecosystem).catch(() => {
				// report an incomplete root lookup
				recordPackageCoverageGap(
					coverage,
					ecosystem === "pypi"
						? "Couldn’t verify the upstream root pyproject.toml for release tags."
						: "Couldn’t verify the upstream root package.json for unscoped release tags.",
				)
				return undefined
			})
		: undefined
	return { archived: upstreamRepository.isArchived, ...coverage, releases, rootPackage }
}

async function readRootPackage(
	reader: RepositoryReader,
	repository: RepositoryName & { defaultBranch: string },
	ecosystem: PackageEcosystem,
): Promise<string | undefined> {
	const commit = await reader.readDefaultBranchCommit(repository)
	if (ecosystem === "pypi") {
		// Require an independently matching project before accepting unqualified tags.
		const files = await reader.readFiles(repository, commit, ["pyproject.toml"])
		const data = parseRepositoryToml(files.get("pyproject.toml") ?? "")
		const project = z
			.object({
				project: z.object({ name: z.string() }).optional(),
				tool: z
					.object({
						poetry: z.object({ name: z.string().optional() }).optional(),
						uv: z.object({ workspace: z.unknown().optional() }).optional(),
					})
					.optional(),
			})
			.parse(data)
		const name = project.project?.name ?? project.tool?.poetry?.name
		return name && !project.tool?.uv?.workspace ? distributionName(name) : undefined
	}
	// Validate the upstream distribution against the project metadata.
	const files = await reader.readFiles(repository, commit, ["package.json"])
	const manifest = z
		.object({ name: z.string(), workspaces: z.unknown().optional() })
		.parse(JSON.parse(files.get("package.json") ?? "null"))
	return manifest.workspaces === undefined ? manifest.name : undefined
}

async function addReleaseEvidence({
	releaseEvidence,
	upstream,
	sharedReleases,
	reader,
	repository,
	asOf,
}: SharedEvidenceOptions): Promise<void> {
	// decide how the tags name the package's versions, and record a gap if a read behind that naming failed
	const repositoryUrl = toGitHubRepositoryUrl(repository)
	const releaseNaming = await toReleaseNaming({ releaseEvidence, upstream, sharedReleases, reader, repository, asOf })
	if (releaseNaming.packageCoverageReason) {
		recordPackageCoverageGap(releaseEvidence, releaseNaming.packageCoverageReason)
	}

	// add the notes of each release that names a published version. track the versions already seen
	const seenVersions = new Set<string>()
	for (const { tagName: tag, body, publishedAt } of sharedReleases.releases) {
		// skip a release with no publish time and a release that is newer than the Inspection
		if (!publishedAt || !(Date.parse(publishedAt) <= asOf.getTime())) {
			continue
		}
		// match tags to published versions
		const packageVersion = releaseNaming.toTagVersion(tag)
		if (!isPublished(releaseEvidence, packageVersion) || !body.trim() || seenVersions.has(packageVersion)) {
			continue
		}
		// record the release once
		seenVersions.add(packageVersion)
		releaseEvidence.changes.push({
			version: packageVersion,
			publishedAt,
			text: body.slice(0, 12000),
			url: `${repositoryUrl}/releases/tag/${encodeURIComponent(tag)}`,
		})
	}

	// add the changelog of the versions with no notes. a root changelog cannot attribute a shared version to one package
	if (
		!releaseNaming.isChangelogShared &&
		(!seenVersions.has(releaseEvidence.latestStablePackageVersion) ||
			seenVersions.size < Object.keys(releaseEvidence.packageMetadataByVersion).length)
	) {
		await addChangelog({ releaseEvidence, upstream, reader, repository, repositoryUrl, releaseNaming, seenVersions })
	}
	// order the releases with the same comparison that selected the latest version
	const { compareVersions } = toVersionRules(releaseEvidence.ecosystem)
	releaseEvidence.changes.sort((first, second) => compareVersions(first.version, second.version))
}

async function addChangelog({
	releaseEvidence,
	upstream,
	reader,
	repository,
	repositoryUrl,
	releaseNaming,
	seenVersions,
}: UpstreamReadOptions & {
	repositoryUrl: string
	releaseNaming: ReleaseNaming
	seenVersions: Set<string>
}): Promise<void> {
	// read nothing if the latest version is not a published stable version or the folder leaves the repository
	if (!reader.readChangelog || !isPublished(releaseEvidence, releaseEvidence.latestStablePackageVersion)) {
		return
	}
	const changelogDirectory = releaseNaming.changelogDirectory ?? upstream.directory
	const path = upstream.changelog?.path ?? (changelogDirectory ? `${changelogDirectory}/CHANGELOG.md` : "CHANGELOG.md")
	if (!isRepositoryPath(path)) {
		return
	}

	// read the changelog as it was published with the latest release
	const publishedCommitSha =
		releaseEvidence.packageMetadataByVersion[releaseEvidence.latestStablePackageVersion]?.gitHead
	const latestTagName = releaseNaming.latestTagName
	const changelog = await readPublishedChangelog({ reader, repository, path, publishedCommitSha, latestTagName })
	if (!changelog) {
		return
	}
	// let the version rules and the published index decide which headings of these packages qualify
	const isAnyVersionForm = ["pypi", "maven", "composer", "nuget"].includes(releaseEvidence.ecosystem ?? "")
	const headingPattern = isAnyVersionForm ? /^#{1,3}\s+(?=\[?v?\d)/m : /^#{1,3}\s+(?=\[?v?\d+\.\d+\.\d+)/m
	const versionPattern = isAnyVersionForm ? /^\[?v?(\d[^\]\s]*)(?:\]|\s|$)/ : /^\[?v?(\d+\.\d+\.\d+)(?:\]|\s|$)/
	for (const section of changelog.text.slice(0, 300000).split(headingPattern)) {
		const headingVersionText = section.match(versionPattern)?.[1]
		const packageVersion = headingVersionText && releaseNaming.toHeadingVersion(headingVersionText)
		// skip missing or ineligible versions
		if (!packageVersion || !isPublished(releaseEvidence, packageVersion) || seenVersions.has(packageVersion)) {
			continue
		}
		// record changes for the accepted version
		seenVersions.add(packageVersion)
		releaseEvidence.changes.push({
			version: packageVersion,
			publishedAt: changelog.committedAt,
			text: section.slice(0, 12000),
			url: `${repositoryUrl}/blob/${encodeURIComponent(changelog.commitOrTag)}/${path}`,
		})
	}
}

type PublishedChangelog = NonNullable<Awaited<ReturnType<NonNullable<RepositoryReader["readChangelog"]>>>>

async function readPublishedChangelog({
	reader,
	repository,
	path,
	publishedCommitSha,
	latestTagName,
}: {
	reader: RepositoryReader
	repository: RepositoryName
	path: string
	publishedCommitSha?: string | null
	latestTagName: string
}): Promise<(PublishedChangelog & { commitOrTag: string }) | null> {
	// prefer the published commit. a package can share its repository's release tags
	if (publishedCommitSha && /^[a-f0-9]{40}$/i.test(publishedCommitSha)) {
		const commitChangelog = await reader.readChangelog?.(repository, publishedCommitSha, path).catch(() => undefined)
		if (commitChangelog) {
			return { ...commitChangelog, commitOrTag: publishedCommitSha }
		}
	}

	// a published commit can be missing from the upstream repository. keep the release tag as a fallback
	if (!latestTagName) {
		return null
	}
	const tagChangelog = await reader.readChangelog?.(repository, latestTagName, path)
	return tagChangelog ? { ...tagChangelog, commitOrTag: latestTagName } : null
}
