import { swiftRepository, swiftVersion } from "@carlnotes/contracts/swiftPackage"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { fetchPublicUrl } from "@carlnotes/server/publicFetch"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { parseGitHubRepositoryUrl } from "./githubRepositoryUrl"
import type { PackageChangeRead } from "./packageChangeFinder"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader, recordPackageCoverageGap } from "./packageUpstreamEvidence"
import { comparePodVersions, podVersion } from "./packageVersions"
import type { PodSourceReader } from "./podSource"
import { createPublicPackageRecord } from "./publicPackageRecord"
import type { PackageRegistry } from "./registryPackageChanges"
import type { RepositoryReader } from "./repositoryReader"
import { swiftModules } from "./swiftCalls"

const publicSwiftPackages = createPublicPackageRecord()
export const publicPods = createPublicPackageRecord()

export type SwiftRelease = { tag: string; commit: string }
export type SwiftEvidenceReader = PackageRegistry["readEvidence"]

// Collapse aliases only when they resolve to the same commit.
export function swiftTags(
	tags: { name: string; commit: { sha: string } }[],
	toVersion = swiftVersion,
): Map<string, SwiftRelease> {
	const releases = new Map<string, SwiftRelease>()
	const conflicts = new Set<string>()
	for (const { name, commit } of tags) {
		const version = toVersion(name)
		// Ignore malformed tags and incomplete revisions.
		if (!version || !/^[a-f0-9]{40}$/i.test(commit.sha) || conflicts.has(version)) {
			continue
		}
		const prior = releases.get(version)
		if (prior && prior.commit !== commit.sha) {
			releases.delete(version)
			conflicts.add(version)
			// Refuse both aliases after a conflict.
			continue
		}
		releases.set(version, { tag: name, commit: commit.sha })
	}
	return releases
}

// Bind every request, retry and redirect to the approved repository and to this read's lifetime.
function publicReader(coordinate: string, allowed: () => boolean, signal?: AbortSignal): RepositoryReader {
	const prefix = "/repos/" + coordinate.slice("github.com/".length)
	return createGitHubRepositoryReader({
		fetchUrl: async (url, init) => {
			signal?.throwIfAborted()
			const { origin, pathname, username, password } = new URL(url)
			// Compare normalized public paths.
			const path = pathname.toLowerCase()
			if (
				!allowed() ||
				username ||
				password ||
				// Allow only the exact repository path on the GitHub API.
				origin !== "https://api.github.com" ||
				(path !== prefix && !path.startsWith(prefix + "/"))
			) {
				throw Error("Unverified Swift repository location")
			}
			const signals = [init.signal, signal].filter((value): value is AbortSignal => !!value)
			return fetchPublicUrl(url, { ...init, signal: AbortSignal.any(signals) })
		},
	})
}

// Read bounded pages through the same authenticated public GitHub API as release evidence.
async function swiftReleases(
	coordinate: string,
	reader: RepositoryReader,
	ecosystem: SourceOptions["ecosystem"],
): Promise<Map<string, SwiftRelease>> {
	if (swiftRepository(coordinate) !== coordinate || !reader.readTags) {
		throw Error("Invalid Swift repository")
	}
	const repository = parseGitHubRepositoryUrl("https://" + coordinate)
	const tags = []
	// Bound tag pagination even for a changing repository.
	for (let page = 1; page <= 24; page++) {
		const batch = await reader.readTags(repository, page)
		if (!Array.isArray(batch) || batch.length > 100) {
			throw Error("Invalid Swift tag page")
		}
		tags.push(...batch)
		// Stop at the final page.
		if (batch.length < 100) {
			return swiftTags(tags, ecosystem === "cocoapods" ? podVersion : swiftVersion)
		}
	}
	throw Error("Swift tag history exceeds the reader limit")
}

type SourceOptions = {
	name: string
	coordinate: string
	ecosystem: "swift" | "cocoapods"
	asOf: Date
	reader: RepositoryReader
	signal?: AbortSignal
}
// Use Git tags as the version list and the actual release or changelog as evidence for each change.
export async function swiftReleaseEvidence({
	name: packageName,
	coordinate,
	ecosystem,
	asOf,
	reader,
	signal,
}: SourceOptions): Promise<PackageReleaseEvidence> {
	const releases = await swiftReleases(coordinate, reader, ecosystem)
	const versions = [...releases.keys()].sort(comparePodVersions)
	const newest = versions.at(-1)
	if (!newest) {
		throw Error("No stable repository tags")
	}
	// Keep the unmodified spelling for a changelog at a tag without a v prefix.
	const url = "https://" + coordinate
	const evidence: PackageReleaseEvidence = {
		ecosystem,
		url,
		packageRepositoryUrl: url,
		archived: false,
		changes: [],
		latestStablePackageVersion: newest,
		packageMetadataByVersion: Object.fromEntries(versions.map((version) => [version, {}])),
		publishedAtByPackageVersion: {},
		swiftCommits: Object.fromEntries([...releases].map(([version, release]) => [version, release.commit])),
	}
	await createUpstreamEvidenceReader(reader, asOf)(evidence, {
		ecosystem,
		packageName,
		repositoryUrl: url,
		linkedTagName: releases.get(newest)?.tag,
	})
	signal?.throwIfAborted()
	// Never present an undated tag as evidence of a release at a previous evaluation cutoff.
	for (const change of evidence.changes) {
		if (change.publishedAt && Date.parse(change.publishedAt) <= asOf.getTime()) {
			evidence.publishedAtByPackageVersion[change.version] = change.publishedAt
		}
	}
	const verified = versions.filter((version) => evidence.publishedAtByPackageVersion[version])
	// Record the missing release before choosing an older verified tag.
	if (!verified.includes(newest)) {
		recordPackageCoverageGap(evidence, "A Swift tag has no dated release evidence.")
	}
	evidence.latestStablePackageVersion = verified.at(-1) ?? ""
	return evidence
}

const listed = (name: string): boolean => !!swiftModules(name) || publicSwiftPackages.hasName(name)
export function createSwiftRegistry(
	{ isPrivate, asOf = new Date(), loadSwiftEvidence }: PackageChangeRead,
	signal?: AbortSignal,
): PackageRegistry {
	return {
		ecosystem: "swift",
		versionLabel: "Swift release",
		replacementLabel: "Swift package",
		isPublicName: listed,
		isPublicVersion: (dependency) => listed(dependency.packageName),
		readEvidence:
			loadSwiftEvidence ??
			(async (name) => {
				const reader = publicReader(name, () => !isPrivate || listed(name), signal)
				const result = await swiftReleaseEvidence({ name, coordinate: name, ecosystem: "swift", asOf, reader, signal })
				if (!isPrivate && result.swiftCommits) {
					// Keep version proof scoped to this repository.
					publicSwiftPackages.recordVersions(name, new Map(Object.entries(result.swiftCommits)))
				}
				return result
			}),
	}
}

export function createPodRegistry(
	{ isPrivate, asOf = new Date(), loadPodEvidence }: PackageChangeRead,
	readPodSource: PodSourceReader,
	signal?: AbortSignal,
): PackageRegistry {
	const allowed = (packageName: string, packageVersion: string): boolean =>
		!isPrivate || publicPods.hasVersion({ packageName, packageVersion, lockedHash: "podspec" })
	return {
		ecosystem: "cocoapods",
		versionLabel: "pod release",
		replacementLabel: "pod",
		isPublicName: publicPods.hasName,
		isPublicVersion: (dependency) => allowed(dependency.packageName, dependency.installedPackageVersion),
		readEvidence:
			loadPodEvidence ??
			(async (name, versions) => {
				if (!versions.length) {
					throw Error("No installed pod")
				}
				// Bound concurrent requests across installed versions of the same pod.
				const sources = await runWithConcurrency(versions, 4, (version) =>
					readPodSource(name, version, () => allowed(name, version), signal),
				)
				const coordinate = sources[0]?.repository
				if (!coordinate || !sources.every((source) => source?.repository === coordinate)) {
					throw Error("Unverified pod source")
				}
				// An independent public podspec binds the exact release and source before any repository request.
				if (!isPrivate) {
					publicPods.recordVersions(name, new Map(versions.map((version) => [version, "podspec"])))
				}
				const reader = publicReader(coordinate, () => versions.every((version) => allowed(name, version)), signal)
				const evidence = await swiftReleaseEvidence({ name, coordinate, ecosystem: "cocoapods", asOf, reader, signal })
				return verifyPodReleases(evidence, name, coordinate, versions, readPodSource, signal)
			}),
	}
}

// Do not borrow versions from another pod in the same repository.
async function verifyPodReleases(
	evidence: PackageReleaseEvidence,
	name: string,
	coordinate: string,
	installed: string[],
	readPodSource: PodSourceReader,
	signal?: AbortSignal,
): Promise<PackageReleaseEvidence> {
	const versions = Object.keys(evidence.publishedAtByPackageVersion).sort(comparePodVersions).reverse()
	const verified = new Set(installed)
	for (const version of versions.slice(0, 20)) {
		const source = await readPodSource(name, version, () => true, signal).catch(() => undefined)
		if (source?.repository === coordinate) {
			// Accept a tag only after its evidence is verified.
			verified.add(version)
		}
		signal?.throwIfAborted()
	}
	evidence.changes = evidence.changes.filter((change) => verified.has(change.version))
	evidence.latestStablePackageVersion = versions.find((version) => verified.has(version)) ?? ""
	// Report incomplete release coverage alongside verified changes.
	if (verified.size < versions.length) {
		recordPackageCoverageGap(evidence, "Some tags could not be matched to public pod releases.")
	}
	return evidence
}
