import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { type NpmPackageMetadata, readNpmMetadata } from "./npmRegistry"
import { createUpstreamEvidenceReader, type PackageUpstream } from "./packageUpstreamEvidence"
import { isStableVersion } from "./packageVersions"

// what a registry says about one version. a field that an ecosystem does not have is left out
type PackageVersionMetadata = Omit<NpmPackageMetadata["versions"][string], "engines"> & {
	// the runtimes that the release supports. a Go release names the earliest Go version that builds it, a crate's release
	// the earliest Rust version, and a Maven release the earliest Java release that runs it
	engines?: { node?: string; bun?: string; go?: string; python?: string; rust?: string; java?: number }
	// the author took this release back. the rest of the package stays supported
	isRetracted?: boolean
	// Bind a maintainer's successor to the release that advertised it.
	replacementPackageName?: string
	// the version of the successor that a relocated Maven package names
	replacementPackageVersion?: string
}

export type PackageReleaseEvidence = {
	// the ecosystem whose version rules order the releases. an npm package and a Go module share one set of rules
	ecosystem?: "pypi" | "maven"
	// describe release history and coverage
	packageRepositoryUrl?: string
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
		const upstream = toPackageUpstream(name, packageMetadata)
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

// where npm places the package in a repository, or undefined if npm lists no repository
function toPackageUpstream(packageName: string, { repository }: NpmPackageMetadata): PackageUpstream | undefined {
	const listedUrl = typeof repository === "string" ? repository : repository?.url
	if (!listedUrl) {
		return undefined
	}

	// clean the listed url. npm lists a repository with a git prefix, scheme or suffix
	const repositoryUrl = listedUrl
		.replace(/^git\+/, "")
		.replace(/^git:\/\//, "https://")
		.replace(/\.git$/, "")
	const directory = typeof repository === "object" ? repository.directory : undefined
	return { ecosystem: "npm", packageName, repositoryUrl, directory }
}
