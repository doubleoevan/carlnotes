// Collect every verified PyPI action while keeping failures local to the registry.
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { packageChangeCandidates } from "./packageChangeCandidates"
import type { PackageChangeRead } from "./packageChangeFinder"
import { createRegistryLookup, packageReleaseCoverageReasons, unconfirmedPackageReason } from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createPythonEvidenceReader, isPublicPythonRelease } from "./pythonRegistry"

// reads a distribution's evidence, or returns null after recording the gap of one that could not be read
type PythonEvidenceLoader = (
	packageName: string,
	versions: string[],
	runtimes: string[],
) => Promise<PackageReleaseEvidence | null>

function addChanges(
	changes: InspectionPackageChange[],
	gaps: PackageCoverageGap[],
	read: PackageChangeRead,
	dependenciesToCheck: PackageDependency[],
	evidence: PackageReleaseEvidence,
	replacementEvidenceByName: ReadonlyMap<string, PackageReleaseEvidence>,
): void {
	for (const dependency of dependenciesToCheck) {
		// Record missing dates and notes without discarding independently proven changes.
		const packageName = dependency.packageName
		for (const reason of packageReleaseCoverageReasons(dependency, evidence, read.asOf)) {
			gaps.push({ packageName, packageCoverageReason: reason })
		}
		const installed = evidence.packageMetadataByVersion[dependency.installedPackageVersion]
		if (!installed) {
			continue
		}
		// use only the replacement named by the installed release
		const replacementPackageName = installed.replacementPackageName
		const replacementEvidence = replacementPackageName
			? replacementEvidenceByName.get(replacementPackageName)
			: undefined
		for (const change of packageChangeCandidates(
			dependency,
			evidence,
			replacementPackageName,
			replacementEvidence,
			read.asOf,
		)) {
			changes.push({ ...change, packageRepositoryUrl: evidence.packageRepositoryUrl })
		}
	}
}

async function loadReplacementEvidence(
	packageName: string,
	dependenciesToCheck: PackageDependency[],
	evidence: PackageReleaseEvidence,
	runtimes: string[],
	lookUpDistribution: PythonEvidenceLoader,
): Promise<Map<string, PackageReleaseEvidence>> {
	// check each replacement on PyPI
	const replacementEvidenceByName = new Map<string, PackageReleaseEvidence>()
	const replacementNames = new Set(
		dependenciesToCheck.map(
			({ installedPackageVersion }) =>
				evidence.packageMetadataByVersion[installedPackageVersion]?.replacementPackageName,
		),
	)
	// look up each replacement once across all installed versions
	for (const name of replacementNames) {
		if (name && name !== packageName) {
			const replacementEvidence = await lookUpDistribution(name, [], runtimes)
			// Leave the declaration review available if this lookup fails.
			if (replacementEvidence) {
				replacementEvidenceByName.set(name, replacementEvidence)
			}
		}
	}
	return replacementEvidenceByName
}

export async function loadPythonPackageChanges(
	dependencies: PackageDependency[],
	read: PackageChangeRead,
	gaps: PackageCoverageGap[],
	signal?: AbortSignal,
): Promise<{ changes: InspectionPackageChange[]; hasEvidence: boolean }> {
	const changes: InspectionPackageChange[] = []
	let hasEvidence = false
	const load = read.loadPythonEvidence ?? createPythonEvidenceReader(read.asOf, signal)
	const lookUpPackage = createRegistryLookup({ ecosystem: "pypi", packageCoverageGaps: gaps, signal })
	const lookUpDistribution: PythonEvidenceLoader = (packageName, versions, runtimes) =>
		lookUpPackage(packageName, () => load(packageName, versions, runtimes))
	// check that each private project's dependency is public before sending its name to PyPI
	for (const [packageName, group] of Map.groupBy(
		dependencies.filter((dependency) => dependency.ecosystem === "pypi"),
		(dependency) => dependency.packageName,
	)) {
		// check the installed version of each package
		const dependenciesToCheck = group.filter(
			(dependency) => !read.isPrivate || isPublicPythonRelease(packageName, dependency.installedPackageVersion),
		)
		// leave registry credentials out of the report
		if (dependenciesToCheck.length !== group.length) {
			gaps.push({
				packageName,
				packageCoverageReason: unconfirmedPackageReason("pypi", "package version"),
			})
		}
		if (!dependenciesToCheck.length) {
			continue
		}
		// look up all installed versions of this package together
		const runtimes = [
			...new Set(
				dependenciesToCheck.flatMap((dependency) => (dependency.pythonVersion ? [dependency.pythonVersion] : [])),
			),
		]
		const evidence = await lookUpDistribution(
			packageName,
			[...new Set(dependenciesToCheck.map((dependency) => dependency.installedPackageVersion))],
			runtimes,
		)
		if (!evidence) {
			continue
		}
		hasEvidence ||= dependenciesToCheck.some(
			(dependency) => !!evidence.packageMetadataByVersion[dependency.installedPackageVersion],
		)
		const replacementEvidenceByName = await loadReplacementEvidence(
			packageName,
			dependenciesToCheck,
			evidence,
			runtimes,
			lookUpDistribution,
		)
		addChanges(changes, gaps, read, dependenciesToCheck, evidence, replacementEvidenceByName)
	}
	return { changes, hasEvidence }
}
