import { z } from "zod"
import { createGitHubRepositoryReader, parseGitHubRepositoryUrl } from "./githubRepositoryReader"
import { type NpmPackageMetadata, readNpmMetadata } from "./npmRegistry"
import {
	type RepositoryName,
	RepositoryReadError,
	type RepositoryReader,
	type RepositoryRelease,
} from "./repositoryReader"

export type PackageReleaseEvidence = {
	// describe release history and coverage
	packageRepositoryUrl?: string
	latestStablePackageVersion: string
	incomplete?: boolean
	packageCoverageReasons?: string[]
	packageMetadataByVersion: NpmPackageMetadata["versions"]
	publishedAtByPackageVersion: Record<string, string>
	// record the source and maintenance status
	url: string
	changes: { version: string; text: string; url: string; publishedAt?: string | null }[]
	archived: boolean
	maintenance?: string
	// link replacement reviews and measurements
	reviewedReplacementPackageVersion?: string
	packageReplacementReviewUrl?: string
	measurement?: { installedPackageMeasurement: number; replacementPackageMeasurement: number; benchmarkMetric: string }
	replacementPackageName?: string
}

type UpstreamReleases = {
	archived: boolean
	incomplete: boolean
	packageCoverageReasons?: string[]
	releases: RepositoryRelease[]
	maintenance?: Promise<string | undefined>
	rootPackage?: string
}

// Raw errors can contain provider details. Only reviewed explanations belong in the report.
function recordPackageCoverageGap(
	coverage: Pick<PackageReleaseEvidence, "incomplete" | "packageCoverageReasons">,
	packageCoverageReason: string,
): void {
	coverage.incomplete = true
	coverage.packageCoverageReasons ??= []
	coverage.packageCoverageReasons.push(packageCoverageReason)
}

/** Packages from one monorepo share public release pages for this inspection only. */
export function createPackageReleaseEvidenceReader(
	reader = createGitHubRepositoryReader(),
	asOf = new Date(),
): (name: string) => Promise<PackageReleaseEvidence> {
	const upstreams = new Map<string, Promise<UpstreamReleases>>()
	return (name) => readPackageReleaseEvidence(name, reader, upstreams, asOf)
}

function latestStablePackageVersionAt(packageMetadata: NpmPackageMetadata, asOf: Date): string {
	// A retry may see a newer registry tag than the original inspection.
	const latestTag = packageMetadata["dist-tags"].latest
	return !/^\d+\.\d+\.\d+$/.test(latestTag) || !(Date.parse(packageMetadata.time[latestTag] ?? "") <= asOf.getTime())
		? (Object.keys(packageMetadata.versions)
				.filter(
					(packageVersion) =>
						/^\d+\.\d+\.\d+$/.test(packageVersion) &&
						Date.parse(packageMetadata.time[packageVersion] ?? "") <= asOf.getTime(),
				)
				.sort(Bun.semver.order)
				.at(-1) ?? latestTag)
		: latestTag
}

async function readPackageReleaseEvidence(
	name: string,
	reader: RepositoryReader,
	upstreams: Map<string, Promise<UpstreamReleases>>,
	asOf: Date,
): Promise<PackageReleaseEvidence> {
	// keep registry requests independent from repository authorization
	const packageMetadata = await readNpmMetadata(name)
	const latestStablePackageVersion = latestStablePackageVersionAt(packageMetadata, asOf)
	const source: PackageReleaseEvidence = {
		latestStablePackageVersion,
		packageMetadataByVersion: packageMetadata.versions,
		publishedAtByPackageVersion: packageMetadata.time,
		url: `https://www.npmjs.com/package/${name}`,
		changes: [],
		archived: false,
	}
	const upstream =
		typeof packageMetadata.repository === "string" ? packageMetadata.repository : packageMetadata.repository?.url
	if (!upstream) {
		return source
	}
	// bind release tags to one upstream package
	const repositoryUrl = upstream
		.replace(/^git\+/, "")
		.replace(/^git:\/\//, "https://")
		.replace(/\.git$/, "")
	// resolve the package directory and repository
	const directory = typeof packageMetadata.repository === "object" ? packageMetadata.repository.directory : undefined
	try {
		const repository = parseGitHubRepositoryUrl(repositoryUrl)
		const base = `https://github.com/${repository.githubOwner}/${repository.githubName}`
		source.packageRepositoryUrl = base
		// look up a shared upstream request
		const key = base.toLowerCase()
		let pending = upstreams.get(key)
		if (!pending) {
			// Bound retained release bodies when a selection spans many upstreams.
			if (upstreams.size >= 4) {
				upstreams.delete(upstreams.keys().next().value ?? "")
			}
			// remember the pending read
			pending = readUpstreamReleases(reader, repository, base)
			upstreams.set(key, pending)
		}
		// apply shared release and coverage information
		const shared = await pending
		source.archived = shared.archived
		if (shared.incomplete) {
			source.incomplete = true
			source.packageCoverageReasons = [...(shared.packageCoverageReasons ?? [])]
		}
		// check the age of the latest release
		const latestDate = Date.parse(source.publishedAtByPackageVersion[source.latestStablePackageVersion] ?? "")
		if (latestDate < asOf.getTime() - 365 * 86400000) {
			shared.maintenance ??= reader.readMaintenanceDate?.(repository)
			// record maintenance coverage
			source.maintenance = await shared.maintenance?.catch(() => {
				recordPackageCoverageGap(source, "Couldn’t verify the last maintenance commit.")
				return undefined
			})
		}
		// attach release evidence and remaining gaps
		await addReleaseEvidence({ source, reader, repository, shared, name, directory, asOf }).catch(() => {
			recordPackageCoverageGap(source, "Couldn’t read the package changelog at the published commit or tag.")
		})
	} catch (error) {
		// keep independently verified npm deprecations when GitHub cannot supply release evidence
		recordPackageCoverageGap(
			source,
			error instanceof RepositoryReadError && error.failure === "notGitHubRepositoryUrl"
				? "The listed repository isn’t a supported GitHub URL."
				: "Couldn’t read the upstream GitHub repository.",
		)
	}

	return source
}

const releaseDepth = new Map<string, number>()

/** Rechecks earlier release pages and reads up to three more pages per visit. */
export async function readReleasePages(
	reader: RepositoryReader,
	repository: RepositoryName,
	coverage?: Pick<PackageReleaseEvidence, "incomplete" | "packageCoverageReasons">,
): Promise<RepositoryRelease[]> {
	// bound both the number of cached cursors and the work for any one repository
	const key = JSON.stringify([repository.githubOwner, repository.githubName])
	const limit = Math.min(24, (releaseDepth.get(key) ?? 0) + 3)
	const pages: RepositoryRelease[] = []
	for (let page = 1; page <= limit; page++) {
		// if an older page fails, keep the newer verified notes and retry that page on the next visit
		const releases = await reader.readReleases(repository, 100, page).catch(() => null)
		if (!releases) {
			if (coverage) {
				recordPackageCoverageGap(coverage, `Couldn’t read GitHub release page ${page}.`)
			}
			break
		}
		pages.push(...releases)
		// Another page could reveal package-specific tags in what looks like a single-package history.
		if (coverage && page === limit && releases.length === 100) {
			recordPackageCoverageGap(coverage, `Reached the GitHub history limit of ${pages.length} releases.`)
		}
		if (releases.length < 100) {
			// Keep the verified depth so an unchanged long history stays visible on the next read.
			break
		}
	}

	rememberReleaseDepth(key, Math.floor(pages.length / 100))
	return pages
}

// A slower visit must not undo progress made by another inspection.
function rememberReleaseDepth(key: string, depth: number): void {
	if (!releaseDepth.has(key) && releaseDepth.size >= 256) {
		releaseDepth.delete(releaseDepth.keys().next().value ?? "")
	}
	releaseDepth.set(key, Math.max(releaseDepth.get(key) ?? 0, depth))
}

// Keep page failures with the releases so every sibling reports the same coverage.
async function readUpstreamReleases(
	reader: RepositoryReader,
	repository: RepositoryName,
	base: string,
): Promise<UpstreamReleases> {
	const info = await reader.readRepository(base)
	const coverage: Pick<UpstreamReleases, "incomplete" | "packageCoverageReasons"> = { incomplete: false }
	const releases = await readReleasePages(reader, repository, coverage)
	// Bare version tags and root changelogs need a matching single-package manifest.
	const needsRoot =
		!coverage.incomplete && (releases.length === 0 || releases.some((release) => !release.tagName.includes("@")))
	// load root metadata only when needed
	const rootPackage = needsRoot
		? await readRootPackage(reader, info).catch(() => {
				// report an incomplete root lookup
				recordPackageCoverageGap(coverage, "Couldn’t verify the upstream root package.json for unscoped release tags.")
				return undefined
			})
		: undefined
	return { archived: info.isArchived, ...coverage, releases, rootPackage }
}

async function readRootPackage(
	reader: RepositoryReader,
	repository: RepositoryName & { defaultBranch: string },
): Promise<string | undefined> {
	const commit = await reader.readDefaultBranchCommit(repository)
	const files = await reader.readFiles(repository, commit, ["package.json"])
	const manifest = z
		.object({ name: z.string(), workspaces: z.unknown().optional() })
		.parse(JSON.parse(files.get("package.json") ?? "null"))
	return manifest.workspaces === undefined ? manifest.name : undefined
}

// A partial history cannot establish ownership of a bare release tag.
async function addReleaseEvidence({
	source,
	reader,
	repository,
	shared,
	name,
	directory,
	asOf,
}: {
	source: PackageReleaseEvidence
	reader: RepositoryReader
	repository: RepositoryName
	shared: UpstreamReleases
	// scope the evidence by package and date
	name: string
	directory?: string
	asOf: Date
}): Promise<void> {
	// build the repository link
	const base = ["https://github.com", repository.githubOwner, repository.githubName].join("/")
	// A matching root manifest alone does not prove that bare tags belong to this package.
	const hasSiblingTags = shared.releases.some(
		({ tagName }) => tagName.includes("@") && !tagName.startsWith(name.concat("@")),
	)
	// track the versions already seen
	const scoped = !!directory || shared.incomplete || hasSiblingTags || shared.rootPackage !== name
	const seen = new Set<string>()
	for (const { tagName: tag, body, publishedAt } of shared.releases) {
		// skip releases outside the time window
		if (!publishedAt || !(Date.parse(publishedAt) <= asOf.getTime())) {
			continue
		}
		// match tags to published versions
		const packageVersion = releaseVersion(tag, name, scoped)
		if (!isPublished(source, packageVersion) || !body.trim() || seen.has(packageVersion)) {
			continue
		}
		// record the release once
		seen.add(packageVersion)
		source.changes.push({
			version: packageVersion,
			publishedAt,
			text: body.slice(0, 12000),
			url: `${base}/releases/tag/${encodeURIComponent(tag)}`,
		})
	}
	// A root changelog cannot attribute a shared version to one package.
	if (
		(!scoped || directory) &&
		(!seen.has(source.latestStablePackageVersion) || seen.size < Object.keys(source.packageMetadataByVersion).length)
	) {
		await addChangelog(
			source,
			reader,
			repository,
			base,
			directory,
			scoped ? `${name}@${source.latestStablePackageVersion}` : `v${source.latestStablePackageVersion}`,
			seen,
		)
	}
	source.changes.sort((a, b) => Bun.semver.order(a.version, b.version))
}

function isPublished(source: PackageReleaseEvidence, packageVersion: string): boolean {
	return /^\d+\.\d+\.\d+$/.test(packageVersion) && Object.hasOwn(source.packageMetadataByVersion, packageVersion)
}

async function addChangelog(
	source: PackageReleaseEvidence,
	reader: RepositoryReader,
	repository: RepositoryName,
	base: string,
	directory: string | undefined,
	tag: string,
	seen: Set<string>,
): Promise<void> {
	if (!reader.readChangelog || !isPublished(source, source.latestStablePackageVersion)) {
		return
	}
	if (directory && !directory.split("/").every((part) => /^[\w.-]+$/.test(part) && part !== "." && part !== "..")) {
		return
	}
	const path = directory ? `${directory}/CHANGELOG.md` : "CHANGELOG.md"
	// Prefer the published commit when the package shares its repository's release tags.
	const publishedCommitSha = source.packageMetadataByVersion[source.latestStablePackageVersion]?.gitHead
	const commitChangelog =
		publishedCommitSha && /^[a-f0-9]{40}$/i.test(publishedCommitSha)
			? await reader.readChangelog(repository, publishedCommitSha, path).catch(() => undefined)
			: undefined
	// A published commit can be missing from the upstream repository. Keep the release tag as a fallback.
	const changelogCommitOrTag = commitChangelog && publishedCommitSha ? publishedCommitSha : tag
	const changelog = commitChangelog ?? (await reader.readChangelog(repository, tag, path))
	if (!changelog) {
		return
	}
	// split the changelog into version sections
	const sections = changelog.text.slice(0, 300000).split(/^#{1,3}\s+(?=\[?v?\d+\.\d+\.\d+)/m)
	for (const section of sections) {
		const packageVersion = section.match(/^\[?v?(\d+\.\d+\.\d+)(?:\]|\s|$)/)?.[1]
		// skip missing or ineligible versions
		if (!packageVersion || !isPublished(source, packageVersion) || seen.has(packageVersion)) {
			continue
		}
		// record changes for the accepted version
		seen.add(packageVersion)
		source.changes.push({
			version: packageVersion,
			publishedAt: changelog.committedAt,
			text: section.slice(0, 12000),
			url: `${base}/blob/${encodeURIComponent(changelogCommitOrTag)}/${path}`,
		})
	}
}

function releaseVersion(tag: string, name: string, scoped: boolean): string {
	if (tag.startsWith(`${name}@`)) {
		return tag.slice(name.length + 1)
	}
	return scoped ? "" : tag.replace(/^v/, "")
}
