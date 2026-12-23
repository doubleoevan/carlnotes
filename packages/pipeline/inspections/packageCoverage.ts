import type { PackageCoverageGap, PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import { isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { OversizedBodyError } from "@carlnotes/server/publicFetch"
import type { PackageDependency } from "./packageDependencies"
import { PackageRegistryError } from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { isPackageReleaseNoteAvailable } from "./packageReleaseNotes"
import { isLaterRelease } from "./packageReleaseSupport"
import { isStableVersion } from "./packageVersions"
import { comparePythonVersions, isStablePythonVersion } from "./pythonVersions"

// how a report names a registry, the metadata that was read from the registry and a response that holds no metadata
type RegistryNames = { registryName: string; metadataName: string; toStatusReason: (status: number) => string }
const REGISTRY_NAMES: Record<PackageEcosystem, RegistryNames> = {
	pypi: {
		registryName: "PyPI",
		metadataName: "PyPI metadata",
		toStatusReason: (status) =>
			status === 404 ? "PyPI did not list this package." : "Couldn’t read the package metadata from PyPI.",
	},
	npm: {
		registryName: "npm",
		metadataName: "npm metadata",
		toStatusReason: (status) => `npm returned HTTP ${status} for the package metadata.`,
	},
	go: {
		registryName: "the Go module proxy",
		metadataName: "Go module metadata",
		toStatusReason: (status) => `The Go module proxy returned HTTP ${status} for the module.`,
	},
	cargo: {
		registryName: "crates.io",
		metadataName: "crates.io metadata",
		toStatusReason: (status) =>
			status === 404 ? "crates.io did not list this crate." : `crates.io returned HTTP ${status} for the crate.`,
	},
}

/**
 * Looks one package up. Returns null after recording the package's gap if the lookup found no evidence.
 */
type RegistryLookup = (
	packageName: string,
	readEvidence: () => Promise<PackageReleaseEvidence | null>,
) => Promise<PackageReleaseEvidence | null>

type CreateRegistryLookupOptions = {
	ecosystem: PackageEcosystem
	packageCoverageGaps: PackageCoverageGap[]
	signal?: AbortSignal
}

/**
 * Creates the lookup of one registry's packages. A failed lookup costs only its own package. A registry that is down
 * past its retries ends the lookups, and every later package keeps the same gap without another wait.
 */
export function createRegistryLookup({
	ecosystem,
	packageCoverageGaps,
	signal,
}: CreateRegistryLookupOptions): RegistryLookup {
	let registryOutageReason: string | undefined
	return async (packageName, readEvidence) => {
		// send nothing more to a registry that is down
		signal?.throwIfAborted()
		if (registryOutageReason) {
			packageCoverageGaps.push({ packageName, packageCoverageReason: registryOutageReason })
			return null
		}
		try {
			return await readEvidence()
		} catch (error) {
			// stop if the Inspection was stopped. record any other failure as the package's gap
			signal?.throwIfAborted()
			const packageCoverageReason = packageRegistryFailureReason(error, ecosystem)
			packageCoverageGaps.push({ packageName, packageCoverageReason })
			// only a failure that outlasted its retries marks the registry as down
			registryOutageReason = isTransientDependency(error, "registry") ? packageCoverageReason : undefined
			return null
		}
	}
}

/**
 * Explains a lookup that a private repository's read skipped because it would have sent a name with no public proof.
 */
export function unconfirmedPackageReason(ecosystem: PackageEcosystem, packageLabel: string): string {
	const { registryName } = REGISTRY_NAMES[ecosystem]
	return `Carl skipped the ${registryName} lookup because he couldn’t confirm this ${packageLabel} was public.`
}

/**
 * Describes a failed registry lookup without its raw error.
 */
export function packageRegistryFailureReason(error: unknown, ecosystem: PackageEcosystem = "npm"): string {
	// describe registry response failures
	const { registryName, metadataName, toStatusReason } = REGISTRY_NAMES[ecosystem]
	if (error instanceof PackageRegistryError) {
		return toStatusReason(error.status)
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
	const { registryName } = REGISTRY_NAMES[dependency.ecosystem ?? "npm"]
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
