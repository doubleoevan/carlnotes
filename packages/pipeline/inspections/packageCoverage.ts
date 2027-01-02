import { setImmediate as waitForOtherJobs } from "node:timers/promises"
import type { PackageCoverageGap, PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import { OversizedBodyError } from "@carlnotes/server/publicFetch"
import type { PackageDependency } from "./packageDependencies"
import { isRegistryOutage, PackageRegistryError } from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { isPackageReleaseNoteAvailable } from "./packageReleaseNotes"
import { isLaterRelease } from "./packageReleaseSupport"
import { toVersionRules } from "./packageVersions"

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
	maven: {
		registryName: "Maven Central",
		metadataName: "Maven Central metadata",
		toStatusReason: (status) => toRegistryStatusReason("Maven Central", status),
	},
	composer: {
		registryName: "Packagist",
		metadataName: "Packagist metadata",
		toStatusReason: (status) => toRegistryStatusReason("Packagist", status),
	},
	nuget: {
		registryName: "NuGet",
		metadataName: "NuGet metadata",
		toStatusReason: (status) => toRegistryStatusReason("NuGet", status),
	},
	swift: {
		registryName: "GitHub",
		metadataName: "Swift release tags",
		toStatusReason: (status) => toRegistryStatusReason("GitHub", status),
	},
	cocoapods: {
		registryName: "CocoaPods",
		metadataName: "public pod specification",
		toStatusReason: (status) => toRegistryStatusReason("CocoaPods", status),
	},
	rubygems: {
		registryName: "RubyGems.org",
		metadataName: "RubyGems.org metadata",
		toStatusReason: (responseStatus) => toRegistryStatusReason("RubyGems.org", responseStatus),
	},
}

/** Why a repository's packages are not complete if its build files hold more rows than one Inspection reads. */
export const ROW_LIMIT_REASON =
	"The build files of this repository list more packages and properties than Carl reads, so Carl stopped before the rest."

/** Why the uses of a package are not complete if a file that can hold one can't be read. */
export const UNREAD_FILE_REASON = "Couldn’t parse this file to check package usage."

/**
 * Records that some uses of the packages can be missing from their call sites.
 */
export function markCallsIncomplete(dependencies: PackageDependency[]): void {
	for (const dependency of dependencies) {
		dependency.isPackageCallCoverageIncomplete = true
	}
}

/** The file of a declaration and its line. A build file that changes an inherited package has no line that names it. */
export type GapLocation = { filePath: string; line?: number }

type DeclarationGapOptions = { packageName?: string; declaredAt: GapLocation; packageCoverageReason: string }

/**
 * Returns the gap of one declaration. The reason names the line if there is one.
 */
export function toDeclarationGap({
	packageName,
	declaredAt: { filePath, line },
	packageCoverageReason,
}: DeclarationGapOptions): PackageCoverageGap {
	const lineReason = line ? `Line ${line}: ${packageCoverageReason}` : packageCoverageReason
	return { packageName, filePath, packageCoverageReason: lineReason }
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
			registryOutageReason = isRegistryOutage(error) ? packageCoverageReason : undefined
			return null
		}
	}
}

/**
 * Returns a registry's name for the middle of a sentence, such as the Go module proxy.
 */
export function toRegistryName(packageEcosystem: PackageEcosystem): string {
	return REGISTRY_NAMES[packageEcosystem].registryName
}

/**
 * Explains a lookup that a private repository's read skipped because it would have sent a name with no public proof.
 */
export function unconfirmedPackageReason(ecosystem: PackageEcosystem, packageLabel: string): string {
	const { registryName } = REGISTRY_NAMES[ecosystem]
	return `Carl skipped the ${registryName} lookup because he couldn’t confirm this ${packageLabel} was public.`
}

/**
 * Explains how many packages were left out because a repository requires more of them than one Inspection looks up.
 */
export function skippedPackagesReason(
	packageEcosystem: PackageEcosystem,
	checkedPackageCount: number,
	packageCount: number,
): string {
	const { registryName } = REGISTRY_NAMES[packageEcosystem]
	const skippedPackageCount = (packageCount - checkedPackageCount).toLocaleString("en")
	return `Carl looks up at most ${checkedPackageCount.toLocaleString("en")} packages on ${registryName}, so he skipped ${skippedPackageCount}.`
}

/**
 * Explains why the rest of a registry's packages were not looked up in a stopped Inspection.
 */
export function stoppedLookupsReason(packageEcosystem: PackageEcosystem): string {
	return `The Inspection was stopped before Carl looked up every package on ${REGISTRY_NAMES[packageEcosystem].registryName}.`
}

// how many gaps one report lists. a build whose parent cannot be read has one for each package that the parent manages
const MAX_LISTED_GAPS = 2_000

/**
 * Lists a report's distinct gaps, and ends a long list with the number of gaps that it leaves out.
 */
export function listReportedGaps(packageCoverageGaps: PackageCoverageGap[]): PackageCoverageGap[] {
	const distinctGaps = [
		...new Map(packageCoverageGaps.map((coverageGap) => [JSON.stringify(coverageGap), coverageGap])).values(),
	]
	const omittedCount = distinctGaps.length - MAX_LISTED_GAPS
	if (omittedCount <= 0) {
		return distinctGaps
	}

	// end the list with the count of the rest
	const packageCoverageReason = `Incomplete package checks that are not listed: ${omittedCount.toLocaleString("en")}.`
	return [...distinctGaps.slice(0, MAX_LISTED_GAPS), { packageCoverageReason }]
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

// explain a failed request to a registry that refuses a request after too many others, as Packagist does
function toRegistryStatusReason(registryName: string, status: number): string {
	// name no page for a package that the registry does not publish
	if (status === 404) {
		return `${registryName} did not list this package.`
	}
	return status === 429
		? `${registryName} limited requests for this package.`
		: `${registryName} returned HTTP ${status} for the package.`
}

type RecordReleaseGapsOptions = {
	packageCoverageGaps: PackageCoverageGap[]
	// one package in the workspaces that use it
	dependencies: PackageDependency[]
	releaseEvidence: PackageReleaseEvidence
	asOf?: Date
}

/**
 * Records why the releases of a package are not complete. The workspaces on one version share its gaps.
 */
export async function recordReleaseGaps({
	packageCoverageGaps,
	dependencies: packageDependencies,
	releaseEvidence,
	asOf,
}: RecordReleaseGapsOptions): Promise<void> {
	const dependenciesByVersion = Map.groupBy(
		packageDependencies,
		({ installedPackageVersion, isDeclaredPackageVersion }) => `${installedPackageVersion} ${isDeclaredPackageVersion}`,
	)
	for (const [firstDependency] of dependenciesByVersion.values()) {
		if (!firstDependency) {
			continue
		}

		// let the worker's other jobs run. a package of thousands of versions takes seconds
		await waitForOtherJobs()
		for (const packageCoverageReason of packageReleaseCoverageReasons(firstDependency, releaseEvidence, asOf)) {
			packageCoverageGaps.push({ packageName: firstDependency.packageName, packageCoverageReason })
		}
	}
}

// explain what is missing between the installed version and the latest stable release
function packageReleaseCoverageReasons(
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

	// name a version that the registry doesn't list
	if (!source.packageMetadataByVersion[dependency.installedPackageVersion]) {
		const versionLabel = dependency.isDeclaredPackageVersion ? "declared" : "installed"
		reasons.push(`The ${versionLabel} version ${dependency.installedPackageVersion} is missing from ${registryName}.`)
	}
	// require a stable release version for comparison
	if (!toVersionRules(dependency.ecosystem).isStableVersion(source.latestStablePackageVersion)) {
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
	const { compareVersions } = toVersionRules(dependency.ecosystem)
	for (const version of Object.keys(source.packageMetadataByVersion)) {
		if (
			!isLaterRelease(dependency, source, version) ||
			compareVersions(version, source.latestStablePackageVersion) > 0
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
