// find the package changes of crates with one crates.io lookup for each crate
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { packageChangeCandidates } from "./packageChangeCandidates"
import type { PackageChangeRead } from "./packageChangeFinder"
import { createRegistryLookup, packageReleaseCoverageReasons, unconfirmedPackageReason } from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createRustEvidenceReader, isPublicCrateName, isPublicCrateVersion } from "./rustRegistry"

type LoadRustPackageChangesOptions = {
	// the Cargo dependencies of every package
	cargoDependencies: PackageDependency[]
	packageChangeRead: PackageChangeRead
	packageCoverageGaps: PackageCoverageGap[]
	signal?: AbortSignal
}

type RustPackageChanges = {
	packageChanges: InspectionPackageChange[]
	// crates.io listed the installed version of at least one crate
	hasEvidence: boolean
}

// reads a crate's evidence, or returns null after recording the gap of a crate that could not be read
type CrateEvidenceLoader = (packageName: string, installedVersions: string[]) => Promise<PackageReleaseEvidence | null>

/**
 * Collects the changes of each crate. A crate that cannot be read leaves a gap and every other crate stays.
 */
export async function loadRustPackageChanges({
	cargoDependencies,
	packageChangeRead,
	packageCoverageGaps,
	signal,
}: LoadRustPackageChangesOptions): Promise<RustPackageChanges> {
	const { asOf, isPrivate } = packageChangeRead
	const loadCrateEvidence = toCrateEvidenceLoader(packageChangeRead, packageCoverageGaps, signal)
	const rustPackageChanges: RustPackageChanges = { packageChanges: [], hasEvidence: false }

	// look each crate up once no matter how many packages depend on the crate
	for (const [packageName, crateDependencies] of Map.groupBy(
		cargoDependencies,
		(cargoDependency) => cargoDependency.packageName,
	)) {
		// a private repository's crate is looked up only at a version that is on record as public
		const dependenciesToCheck = crateDependencies.filter(
			({ installedPackageVersion: crateVersion, lockChecksum: crateChecksum = "" }) =>
				!isPrivate || isPublicCrateVersion({ packageName, crateVersion, crateChecksum }),
		)
		if (dependenciesToCheck.length !== crateDependencies.length) {
			const packageCoverageReason = unconfirmedPackageReason("cargo", "crate version")
			packageCoverageGaps.push({ packageName, packageCoverageReason })
		}
		if (!dependenciesToCheck.length) {
			continue
		}

		// read the crate's releases once for every installed version
		const installedVersions = new Set(
			dependenciesToCheck.map((crateDependency) => crateDependency.installedPackageVersion),
		)
		const releaseEvidence = await loadCrateEvidence(packageName, [...installedVersions])
		if (!releaseEvidence) {
			continue
		}

		// add the coverage reasons and the changes of each package that depends on the crate
		for (const crateDependency of dependenciesToCheck) {
			for (const packageCoverageReason of packageReleaseCoverageReasons(crateDependency, releaseEvidence, asOf)) {
				packageCoverageGaps.push({ packageName, packageCoverageReason })
			}
			const crateChanges = await findCrateChanges({
				crateDependency,
				releaseEvidence,
				loadCrateEvidence,
				packageChangeRead,
				packageCoverageGaps,
			})
			rustPackageChanges.hasEvidence ||= crateChanges !== null
			rustPackageChanges.packageChanges.push(...(crateChanges ?? []))
		}
	}
	return rustPackageChanges
}

type FindCrateChangesOptions = {
	crateDependency: PackageDependency
	releaseEvidence: PackageReleaseEvidence
	loadCrateEvidence: CrateEvidenceLoader
	packageChangeRead: PackageChangeRead
	packageCoverageGaps: PackageCoverageGap[]
}

// collect one package's changes of a crate, or return null if crates.io does not list the installed version
async function findCrateChanges({
	crateDependency,
	releaseEvidence,
	loadCrateEvidence,
	packageChangeRead: { asOf, isPrivate },
	packageCoverageGaps,
}: FindCrateChangesOptions): Promise<InspectionPackageChange[] | null> {
	// a version that crates.io does not list has no release to compare with. the dependency keeps the crate's metadata
	// alone, so the release notes are freed once the crate's changes are collected
	const { packageMetadataByVersion } = releaseEvidence
	const installedMetadata = packageMetadataByVersion[crateDependency.installedPackageVersion]
	if (!installedMetadata) {
		return null
	}
	crateDependency.readRequiredRustVersion = (packageVersion) => packageMetadataByVersion[packageVersion]?.engines?.rust

	// only the installed release names a replacement. a private repository asks about one that is on record as public
	let replacementPackageName = installedMetadata.replacementPackageName
	if (replacementPackageName === crateDependency.packageName) {
		replacementPackageName = undefined
	}
	if (replacementPackageName && isPrivate && !isPublicCrateName(replacementPackageName)) {
		packageCoverageGaps.push({
			packageName: crateDependency.packageName,
			packageCoverageReason: unconfirmedPackageReason("cargo", "replacement crate"),
		})
		replacementPackageName = undefined
	}

	// a replacement that cannot be read leaves its own gap and the review of the installed release stays
	const replacementEvidence = replacementPackageName ? await loadCrateEvidence(replacementPackageName, []) : null
	const crateChanges = packageChangeCandidates(
		crateDependency,
		releaseEvidence,
		replacementPackageName,
		replacementEvidence ?? undefined,
		asOf,
	)
	const { packageRepositoryUrl } = releaseEvidence
	return crateChanges.map((crateChange) => ({ ...crateChange, packageRepositoryUrl }))
}

function toCrateEvidenceLoader(
	{ asOf, isPrivate, loadRustEvidence }: PackageChangeRead,
	packageCoverageGaps: PackageCoverageGap[],
	signal?: AbortSignal,
): CrateEvidenceLoader {
	const readCrateEvidence =
		loadRustEvidence ?? createRustEvidenceReader({ isPublicRepository: !isPrivate, asOf, signal })
	const lookUpCrate = createRegistryLookup({ ecosystem: "cargo", packageCoverageGaps, signal })
	// the read of a replacement crate is kept, so several packages that name one replacement ask about that crate once.
	// a crate's own read is asked for once and is not kept, so its release notes are freed after the crate
	const replacementEvidenceByName = new Map<string, PackageReleaseEvidence | null>()
	return async (packageName, installedVersions) => {
		// a replacement crate is read with no installed version. return its read if that already ended, with or without
		// evidence
		const isReplacementRead = installedVersions.length === 0
		const replacementEvidence = isReplacementRead ? replacementEvidenceByName.get(packageName) : undefined
		if (replacementEvidence !== undefined) {
			return replacementEvidence
		}

		// look the crate up and keep the read of a replacement
		const releaseEvidence = await lookUpCrate(packageName, () => readCrateEvidence(packageName, installedVersions))
		if (isReplacementRead) {
			replacementEvidenceByName.set(packageName, releaseEvidence)
		}
		return releaseEvidence
	}
}
