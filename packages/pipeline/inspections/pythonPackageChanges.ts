// Collect every verified PyPI action while keeping failures local to the registry.
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { packageChangeCandidates } from "./packageChangeCandidates"
import type { PackageChangeRead } from "./packageChangeFinder"
import { addPackageChanges, createPackageChangeList, type PackageChangeList } from "./packageChangeList"
import { createRegistryLookup, recordReleaseGaps, unconfirmedPackageReason } from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createPythonEvidenceReader, isPublicPythonRelease } from "./pythonRegistry"

// reads a distribution's evidence, or returns null after recording the gap of one that could not be read
type PythonEvidenceLoader = (
	packageName: string,
	versions: string[],
	runtimes: string[],
) => Promise<PackageReleaseEvidence | null>

// add the changes of one package in every workspace, or return false once the list is full
async function addChanges(
	packageChangeList: PackageChangeList,
	read: PackageChangeRead,
	dependenciesToCheck: PackageDependency[],
	evidence: PackageReleaseEvidence,
	replacementEvidenceByName: ReadonlyMap<string, PackageReleaseEvidence>,
): Promise<boolean> {
	// Record missing dates and notes without discarding independently proven changes.
	await recordReleaseGaps({
		packageCoverageGaps: packageChangeList.packageCoverageGaps,
		dependencies: dependenciesToCheck,
		releaseEvidence: evidence,
		asOf: read.asOf,
	})
	for (const dependency of dependenciesToCheck) {
		const installed = evidence.packageMetadataByVersion[dependency.installedPackageVersion]
		if (!installed) {
			continue
		}
		// use only the replacement named by the installed release
		const replacementPackageName = installed.replacementPackageName
		const replacementEvidence = replacementPackageName
			? replacementEvidenceByName.get(replacementPackageName)
			: undefined
		const packageChanges = packageChangeCandidates(
			dependency,
			evidence,
			replacementPackageName,
			replacementEvidence,
			read.asOf,
		)
		const { packageRepositoryUrl } = evidence
		if (!(await addPackageChanges({ packageChangeList, packageChanges, packageRepositoryUrl }))) {
			return false
		}
	}
	return true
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
	const packageChangeList = createPackageChangeList(gaps)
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
		if (!(await addChanges(packageChangeList, read, dependenciesToCheck, evidence, replacementEvidenceByName))) {
			break
		}
	}
	return { changes: packageChangeList.packageChanges, hasEvidence }
}
