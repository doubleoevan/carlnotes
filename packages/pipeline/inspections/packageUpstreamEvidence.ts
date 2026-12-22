// read a package's release notes, changelog and maintenance from the GitHub repository that it was published from

import { toGitHubRepositoryUrl } from "@carlnotes/contracts/inspectionFindings"
import type { PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import { z } from "zod"
import { parseGitHubRepositoryUrl } from "./githubRepositoryUrl"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { isStableVersion } from "./packageVersions"
import { distributionName } from "./pythonProjects"
import { comparePythonVersions, isStablePythonVersion } from "./pythonVersions"
import {
	type RepositoryName,
	RepositoryReadError,
	type RepositoryReader,
	type RepositoryRelease,
} from "./repositoryReader"

// a package as its registry places it in a repository
export type PackageUpstream = {
	ecosystem: PackageEcosystem
	packageName: string
	repositoryUrl: string
	// the package's folder if its repository holds more than one package
	directory?: string
}

type UpstreamReleases = {
	archived: boolean
	incomplete: boolean
	packageCoverageReasons?: string[]
	releases: RepositoryRelease[]
	maintenance?: Promise<string | undefined>
	rootPackage?: string
}

// how a repository's tags and changelog name one package's versions
type ReleaseNaming = {
	// the version that a tag names, or an empty string for another package's tag
	toTagVersion: (tagName: string) => string
	toHeadingVersion: (headingVersionText: string) => string
	// the tag of the latest release. the changelog is read at the tag if the release notes leave a version out
	latestTagName: string
	isChangelogShared: boolean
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
 */
export function createUpstreamEvidenceReader(
	reader: RepositoryReader,
	asOf: Date,
): (releaseEvidence: PackageReleaseEvidence, upstream: PackageUpstream) => Promise<void> {
	const upstreams = new Map<string, Promise<UpstreamReleases>>()
	return async (releaseEvidence, upstream) => {
		try {
			const repository = parseGitHubRepositoryUrl(upstream.repositoryUrl)
			const sharedReleases = await readSharedReleases({ upstreams, reader, repository, releaseEvidence, upstream })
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

function readSharedReleases({
	upstreams,
	releaseEvidence,
	upstream,
	reader,
	repository,
}: UpstreamReadOptions & { upstreams: Map<string, Promise<UpstreamReleases>> }): Promise<UpstreamReleases> {
	const repositoryUrl = toGitHubRepositoryUrl(repository)
	releaseEvidence.packageRepositoryUrl = repositoryUrl
	// Share release history within an ecosystem and repository.
	const upstreamKey = `${upstream.ecosystem}:${repositoryUrl.toLowerCase()}`
	const pendingReleases = upstreams.get(upstreamKey)
	if (pendingReleases) {
		return pendingReleases
	}

	// limit the retained release bodies if a selection spans many upstreams
	if (upstreams.size >= 4) {
		upstreams.delete(upstreams.keys().next().value ?? "")
	}
	const upstreamReleases = readUpstreamReleases({ reader, repository, repositoryUrl, ecosystem: upstream.ecosystem })
	upstreams.set(upstreamKey, upstreamReleases)
	return upstreamReleases
}

type SharedEvidenceOptions = UpstreamReadOptions & { sharedReleases: UpstreamReleases; asOf: Date }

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
	if (!releaseDepth.has(releaseDepthKey) && releaseDepth.size >= 256) {
		releaseDepth.delete(releaseDepth.keys().next().value ?? "")
	}
	releaseDepth.set(releaseDepthKey, Math.max(releaseDepth.get(releaseDepthKey) ?? 0, depth))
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
	// bare version tags and root changelogs need a matching single-package manifest. a Go tag names its module's folder
	const needsRoot =
		ecosystem !== "go" &&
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
		const data = Bun.TOML.parse(files.get("pyproject.toml") ?? "")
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
	// add the notes of each release that names a published version. track the versions already seen
	const repositoryUrl = toGitHubRepositoryUrl(repository)
	const releaseNaming =
		upstream.ecosystem === "go"
			? toGoReleaseNaming(releaseEvidence, upstream, sharedReleases)
			: toPackageReleaseNaming(releaseEvidence, upstream, sharedReleases)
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
	// Order PyPI releases with the same comparison used for selecting the latest version.
	const compareVersions = releaseEvidence.ecosystem === "pypi" ? comparePythonVersions : Bun.semver.order
	releaseEvidence.changes.sort((first, second) => compareVersions(first.version, second.version))
}

// Require complete evidence before assigning bare tags to an npm or PyPI package.
function toPackageReleaseNaming(
	{ latestStablePackageVersion }: PackageReleaseEvidence,
	{ packageName, directory }: PackageUpstream,
	sharedReleases: UpstreamReleases,
): ReleaseNaming {
	// a matching root manifest alone does not prove that bare tags belong to this package
	const packageTagPrefix = `${packageName}@`
	const hasSiblingTags = sharedReleases.releases.some(
		({ tagName }) => tagName.includes("@") && !tagName.startsWith(packageTagPrefix),
	)
	const isScoped =
		!!directory || sharedReleases.incomplete || hasSiblingTags || sharedReleases.rootPackage !== packageName

	// a scoped package's own tags start with its name. a bare tag belongs to another package
	return {
		toTagVersion: (tagName) => {
			if (tagName.startsWith(packageTagPrefix)) {
				return tagName.slice(packageTagPrefix.length)
			}
			return isScoped ? "" : tagName.replace(/^v/, "")
		},
		toHeadingVersion: (headingVersionText) => headingVersionText,
		latestTagName: isScoped ? `${packageTagPrefix}${latestStablePackageVersion}` : `v${latestStablePackageVersion}`,
		isChangelogShared: isScoped && !directory,
	}
}

// Go puts a module's folder before the version in its tag. a bare version is always a version of the root module
function toGoReleaseNaming(
	{ latestStablePackageVersion, packageMetadataByVersion }: PackageReleaseEvidence,
	{ directory }: PackageUpstream,
	sharedReleases: UpstreamReleases,
): ReleaseNaming {
	// a release from before the module had a go.mod is listed with a suffix that its tag leaves out
	const tagPrefix = directory ? `${directory}/` : ""
	const toListedVersion = (version: string): string =>
		Object.hasOwn(packageMetadataByVersion, version) ? version : `${version}+incompatible`
	const hasSiblingTags = sharedReleases.releases.some(({ tagName }) => /\/v\d/.test(tagName))
	return {
		toTagVersion: (tagName) => {
			const tagVersion = tagName.startsWith(tagPrefix) ? tagName.slice(tagPrefix.length) : ""
			return isStableVersion(tagVersion) ? toListedVersion(tagVersion) : ""
		},
		toHeadingVersion: (headingVersionText) => toListedVersion(`v${headingVersionText}`),
		latestTagName: `${tagPrefix}${latestStablePackageVersion.replace("+incompatible", "")}`,
		isChangelogShared: !directory && hasSiblingTags,
	}
}

function isPublished(releaseEvidence: PackageReleaseEvidence, packageVersion: string): boolean {
	return (
		(releaseEvidence.ecosystem === "pypi" ? isStablePythonVersion : isStableVersion)(packageVersion) &&
		Object.hasOwn(releaseEvidence.packageMetadataByVersion, packageVersion)
	)
}

async function addChangelog({
	releaseEvidence,
	upstream: { directory },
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
	if (directory && !directory.split("/").every((part) => /^[\w.-]+$/.test(part) && part !== "." && part !== "..")) {
		return
	}

	// read the changelog as it was published with the latest release
	const path = directory ? `${directory}/CHANGELOG.md` : "CHANGELOG.md"
	const publishedCommitSha =
		releaseEvidence.packageMetadataByVersion[releaseEvidence.latestStablePackageVersion]?.gitHead
	const latestTagName = releaseNaming.latestTagName
	const changelog = await readPublishedChangelog({ reader, repository, path, publishedCommitSha, latestTagName })
	if (!changelog) {
		return
	}
	// Let the Python version validator and the published index decide which PyPI headings qualify.
	const python = releaseEvidence.ecosystem === "pypi"
	const boundary = python ? /^#{1,3}\s+(?=\[?v?\d)/m : /^#{1,3}\s+(?=\[?v?\d+\.\d+\.\d+)/m
	const version = python ? /^\[?v?(\d[^\]\s]*)(?:\]|\s|$)/ : /^\[?v?(\d+\.\d+\.\d+)(?:\]|\s|$)/
	for (const section of changelog.text.slice(0, 300000).split(boundary)) {
		const headingVersionText = section.match(version)?.[1]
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
	const tagChangelog = await reader.readChangelog?.(repository, latestTagName, path)
	return tagChangelog ? { ...tagChangelog, commitOrTag: latestTagName } : null
}
