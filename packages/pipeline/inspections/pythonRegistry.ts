// Read public distribution metadata only. Never follow an archive or a repository-supplied index.
import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import { isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { z } from "zod"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { type RegistryDocumentCache, readRegistryDocument } from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader, recordPackageCoverageGap } from "./packageUpstreamEvidence"
import { distributionName } from "./pythonProjects"
import { comparePythonVersions, isStablePythonVersion, satisfiesPython } from "./pythonVersions"
import { setNewestEntry } from "./setNewestEntry"

const indexSchema = z.object({
	name: z.string(),
	files: z.array(
		z.object({
			filename: z.string(),
			yanked: z.union([z.boolean(), z.string()]).optional(),
			"upload-time": z.string().nullish(),
			"requires-python": z.string().nullish(),
		}),
	),
})
const projectSchema = z.object({
	info: z.object({
		name: z.string(),
		version: z.string(),
		requires_python: z.string().nullish(),
		description: z.string().nullish(),
		project_urls: z.record(z.string(), z.string()).nullish(),
		classifiers: z.array(z.string()).nullish(),
	}),
})
const pypiDocumentCache: RegistryDocumentCache<unknown> = new Map()
const published = new Map<string, Set<string>>()
const maxBytes = 8_000_000
const publicName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export type PythonEvidenceReader = (
	name: string,
	versions: string[],
	runtimes?: string[],
) => Promise<PackageReleaseEvidence>

export function isPublicPythonRelease(name: string, version: string): boolean {
	return published.get(name)?.has(version) === true
}

async function registryDocument(path: string, signal?: AbortSignal): Promise<unknown> {
	// Limit reads to HTTPS PyPI endpoints.
	signal?.throwIfAborted()
	return readRegistryDocument({
		documentUrl: `https://pypi.org/${path}`,
		requestHeaders: {
			Accept: path.startsWith("simple/") ? "application/vnd.pypi.simple.v1+json" : "application/json",
		},
		parseDocument: (documentText): unknown => JSON.parse(documentText),
		// Bound the size of a read and of a stored document.
		maxBytes,
		documentCache: pypiDocumentCache,
		maxCachedCharacters: 512_000,
		signal,
	})
}

// Distribution filenames use underscores in wheels and may use hyphens in source archives.
function archiveVersion(name: string, filename: string): string | undefined {
	const parts = filename.endsWith(".whl")
		? filename.match(/^([^-]+)-([^-]+)-.+\.whl$/)
		: filename.match(/^(.+)-([^-]+?)\.(?:tar\.gz|zip|tar\.bz2)$/)
	return parts?.[1] && distributionName(parts[1]) === name ? parts[2] : undefined
}

function releaseSection(description: string, version: string): string | undefined {
	const lines = description.split(/\r?\n/)
	const header = /^#{1,5}\s+(?:release\s+)?\[?v?([\d.]+(?:post\d+)?)\]?(?:\s|$)/i
	const index = lines.findIndex((line) => header.exec(line)?.[1] === version)
	if (index < 0) {
		return
	}
	// An unversioned description or another release cannot supply a claim.
	const end = lines.findIndex((line, position) => position > index && header.test(line))
	return lines
		.slice(index + 1, end < 0 ? undefined : end)
		.join("\n")
		.trim()
		.slice(0, 32_000)
}

function isAvailableBy(version: string | undefined, date: string | null | undefined, asOf: Date): version is string {
	return !!version && isStablePythonVersion(version) && Date.parse(date ?? "") <= asOf.getTime()
}
function collectReleases(
	index: z.infer<typeof indexSchema>,
	name: string,
	evidence: PackageReleaseEvidence,
	asOf: Date,
): Map<string, z.infer<typeof indexSchema>["files"]> {
	// Keep a version eligible if at least one non-yanked file was published by the cutoff.
	const releases = new Map<string, typeof index.files>()
	for (const file of index.files) {
		const version = archiveVersion(name, file.filename)
		if (isAvailableBy(version, file["upload-time"], asOf)) {
			releases.getOrInsertComputed(version, () => []).push(file)
		}
	}
	// Prefer the earliest non-withdrawn upload of each release.
	for (const [version, files] of releases) {
		const available = files.filter((file) => file.yanked === false || file.yanked === undefined)
		const first = (available.length ? available : files).sort((left, right) =>
			String(left["upload-time"]).localeCompare(String(right["upload-time"])),
		)[0]
		if (!first?.["upload-time"]) {
			continue
		}
		// Record withdrawal only when every eligible file was yanked.
		evidence.publishedAtByPackageVersion[version] = first["upload-time"]
		evidence.packageMetadataByVersion[version] = {
			engines: { python: first["requires-python"] ?? undefined },
			...(!available.length ? { deprecated: "Release withdrawn on PyPI", isRetracted: true } : {}),
		}
		// Track the newest usable release as of the snapshot.
		if (
			available.length &&
			(!evidence.latestStablePackageVersion || comparePythonVersions(version, evidence.latestStablePackageVersion) > 0)
		) {
			evidence.latestStablePackageVersion = version
		}
	}
	// Return the eligible file groups for metadata lookup.
	return releases
}
function releaseVersions(evidence: PackageReleaseEvidence, versions: string[], runtimes: string[]): Set<string> {
	const releases = new Set(Object.keys(evidence.packageMetadataByVersion))
	// Include the newest compatible target for each declared Python environment.
	const latest = evidence.latestStablePackageVersion
	const selected = new Set([latest, ...versions].filter((version) => releases.has(version)))
	const available = [...releases.keys()]
		.filter((version) => !evidence.packageMetadataByVersion[version]?.isRetracted)
		.sort((a, b) => comparePythonVersions(b, a))
	// Keep exact per-version notes even when the newest release drops support.
	for (const runtime of runtimes) {
		const target = available.find((version) =>
			satisfiesPython(runtime, evidence.packageMetadataByVersion[version]?.engines?.python ?? ""),
		)
		if (target) {
			selected.add(target)
		}
	}

	return selected
}

type ProjectInfo = z.infer<typeof projectSchema>["info"]

async function fetchProjectInfo(name: string, version: string | undefined, signal?: AbortSignal): Promise<ProjectInfo> {
	const path = `pypi/${name}/${version ? `${encodeURIComponent(version)}/` : ""}json`
	const { info } = projectSchema.parse(await registryDocument(path, signal))
	// Reject a mismatched distribution or release.
	if (distributionName(info.name) !== name || (version && info.version !== version)) {
		throw new Error("Mismatched release")
	}
	return info
}

function upstreamRepositoryUrl(project?: ProjectInfo): string | undefined {
	const links = Object.entries(project?.project_urls ?? {})
	const repository = links.find(
		([key, url]) =>
			/^(?:source(?:s| code)?|repository|code|github|homepage|changelog|release notes)$/i.test(key) &&
			/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\/|$)/.test(url),
	)
	// Keep the GitHub owner and repository even when a link targets a changelog.
	return repository?.[1]
		.split("/")
		.slice(0, 5)
		.join("/")
		.replace(/\.git$/, "")
}

type ApplySelectedReleasesOptions = {
	packageName: string
	releaseEvidence: PackageReleaseEvidence
	selectedVersions: Set<string>
	latestReleaseInfo?: ProjectInfo
}

export function createPythonEvidenceReader(
	asOf = new Date(),
	signal?: AbortSignal,
	reader = createGitHubRepositoryReader(),
): PythonEvidenceReader {
	const upstream = createUpstreamEvidenceReader(reader, asOf)
	let metadataUnavailable = false
	async function readInfo(
		name: string,
		evidence: PackageReleaseEvidence,
		version?: string,
	): Promise<ProjectInfo | undefined> {
		// Keep the simple index available throughout a JSON outage.
		if (!metadataUnavailable) {
			try {
				return await fetchProjectInfo(name, version, signal)
			} catch (error) {
				signal?.throwIfAborted()
				metadataUnavailable = isTransientDependency(error, "registry")
			}
		}
		// Report the failed endpoint once per affected distribution.
		const reason = version
			? `Couldn’t verify PyPI release metadata for ${version}.`
			: "Couldn’t verify PyPI project links."
		recordPackageCoverageGap(
			evidence,
			metadataUnavailable ? "PyPI project and release metadata were unavailable." : reason,
		)
	}
	// adds the Python requirement, the deprecation and the notes of each selected release
	async function applySelectedReleases({
		packageName,
		releaseEvidence,
		selectedVersions,
		latestReleaseInfo,
	}: ApplySelectedReleasesOptions): Promise<void> {
		// Request the metadata of at most 12 releases.
		for (const selectedVersion of [...selectedVersions].slice(0, 12)) {
			if (metadataUnavailable) {
				break
			}
			// Reuse the metadata of the newest release.
			const isLatestVersion = selectedVersion === releaseEvidence.latestStablePackageVersion
			const releaseInfo = isLatestVersion
				? latestReleaseInfo
				: await readInfo(packageName, releaseEvidence, selectedVersion)
			// Keep independent versions if one metadata request failed.
			if (releaseInfo) {
				applyReleaseInfo(releaseInfo, selectedVersion, releaseEvidence)
			}
		}
	}
	// return the reader of one distribution
	return async (packageName, versions, runtimes = []) => {
		if (!publicName.test(packageName) || packageName.length > 200) {
			throw new Error("Invalid distribution")
		}
		// Check the normalized identity before using release files.
		const index = indexSchema.parse(await registryDocument(`simple/${packageName}/`, signal))
		if (distributionName(index.name) !== packageName) {
			throw new Error("Mismatched distribution")
		}
		// Initialize public evidence without guessing a stable version.
		const releaseEvidence: PackageReleaseEvidence = {
			ecosystem: "pypi",
			url: toPackagePageUrl("pypi", packageName),
			changes: [],
			archived: false,
			latestStablePackageVersion: "",
			packageMetadataByVersion: {},
			publishedAtByPackageVersion: {},
		}
		const releases = collectReleases(index, packageName, releaseEvidence, asOf)
		// Remember only versions returned by the public index.
		setNewestEntry({ entries: published, maxEntries: 64, key: packageName, value: new Set(releases.keys()) })
		// Read the project's links from the newest release, because the document of a whole project can exceed 10 MB.
		const { latestStablePackageVersion } = releaseEvidence
		const latestReleaseInfo = await readInfo(packageName, releaseEvidence, latestStablePackageVersion || undefined)
		const repositoryUrl = upstreamRepositoryUrl(latestReleaseInfo)
		// Preserve only a documentation root named in this distribution's own metadata.
		releaseEvidence.packageDocumentationUrl = projectDocumentation(latestReleaseInfo)
		await applySelectedReleases({
			packageName,
			releaseEvidence,
			selectedVersions: releaseVersions(releaseEvidence, versions, runtimes),
			latestReleaseInfo,
		})
		// Share GitHub release, changelog and maintenance evidence with other ecosystems.
		if (repositoryUrl) {
			// Share the verified upstream repository with the release reader.
			releaseEvidence.packageRepositoryUrl = repositoryUrl
			await upstream(releaseEvidence, { ecosystem: "pypi", packageName, repositoryUrl })
		}
		signal?.throwIfAborted()
		return releaseEvidence
	}
}

function applyReleaseInfo(info: ProjectInfo, version: string, evidence: PackageReleaseEvidence): void {
	const metadata = evidence.packageMetadataByVersion[version]
	if (!metadata) {
		return
	}
	// Prefer release-specific interpreter requirements.
	if (info.requires_python) {
		metadata.engines = { python: info.requires_python }
	}
	if (info.classifiers?.includes("Development Status :: 7 - Inactive")) {
		metadata.deprecated = "The maintainer marked this package as inactive"
	}
	// read the replacement from a public PyPI link
	const replacement = Object.entries(info.project_urls ?? {}).find(([label]) =>
		/^(?:replacement|successor)$/i.test(label),
	)?.[1]
	const alternative = replacement?.match(/^https:\/\/pypi\.org\/project\/([A-Za-z0-9_.-]+)\/?$/)?.[1]
	if (metadata.deprecated && alternative) {
		metadata.replacementPackageName = distributionName(alternative)
	}
	// Keep only explicitly versioned release notes.
	const section = releaseSection(info.description ?? "", version)
	if (section) {
		evidence.changes.push({
			version,
			text: section,
			url: `${evidence.url}/${version}/`,
			publishedAt: evidence.publishedAtByPackageVersion[version],
		})
	}
}

// Use the package's own documentation directory when PyPI links its changelog directly.
function projectDocumentation(project?: ProjectInfo) {
	const links = Object.entries(project?.project_urls ?? {})
	const docs = links.find(([label]) => /^(?:documentation|docs)$/i.test(label))?.[1]
	if (docs) {
		return docs
	}
	// Restrict the fallback to the directory of an explicit changelog page.
	const changelog = links.find(([label]) => /^changelog$/i.test(label))?.[1]
	if (changelog && /^https:\/\/[a-zA-Z0-9.-]+\/[\w./-]*changelog\.html$/i.test(changelog)) {
		return new URL(".", changelog).href
	}
}
