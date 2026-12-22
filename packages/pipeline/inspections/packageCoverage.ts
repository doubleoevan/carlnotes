import type { PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import { OversizedBodyError } from "@carlnotes/server/publicFetch"
import { GoModuleProxyError } from "./goModuleProxy"
import { NpmRegistryError } from "./npmRegistry"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { isPackageReleaseNoteAvailable } from "./packageReleaseNotes"
import { isLaterRelease } from "./packageReleaseSupport"
import { isStableVersion } from "./packageVersions"
import { comparePythonVersions, isStablePythonVersion } from "./pythonVersions"

// how a report names each registry and the metadata that was read from the registry
const REGISTRY_NAMES = {
	pypi: { registry: "PyPI", metadata: "PyPI metadata" },
	npm: { registry: "npm", metadata: "npm metadata" },
	go: { registry: "the Go module proxy", metadata: "Go module metadata" },
} as const

/**
 * Describes a failed registry lookup without its raw error.
 */
export function packageRegistryFailureReason(error: unknown, ecosystem: PackageEcosystem = "npm"): string {
	// describe registry response failures
	const { registry: registryName, metadata: metadataName } = REGISTRY_NAMES[ecosystem]
	if (error instanceof NpmRegistryError) {
		return `npm returned HTTP ${error.status} for the package metadata.`
	}
	if (error instanceof GoModuleProxyError) {
		return `The Go module proxy returned HTTP ${error.status} for the module.`
	}
	// distinguish oversized metadata
	if (error instanceof OversizedBodyError) {
		return `The ${metadataName} exceeded the size limit.`
	}
	if (error instanceof Error && error.name === "TimeoutError") {
		return `The ${metadataName} request timed out.`
	}
	// describe parsing and read failures
	if (error instanceof Error && (error.name === "ZodError" || error instanceof SyntaxError)) {
		return `Couldn’t parse the ${metadataName}.`
	}
	return `Couldn’t read the package metadata from ${registryName}.`
}

/**
 * Lists missing evidence between the installed version and the latest stable release.
 */
export function packageReleaseCoverageReasons(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	asOf = new Date(),
): string[] {
	// include incomplete coverage and missing metadata
	const { registry: registryName } = REGISTRY_NAMES[dependency.ecosystem ?? "npm"]
	const reasons = [...(source.packageCoverageReasons ?? [])]
	if (source.incomplete && !reasons.length) {
		reasons.push("Couldn’t verify the complete release history.")
	}
	if (!source.packageMetadataByVersion[dependency.installedPackageVersion]) {
		reasons.push(`The installed version ${dependency.installedPackageVersion} is missing from ${registryName}.`)
	}
	// require a stable release version for comparison
	if (!(dependency.ecosystem === "pypi" ? isStablePythonVersion : isStableVersion)(source.latestStablePackageVersion)) {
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
			!(dependency.ecosystem === "pypi" ? isStablePythonVersion : isStableVersion)(version) ||
			!isLaterRelease(dependency, source, version) ||
			(dependency.ecosystem === "pypi" ? comparePythonVersions : Bun.semver.order)(
				version,
				source.latestStablePackageVersion,
			) > 0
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
