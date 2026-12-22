// Read public distribution metadata only. Never follow an archive or a repository-supplied index.
import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import { isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { readBoundedBody } from "@carlnotes/server/publicFetch"
import { z } from "zod"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { fetchRegistryResponse } from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader, recordPackageCoverageGap } from "./packageUpstreamEvidence"
import { distributionName } from "./pythonProjects"
import { comparePythonVersions, isStablePythonVersion, satisfiesPython } from "./pythonVersions"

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
const cache = new Map<string, { tag: string; text: string }>()
const published = new Map<string, Set<string>>()
const maxBytes = 8_000_000
const publicName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export type PythonEvidenceReader = (
	name: string,
	versions: string[],
	runtimes?: string[],
) => Promise<PackageReleaseEvidence>

function rememberPublished(name: string, versions: Set<string>): void {
	if (published.size >= 64) {
		published.delete(published.keys().next().value ?? "")
	}
	// Remember only versions returned by the public index.
	published.set(name, versions)
}
export function isPublicPythonRelease(name: string, version: string): boolean {
	return published.get(name)?.has(version) === true
}

async function registryDocument(path: string, signal?: AbortSignal): Promise<unknown> {
	// Limit reads to HTTPS PyPI endpoints and revalidate the bounded cache.
	signal?.throwIfAborted()
	const url = `https://pypi.org/${path}`
	const cached = cache.get(path)
	const headers: Record<string, string> = {
		Accept: path.startsWith("simple/") ? "application/vnd.pypi.simple.v1+json" : "application/json",
	}
	if (cached) {
		headers["If-None-Match"] = cached.tag
	}
	const response = await fetchRegistryResponse(url, headers, signal)
	// Use cached content only after revalidation.
	if (response.status === 304 && cached) {
		return JSON.parse(cached.text)
	}
	if (!response.ok) {
		await response.body?.cancel()
		throw Object.assign(new Error("PyPI metadata unavailable"), { status: response.status })
	}
	// Never retain an unbounded response or log response content.
	const text = await readBoundedBody({ response, label: "PyPI metadata", maxBytes })
	const data: unknown = JSON.parse(text)
	const tag = response.headers.get("etag")
	if (tag && text.length <= 512_000) {
		// Bound the number and size of stored responses.
		if (cache.size >= 32) {
			cache.delete(cache.keys().next().value ?? "")
		}
		cache.set(path, { tag, text })
	}
	return data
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
			/^(?:source(?: code)?|repository|code|github|homepage|changelog|release notes)$/i.test(key) &&
			/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\/|$)/.test(url),
	)
	// Keep the GitHub owner and repository even when a link targets a changelog.
	return repository?.[1]
		.split("/")
		.slice(0, 5)
		.join("/")
		.replace(/\.git$/, "")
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
	return async (name, versions, runtimes = []) => {
		if (!publicName.test(name) || name.length > 200) {
			throw new Error("Invalid distribution")
		}
		// Check the normalized identity before using release files.
		const index = indexSchema.parse(await registryDocument(`simple/${name}/`, signal))
		if (distributionName(index.name) !== name) {
			throw new Error("Mismatched distribution")
		}
		// Initialize public evidence without guessing a stable version.
		const evidence: PackageReleaseEvidence = {
			ecosystem: "pypi",
			url: toPackagePageUrl("pypi", name),
			changes: [],
			archived: false,
			latestStablePackageVersion: "",
			packageMetadataByVersion: {},
			publishedAtByPackageVersion: {},
		}
		const releases = collectReleases(index, name, evidence, asOf)
		rememberPublished(name, new Set(releases.keys()))
		// Inspect only named public metadata and version-specific notes. Keep the index on a partial outage.
		const project = await readInfo(name, evidence)
		const repositoryUrl = upstreamRepositoryUrl(project)
		const selected = releaseVersions(evidence, versions, runtimes)
		// Keep the existing bound on metadata requests.
		for (const version of [...selected].slice(0, 12)) {
			if (metadataUnavailable) {
				break
			}
			const info = await readInfo(name, evidence, version)
			// Keep independent versions if one metadata request failed.
			if (info) {
				applyReleaseInfo(info, version, evidence)
			}
		}
		// Share GitHub release, changelog and maintenance evidence with other ecosystems.
		if (repositoryUrl) {
			// Share the verified upstream repository with the release reader.
			evidence.packageRepositoryUrl = repositoryUrl
			await upstream(evidence, { ecosystem: "pypi", packageName: name, repositoryUrl })
		}
		signal?.throwIfAborted()
		return evidence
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
