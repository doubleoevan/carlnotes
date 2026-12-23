// find the package changes of Maven and Gradle builds with one lookup for each version of a package
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { readGradleDependencies } from "./gradleDependencies"
import { bindJvmCallSites } from "./jvmCallSites"
import type { JvmDependencies } from "./jvmDependencyRows"
import { createMavenCentralReader, type MavenCentralReader } from "./mavenCentralReader"
import { readMavenDependencies } from "./mavenDependencies"
import { createMavenEvidenceReader } from "./mavenPackageEvidence"
import { type MavenCoordinate, toMavenCoordinate, toMavenPackageName } from "./mavenRegistry"
import type { PackageUsage } from "./packageCallSites"
import { packageChangeCandidates } from "./packageChangeCandidates"
import type { PackageChangeRead } from "./packageChangeFinder"
import { packageReleaseCoverageReasons } from "./packageCoverage"
import { type PackageDependency, toPackageVersionKey } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"

type LoadMavenPackageChangesOptions = {
	files: Map<string, string>
	packageUsage: PackageUsage
	packageChangeRead: PackageChangeRead
	packageCoverageGaps: PackageCoverageGap[]
	signal?: AbortSignal
}

type MavenPackageChanges = {
	// the packages of every Maven module and Gradle project
	dependencies: PackageDependency[]
	packageChanges: InspectionPackageChange[]
	// Maven Central listed the installed version of at least one package
	hasEvidence: boolean
	// a build file left a package or its version unknown
	hasUnknownPackages: boolean
}

/**
 * Reads the packages of every Maven module and Gradle project and collects their changes.
 */
export async function loadMavenPackageChanges({
	files,
	packageUsage,
	packageChangeRead,
	packageCoverageGaps,
	signal,
}: LoadMavenPackageChangesOptions): Promise<MavenPackageChanges> {
	// every step shares one reader of Maven Central, so a registry that stays down is asked once
	const { isPrivate, asOf } = packageChangeRead
	const mavenCentralReader =
		packageChangeRead.mavenCentralReader ?? createMavenCentralReader({ isRepositoryPublic: !isPrivate, signal })
	const jvmDependencies = await readJvmDependencies({ files, packageUsage, mavenCentralReader })
	const hasUnknownPackages = jvmDependencies.packageCoverageGaps.length > 0

	// read every build before binding the uses. a use can belong to a package of another folder
	bindJvmCallSites({ files, packageUsage, jvmDependencies })
	for (const packageCoverageGap of jvmDependencies.packageCoverageGaps) {
		packageCoverageGaps.push(packageCoverageGap)
	}

	// look each version of a package up once no matter how many workspaces use it
	const loadReleaseEvidence = toReleaseEvidenceLoader({ packageChangeRead, mavenCentralReader, packageCoverageGaps })
	const dependencies = [...jvmDependencies.dependencies.values()]
	const packageChanges: InspectionPackageChange[] = []
	let hasEvidence = false
	for (const versionDependencies of Map.groupBy(dependencies, toPackageVersionKey).values()) {
		const versionChanges = await findVersionChanges({
			versionDependencies,
			loadReleaseEvidence,
			packageCoverageGaps,
			asOf,
		})
		hasEvidence ||= versionChanges !== null
		for (const versionChange of versionChanges ?? []) {
			packageChanges.push(versionChange)
		}
	}
	return { dependencies, packageChanges, hasEvidence, hasUnknownPackages }
}

type ReadBuildsOptions = Pick<LoadMavenPackageChangesOptions, "files" | "packageUsage"> & {
	mavenCentralReader: MavenCentralReader
}

// read the builds of both tools
async function readJvmDependencies({
	files,
	packageUsage,
	mavenCentralReader,
}: ReadBuildsOptions): Promise<JvmDependencies> {
	const buildRead = { files, packageManifests: packageUsage.packageManifests, mavenCentralReader }
	const mavenModules = await readMavenDependencies(buildRead)
	const gradleProjects = await readGradleDependencies(buildRead)

	// a folder can hold a build of each tool for the same code. its pom.xml decides a package whose version both know
	return {
		dependencies: new Map([...gradleProjects.dependencies, ...mavenModules.dependencies]),
		unknownVersionKeys: gradleProjects.unknownVersionKeys.union(mavenModules.unknownVersionKeys),
		inheritedWorkspaces: new Map([...gradleProjects.inheritedWorkspaces, ...mavenModules.inheritedWorkspaces]),
		packageCoverageGaps: [...mavenModules.packageCoverageGaps, ...gradleProjects.packageCoverageGaps],
	}
}

// reads the releases of a package, or returns null after recording why nothing is known about them
type ReleaseEvidenceLoader = (installedCoordinate: MavenCoordinate) => Promise<PackageReleaseEvidence | null>

function toReleaseEvidenceLoader({
	packageChangeRead: { asOf, loadMavenEvidence },
	mavenCentralReader,
	packageCoverageGaps,
}: Pick<LoadMavenPackageChangesOptions, "packageChangeRead" | "packageCoverageGaps"> & {
	mavenCentralReader: MavenCentralReader
}): ReleaseEvidenceLoader {
	const readMavenEvidence = loadMavenEvidence ?? createMavenEvidenceReader({ mavenCentralReader, asOf })
	return async (installedCoordinate) => {
		// return the releases if Maven Central lists the version
		const evidenceRead = await readMavenEvidence(installedCoordinate)
		if ("releaseEvidence" in evidenceRead) {
			return evidenceRead.releaseEvidence
		}

		// record why nothing is known about the package
		const { packageCoverageReason } = evidenceRead
		packageCoverageGaps.push({ packageName: toMavenPackageName(installedCoordinate), packageCoverageReason })
		return null
	}
}

type FindVersionChangesOptions = {
	// one package at one version in each workspace that uses it
	versionDependencies: PackageDependency[]
	loadReleaseEvidence: ReleaseEvidenceLoader
	packageCoverageGaps: PackageCoverageGap[]
	asOf?: Date
}

// collect the changes in every workspace, or return null if Maven Central does not list the installed version
async function findVersionChanges({
	versionDependencies,
	loadReleaseEvidence,
	packageCoverageGaps,
	asOf,
}: FindVersionChangesOptions): Promise<InspectionPackageChange[] | null> {
	// every workspace shares the package and its version
	const [firstDependency] = versionDependencies
	if (!firstDependency) {
		return null
	}
	const { packageName, installedPackageVersion } = firstDependency

	// read the releases once
	const installedCoordinate = toMavenCoordinate({ packageName, packageVersion: installedPackageVersion })
	const releaseEvidence = await loadReleaseEvidence(installedCoordinate)
	if (!releaseEvidence) {
		return null
	}

	// record the gaps once. they are the same in every workspace
	for (const packageCoverageReason of packageReleaseCoverageReasons(firstDependency, releaseEvidence, asOf)) {
		packageCoverageGaps.push({ packageName, packageCoverageReason })
	}
	const { packageMetadataByVersion, packageRepositoryUrl } = releaseEvidence
	const installedMetadata = packageMetadataByVersion[installedPackageVersion]
	if (!installedMetadata) {
		return null
	}

	// read the artifact that the author moved the package to
	// ponytail: a successor that moved again gives a review with no name. follow the chain if builds hit one
	const { replacementPackageName, replacementPackageVersion: replacementVersion = "" } = installedMetadata
	const successorEvidence = replacementPackageName
		? await loadReleaseEvidence(
				toMavenCoordinate({ packageName: replacementPackageName, packageVersion: replacementVersion }),
			)
		: null

	// each workspace's own uses decide which changes matter to it
	const successorMetadataByVersion = successorEvidence?.packageMetadataByVersion ?? {}
	return versionDependencies.flatMap((dependency) => {
		dependency.readRequiredJavaRelease = ({ replacementPackageVersion, targetPackageVersion = "" }) =>
			replacementPackageVersion
				? successorMetadataByVersion[replacementPackageVersion]?.engines?.java
				: packageMetadataByVersion[targetPackageVersion]?.engines?.java
		return packageChangeCandidates(
			dependency,
			releaseEvidence,
			replacementPackageName,
			successorEvidence ?? undefined,
			asOf,
		).map((packageChange) => ({ ...packageChange, packageRepositoryUrl }))
	})
}
