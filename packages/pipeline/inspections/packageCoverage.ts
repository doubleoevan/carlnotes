import { OversizedBodyError } from "@carlnotes/server/publicFetch"
import { NpmRegistryError } from "./npmRegistry"
import { isPackageReleaseNoteAvailable } from "./packageChangeCandidates"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"

/** Describe a failed npm lookup without publishing raw errors. */
export function packageRegistryFailureReason(error: unknown): string {
	// describe registry response failures
	if (error instanceof NpmRegistryError) {
		return `npm returned HTTP ${error.status} for the package metadata.`
	}
	// distinguish oversized metadata
	if (error instanceof OversizedBodyError) {
		return "The npm metadata exceeded the size limit."
	}
	if (error instanceof Error && error.name === "TimeoutError") {
		return "The npm metadata request timed out."
	}
	// describe parsing and read failures
	if (error instanceof Error && (error.name === "ZodError" || error instanceof SyntaxError)) {
		return "Couldn’t parse the npm metadata."
	}
	return "Couldn’t read the package metadata from npm."
}

/** List missing evidence between the installed version and the latest stable release. */
export function packageReleaseCoverageReasons(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	asOf = new Date(),
): string[] {
	// include incomplete coverage and missing metadata
	const reasons = [...(source.packageCoverageReasons ?? [])]
	if (source.incomplete && !reasons.length) {
		reasons.push("Couldn’t verify the complete release history.")
	}
	if (!source.packageMetadataByVersion[dependency.installedPackageVersion]) {
		reasons.push(`The installed version ${dependency.installedPackageVersion} is missing from npm.`)
	}
	// require a stable release version for comparison
	if (!/^\d+\.\d+\.\d+$/.test(source.latestStablePackageVersion)) {
		reasons.push("Couldn’t identify a stable release.")
		return reasons
	}
	// summarize missing release notes or dates
	const missingPackageVersions = packageVersionsMissingEvidence(dependency, source, asOf)
	if (missingPackageVersions.length) {
		const remaining = missingPackageVersions.length > 3 ? ` and ${missingPackageVersions.length - 3} more` : ""
		reasons.push(`Missing release notes or dates for ${missingPackageVersions.slice(0, 3).join(", ")}${remaining}.`)
	}
	return reasons
}

function packageVersionsMissingEvidence(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	asOf: Date,
): string[] {
	// count gaps only between the installed version and the latest stable release at inspection time
	const documentedPackageVersions = new Set(
		source.changes.filter((change) => isPackageReleaseNoteAvailable(change, asOf)).map((change) => change.version),
	)
	// inspect stable versions in range
	const missingPackageVersions: string[] = []
	for (const version of Object.keys(source.packageMetadataByVersion)) {
		if (
			!/^\d+\.\d+\.\d+$/.test(version) ||
			Bun.semver.order(version, dependency.installedPackageVersion) <= 0 ||
			Bun.semver.order(version, source.latestStablePackageVersion) > 0
		) {
			// skip versions outside the comparison
			continue
		}
		// flag invalid dates and undocumented releases published by the cutoff
		const published = Date.parse(source.publishedAtByPackageVersion[version] ?? "")
		if (!Number.isFinite(published) || (published <= asOf.getTime() && !documentedPackageVersions.has(version))) {
			missingPackageVersions.push(version)
		}
	}
	return missingPackageVersions
}
