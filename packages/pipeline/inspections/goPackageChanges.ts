// find the package changes of Go modules with one proxy lookup for each module
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { createGoModuleEvidenceReader, isPublicGoModule } from "./goModuleEvidence"
import { packageChangeCandidates } from "./packageChangeCandidates"
import type { PackageChangeRead } from "./packageChangeFinder"
import { packageRegistryFailureReason, packageReleaseCoverageReasons } from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"

type LoadGoModuleChangesOptions = {
	// the Go dependencies of every workspace
	dependencies: PackageDependency[]
	packageChangeRead: PackageChangeRead
	packageCoverageGaps: PackageCoverageGap[]
	signal?: AbortSignal
}

/**
 * Collects the changes of each Go module. A module that cannot be read leaves a gap and every other module stays.
 */
export async function loadGoModuleChanges({
	dependencies,
	packageChangeRead,
	packageCoverageGaps,
	signal,
}: LoadGoModuleChangesOptions): Promise<InspectionPackageChange[]> {
	const { asOf } = packageChangeRead
	const loadModuleEvidence = toModuleEvidenceLoader(packageChangeRead, packageCoverageGaps, signal)

	// look each module up once no matter how many workspaces require the module
	const packageChanges: InspectionPackageChange[] = []
	for (const [modulePath, moduleDependencies] of Map.groupBy(dependencies, ({ packageName }) => packageName)) {
		const installedVersions = new Set(moduleDependencies.map((dependency) => dependency.installedPackageVersion))
		const releaseEvidence = await loadModuleEvidence(modulePath, [...installedVersions])
		if (!releaseEvidence) {
			continue
		}

		// workspaces on the same version share upstream release evidence
		for (const moduleDependency of moduleDependencies) {
			if (installedVersions.delete(moduleDependency.installedPackageVersion)) {
				const packageCoverageReasons = packageReleaseCoverageReasons(moduleDependency, releaseEvidence, asOf)
				packageCoverageGaps.push(
					...packageCoverageReasons.map((packageCoverageReason) => ({
						packageName: modulePath,
						packageCoverageReason,
					})),
				)
			}

			// each workspace's own calls decide which changes matter to that workspace
			for (const packageChange of packageChangeCandidates(
				moduleDependency,
				releaseEvidence,
				undefined,
				undefined,
				asOf,
			)) {
				packageChanges.push({ ...packageChange, packageRepositoryUrl: releaseEvidence.packageRepositoryUrl })
			}
		}
	}
	return packageChanges
}

function toModuleEvidenceLoader(
	{ asOf, isPrivate, loadGoModuleEvidence }: PackageChangeRead,
	packageCoverageGaps: PackageCoverageGap[],
	signal?: AbortSignal,
): (modulePath: string, installedVersions: string[]) => Promise<PackageReleaseEvidence | null> {
	const readEvidence = loadGoModuleEvidence ?? createGoModuleEvidenceReader(undefined, asOf)
	// a proxy that is down past its retries ends the lookups. every later module keeps the same gap without another wait
	let proxyOutageReason: string | undefined
	return async (modulePath, installedVersions) => {
		signal?.throwIfAborted()
		if (proxyOutageReason) {
			packageCoverageGaps.push({ packageName: modulePath, packageCoverageReason: proxyOutageReason })
			return null
		}
		// a private repository's module names stay private without proof
		if (isPrivate && !(await isPublicGoModule(modulePath))) {
			packageCoverageGaps.push({
				packageName: modulePath,
				packageCoverageReason: "Skipped the Go module proxy lookup because the module wasn’t verified as public.",
			})
			return null
		}

		// keep a lookup failure local to its module
		try {
			return await readEvidence(modulePath, installedVersions)
		} catch (error) {
			// stop if the Inspection was stopped. record any other failure as the module's gap
			signal?.throwIfAborted()
			const packageCoverageReason = packageRegistryFailureReason(error, "go")
			packageCoverageGaps.push({ packageName: modulePath, packageCoverageReason })
			proxyOutageReason = isTransientDependency(error, "registry") ? packageCoverageReason : undefined
			return null
		}
	}
}
