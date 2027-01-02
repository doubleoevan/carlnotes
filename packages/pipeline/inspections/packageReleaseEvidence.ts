import { type InspectionPackageChange, toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import type { NeededGem } from "./gemfileLock"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { toHttpsRepositoryUrl } from "./githubRepositoryUrl"
import { type NpmPackageMetadata, readNpmMetadata } from "./npmRegistry"
import type { NugetDependencyGroup } from "./nugetDependencyGroups"
import { createUpstreamEvidenceReader, type PackageUpstream } from "./packageUpstreamEvidence"
import { isStableVersion } from "./packageVersions"

// what a registry says about one version. a field that an ecosystem does not have is left out
type PackageVersionMetadata = Omit<NpmPackageMetadata["versions"][string], "engines"> & {
	// the runtimes that the release supports. Go, Rust and Java name the earliest version, and Composer names a range
	engines?: {
		node?: string
		bun?: string
		go?: string
		python?: string
		rust?: string
		java?: number
		php?: string
		// the target frameworks of a NuGet release, with the packages that it needs for each
		dotnet?: NugetDependencyGroup[]
		// the requirements of a gem's release for Ruby, with the gems that it needs
		ruby?: { versionRequirements: string[]; neededGems: NeededGem[] }
	}
	// the author took this release back. the rest of the package stays supported
	isRetracted?: boolean
	// Bind a maintainer's successor to the release that advertised it.
	replacementPackageName?: string
	// the version of the successor that a relocated Maven package names
	replacementPackageVersion?: string
}

export type PackageReleaseEvidence = {
	swiftCommits?: Record<string, string>
	// the ecosystem whose version rules order the releases. an npm package and a Go module share one set of rules
	ecosystem?: "pypi" | "maven" | "composer" | "nuget" | "rubygems" | "swift" | "cocoapods"
	// describe release history and coverage
	packageRepositoryUrl?: string
	packageDocumentationUrl?: string
	latestStablePackageVersion: string
	incomplete?: boolean
	packageCoverageReasons?: string[]
	packageMetadataByVersion: Record<string, PackageVersionMetadata>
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

/**
 * Returns the runtimes that a change's new version supports, or undefined if the workspace has no such change.
 */
type ReleaseEngines = [string, PackageVersionMetadata["engines"]][]
export type ReleaseEnginesReader = ((
	packageChange: Pick<InspectionPackageChange, "targetPackageVersion" | "replacementPackageVersion">,
) => PackageVersionMetadata["engines"]) & { savedVersions?: { releases: ReleaseEngines; replacements: ReleaseEngines } }

type CreateReleaseEnginesReaderOptions = {
	// the changes that the reader is asked about
	packageChanges: InspectionPackageChange[]
	releaseEvidence: PackageReleaseEvidence
	replacementEvidence: PackageReleaseEvidence | null
}

/**
 * Creates the reader of the runtimes that the new versions of a package's changes support. The reader keeps nothing of
 * the other releases, so they are freed once the package's changes are collected.
 */
export function createReleaseEnginesReader({
	packageChanges,
	releaseEvidence: { packageMetadataByVersion },
	replacementEvidence,
}: CreateReleaseEnginesReaderOptions): ReleaseEnginesReader {
	const enginesByVersion = new Map<string, PackageVersionMetadata["engines"]>()
	const replacementEnginesByVersion = new Map<string, PackageVersionMetadata["engines"]>()

	// a change moves to a release of the replacement or to one of the package itself. a release can name no runtime
	for (const { replacementPackageVersion, targetPackageVersion = "" } of packageChanges) {
		if (replacementPackageVersion) {
			const replacementMetadata = replacementEvidence?.packageMetadataByVersion[replacementPackageVersion]
			replacementEnginesByVersion.set(replacementPackageVersion, replacementMetadata?.engines ?? {})
		} else {
			enginesByVersion.set(targetPackageVersion, packageMetadataByVersion[targetPackageVersion]?.engines ?? {})
		}
	}

	// a change is the same object or a copy with the same versions, so the versions find the release
	return toEnginesReader(enginesByVersion, replacementEnginesByVersion)
}

export function restoreReleaseEnginesReader({
	releases,
	replacements,
}: NonNullable<ReleaseEnginesReader["savedVersions"]>): ReleaseEnginesReader {
	return toEnginesReader(new Map(releases), new Map(replacements))
}

function toEnginesReader(
	enginesByVersion: Map<string, PackageVersionMetadata["engines"]>,
	replacementEnginesByVersion: Map<string, PackageVersionMetadata["engines"]>,
): ReleaseEnginesReader {
	// Save only the versions that changes can name.
	const readEngines: ReleaseEnginesReader = ({ replacementPackageVersion, targetPackageVersion = "" }) =>
		replacementPackageVersion
			? replacementEnginesByVersion.get(replacementPackageVersion)
			: enginesByVersion.get(targetPackageVersion)
	Object.defineProperty(readEngines, "savedVersions", {
		get: () => ({ releases: [...enginesByVersion], replacements: [...replacementEnginesByVersion] }),
	})
	return readEngines
}

/**
 * Creates the reader of an npm package's releases as of the time of the Inspection.
 */
export function createPackageReleaseEvidenceReader(
	reader = createGitHubRepositoryReader(),
	asOf = new Date(),
): (name: string) => Promise<PackageReleaseEvidence> {
	const readUpstreamEvidence = createUpstreamEvidenceReader(reader, asOf)
	return async (name) => {
		// read the registry with no repository authorization and add the upstream evidence
		const packageMetadata = await readNpmMetadata(name)
		const releaseEvidence: PackageReleaseEvidence = {
			latestStablePackageVersion: latestStablePackageVersionAt(packageMetadata, asOf),
			packageMetadataByVersion: packageMetadata.versions,
			publishedAtByPackageVersion: packageMetadata.time,
			url: toPackagePageUrl("npm", name),
			changes: [],
			archived: false,
		}
		const upstream = toNpmPackageUpstream(name, packageMetadata)
		if (upstream) {
			await readUpstreamEvidence(releaseEvidence, upstream)
		}
		return releaseEvidence
	}
}

function latestStablePackageVersionAt(packageMetadata: NpmPackageMetadata, asOf: Date): string {
	// A retry may see a newer registry tag than the original inspection.
	const latestTag = packageMetadata["dist-tags"].latest
	const isReleasedInTime = (packageVersion: string): boolean =>
		isStableVersion(packageVersion) && Date.parse(packageMetadata.time[packageVersion] ?? "") <= asOf.getTime()
	if (isReleasedInTime(latestTag)) {
		return latestTag
	}
	return Object.keys(packageMetadata.versions).filter(isReleasedInTime).sort(Bun.semver.order).at(-1) ?? latestTag
}

/**
 * Returns where npm places a package in a repository, or undefined if npm lists no repository.
 */
export function toNpmPackageUpstream(
	packageName: string,
	{ repository }: NpmPackageMetadata,
): PackageUpstream | undefined {
	const listedUrl = typeof repository === "string" ? repository : repository?.url
	if (!listedUrl) {
		return undefined
	}

	// a package of a larger repository names its folder
	const directory = typeof repository === "object" ? repository.directory : undefined
	return { ecosystem: "npm", packageName, repositoryUrl: toHttpsRepositoryUrl(listedUrl), directory }
}
