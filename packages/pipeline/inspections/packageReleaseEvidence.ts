import { z } from "zod"
import { createGitHubRepositoryReader, parseGitHubRepositoryUrl } from "./githubRepositoryReader"
import { type NpmPackageMetadata, readNpmMetadata } from "./npmRegistry"
import type { PackageDependency } from "./packageDependencies"
import type { RepositoryName, RepositoryReader, RepositoryRelease } from "./repositoryReader"

export type PackageReleaseEvidence = {
	packageRepositoryUrl?: string
	latestStablePackageVersion: string
	incomplete?: boolean
	packageMetadataByVersion: NpmPackageMetadata["versions"]
	publishedAtByPackageVersion: Record<string, string>
	url: string
	changes: { version: string; text: string; url: string; publishedAt?: string | null }[]
	archived: boolean
	maintenance?: string
	reviewedReplacementPackageVersion?: string
	packageReplacementReviewUrl?: string
	measurement?: { installedPackageMeasurement: number; replacementPackageMeasurement: number; benchmarkMetric: string }
	replacementPackageName?: string
}

type UpstreamReleases = {
	archived: boolean
	incomplete: boolean
	releases: RepositoryRelease[]
	maintenance?: Promise<string | undefined>
	rootPackage?: string
}

/** Packages from one monorepo share public release pages for this inspection only. */
export function createPackageReleaseEvidenceReader(
	reader = createGitHubRepositoryReader(),
	asOf = new Date(),
): (name: string) => Promise<PackageReleaseEvidence> {
	const upstreams = new Map<string, Promise<UpstreamReleases>>()
	return (name) => readPackageReleaseEvidence(name, reader, upstreams, asOf)
}

async function readPackageReleaseEvidence(
	name: string,
	reader: RepositoryReader,
	upstreams: Map<string, Promise<UpstreamReleases>>,
	asOf: Date,
): Promise<PackageReleaseEvidence> {
	// keep registry requests independent from repository authorization
	const packageMetadata = await readNpmMetadata(name)
	// A retry may see a newer registry tag than the original inspection.
	const latestTag = packageMetadata["dist-tags"].latest
	const latestStablePackageVersion =
		!/^\d+\.\d+\.\d+$/.test(latestTag) || !(Date.parse(packageMetadata.time[latestTag] ?? "") <= asOf.getTime())
			? (Object.keys(packageMetadata.versions)
					.filter(
						(packageVersion) =>
							/^\d+\.\d+\.\d+$/.test(packageVersion) &&
							Date.parse(packageMetadata.time[packageVersion] ?? "") <= asOf.getTime(),
					)
					.sort(Bun.semver.order)
					.at(-1) ?? latestTag)
			: latestTag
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
	const directory = typeof packageMetadata.repository === "object" ? packageMetadata.repository.directory : undefined
	try {
		const repository = parseGitHubRepositoryUrl(repositoryUrl)
		const base = `https://github.com/${repository.githubOwner}/${repository.githubName}`
		source.packageRepositoryUrl = base
		const key = base.toLowerCase()
		let pending = upstreams.get(key)
		if (!pending) {
			// Bound retained release bodies when a selection spans many upstreams.
			if (upstreams.size >= 4) {
				upstreams.delete(upstreams.keys().next().value ?? "")
			}
			pending = readUpstreamReleases(reader, repository, base)
			upstreams.set(key, pending)
		}
		const shared = await pending
		source.archived = shared.archived
		if (shared.incomplete) {
			source.incomplete = true
		}
		const latestDate = Date.parse(source.publishedAtByPackageVersion[source.latestStablePackageVersion] ?? "")
		if (latestDate < asOf.getTime() - 365 * 86400000) {
			shared.maintenance ??= reader.readMaintenanceDate?.(repository)
			source.maintenance = await shared.maintenance?.catch(() => {
				source.incomplete = true
				return undefined
			})
		}
		await addReleaseEvidence({ source, reader, repository, shared, name, directory, asOf })
	} catch {
		// Keep independently verified npm deprecations if the upstream repository is unavailable.
		source.incomplete = true
	}

	return source
}

/** Checks support at the repository's minimum runtime and installed peer versions. */
export function supportsRelease(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	targetPackageVersion: string,
): boolean {
	const entry = source.packageMetadataByVersion[targetPackageVersion]
	if (!entry || entry.deprecated || !supportsRuntime(dependency, entry.engines)) {
		return false
	}
	return Object.entries(entry.peerDependencies ?? {}).every(([peer, range]) => {
		const installed = dependency.peers[peer] ?? dependency.readInstalledPeer?.(peer)
		if (installed === null) {
			return false
		}
		return installed
			? Bun.semver.satisfies(installed, range)
			: entry.peerDependenciesMeta?.[peer]?.optional === true && !dependency.unresolvedPeers?.has(peer)
	})
}

// Clamp to the last day of the target month, including leap years.
function monthsBefore(now: Date, months: number): number {
	const date = new Date(now)
	const day = date.getUTCDate()
	date.setUTCMonth(date.getUTCMonth() - months, 1)
	const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
	return date.setUTCDate(Math.min(day, last.getUTCDate()))
}

/** Requires the named npm package, a stable supported version and evidence of maintenance at the time of the read. */
export function selectMaintainedPackageVersion(
	dependency: PackageDependency,
	replacementPackageName: string,
	replacementEvidence: PackageReleaseEvidence,
	now: Date,
	canUseEarlierVersion: boolean,
): string | undefined {
	if (
		replacementEvidence.url !== `https://www.npmjs.com/package/${replacementPackageName}` ||
		replacementPackageName === dependency.packageName ||
		replacementEvidence.archived ||
		replacementEvidence.incomplete
	) {
		return
	}
	// A named successor may still publish a compatible maintenance line alongside its latest major.
	const latestStablePackageVersion = replacementEvidence.latestStablePackageVersion
	const lastCommitTime = Date.parse(replacementEvidence.maintenance ?? "")
	const hasRecentCommit = lastCommitTime >= monthsBefore(now, 6) && lastCommitTime <= now.getTime()
	const releaseCutoff = monthsBefore(now, 12)
	const isSupportedVersion = (packageVersion: string): boolean => {
		const releaseTime = Date.parse(replacementEvidence.publishedAtByPackageVersion[packageVersion] ?? "")
		return (
			/^\d+\.\d+\.\d+$/.test(packageVersion) &&
			releaseTime <= now.getTime() &&
			(releaseTime >= releaseCutoff || hasRecentCommit) &&
			supportsRelease(dependency, replacementEvidence, packageVersion)
		)
	}
	if (isSupportedVersion(latestStablePackageVersion)) {
		return latestStablePackageVersion
	}
	if (canUseEarlierVersion && /^\d+\.\d+\.\d+$/.test(latestStablePackageVersion)) {
		return Object.keys(replacementEvidence.packageMetadataByVersion)
			.filter(
				(packageVersion) =>
					isSupportedVersion(packageVersion) && Bun.semver.order(packageVersion, latestStablePackageVersion) < 0,
			)
			.sort(Bun.semver.order)
			.at(-1)
	}
}

/** Requires a documented trigger even when an alternative is already known. */
export function toPackageReplacementReason(
	source: PackageReleaseEvidence,
	installedPackageVersion: string,
	now: Date,
): string | null {
	// compare calendar months at the inspection date
	const since = (months: number): number => monthsBefore(now, months)
	const retired = source.packageMetadataByVersion[installedPackageVersion]?.deprecated
	if (retired) {
		return `Author deprecation: ${retired}`
	}
	if (source.archived) {
		return "The upstream repository is archived."
	}
	const publishedAtByPackageVersion = Object.keys(source.packageMetadataByVersion)
		.filter((v) => /^\d+\.\d+\.\d+$/.test(v))
		.map((v) => Date.parse(source.publishedAtByPackageVersion[v] ?? ""))
		.filter((date) => !(date > now.getTime()))
	if (
		!source.incomplete &&
		publishedAtByPackageVersion.length &&
		Object.hasOwn(source.packageMetadataByVersion, source.latestStablePackageVersion) &&
		publishedAtByPackageVersion.every((date) => date <= since(24)) &&
		source.maintenance &&
		Date.parse(source.maintenance) <= since(12)
	) {
		return `No stable release in 24 months (last released ${new Date(Math.max(...publishedAtByPackageVersion)).toISOString().slice(0, 10)}) and no maintenance commit in 12 months (last commit ${source.maintenance.slice(0, 10)}).`
	}
	const cost = source.measurement
	if (
		cost?.benchmarkMetric.trim() &&
		Number.isFinite(cost.installedPackageMeasurement) &&
		cost.installedPackageMeasurement > 0 &&
		cost.replacementPackageMeasurement >= 0 &&
		cost.replacementPackageMeasurement <= 0.9 * cost.installedPackageMeasurement
	) {
		return `${cost.benchmarkMetric} improves from ${cost.installedPackageMeasurement} to ${cost.replacementPackageMeasurement}`
	}
	return null
}

const releaseDepth = new Map<string, number>()

/** Rechecks earlier release pages and reads up to three more pages per visit. */
export async function readReleasePages(
	reader: RepositoryReader,
	repository: RepositoryName,
	coverage?: Pick<PackageReleaseEvidence, "incomplete">,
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
				coverage.incomplete = true
			}
			break
		}
		pages.push(...releases)
		// Another page could reveal package-specific tags in what looks like a single-package history.
		if (coverage && page === limit && releases.length === 100) {
			coverage.incomplete = true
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
	const coverage = { incomplete: false }
	const releases = await readReleasePages(reader, repository, coverage)
	// Bare version tags and root changelogs need a matching single-package manifest.
	const needsRoot =
		!coverage.incomplete && (releases.length === 0 || releases.some((release) => !release.tagName.includes("@")))
	const rootPackage = needsRoot
		? await readRootPackage(reader, info).catch(() => {
				coverage.incomplete = true
				return undefined
			})
		: undefined
	return { archived: info.isArchived, incomplete: coverage.incomplete, releases, rootPackage }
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
	name: string
	directory?: string
	asOf: Date
}): Promise<void> {
	const base = ["https://github.com", repository.githubOwner, repository.githubName].join("/")
	// A matching root manifest alone does not prove that bare tags belong to this package.
	const hasSiblingTags = shared.releases.some(
		({ tagName }) => tagName.includes("@") && !tagName.startsWith(name.concat("@")),
	)
	const scoped = !!directory || shared.incomplete || hasSiblingTags || shared.rootPackage !== name
	const seen = new Set<string>()
	for (const { tagName: tag, body, publishedAt } of shared.releases) {
		if (!publishedAt || !(Date.parse(publishedAt) <= asOf.getTime())) {
			continue
		}
		const packageVersion = releaseVersion(tag, name, scoped)
		if (!isPublished(source, packageVersion) || !body.trim() || seen.has(packageVersion)) {
			continue
		}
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
	const sections = changelog.text.slice(0, 300000).split(/^#{1,3}\s+(?=\[?v?\d+\.\d+\.\d+)/m)
	for (const section of sections) {
		const packageVersion = section.match(/^\[?v?(\d+\.\d+\.\d+)(?:\]|\s|$)/)?.[1]
		if (!packageVersion || !isPublished(source, packageVersion) || seen.has(packageVersion)) {
			continue
		}
		seen.add(packageVersion)
		source.changes.push({
			version: packageVersion,
			publishedAt: changelog.committedAt,
			text: section.slice(0, 12000),
			url: `${base}/blob/${encodeURIComponent(changelogCommitOrTag)}/${path}`,
		})
	}
}

function supportsRuntime(dependency: PackageDependency, engines?: { node?: string; bun?: string }): boolean {
	if (dependency.bun) {
		return (!engines?.node || !!engines.bun) && Bun.semver.satisfies(dependency.bun, engines?.bun ?? "*")
	}
	return (
		!!dependency.node &&
		(!engines?.bun || !!engines.node) &&
		Bun.semver.satisfies(dependency.node, engines?.node ?? "*")
	)
}

function releaseVersion(tag: string, name: string, scoped: boolean): string {
	if (tag.startsWith(`${name}@`)) {
		return tag.slice(name.length + 1)
	}
	return scoped ? "" : tag.replace(/^v/, "")
}
