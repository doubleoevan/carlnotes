import { posix } from "node:path"
import type {
	InspectionPackageChange,
	PackageCoverageGap,
	PackageEcosystem,
} from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { closedInspectionPass } from "@carlnotes/db/inspectionDispatchLimits"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { appendItems } from "./appendItems"
import { isMsbuildFile } from "./dotnetManifestPaths"
import { createRubyGemsRegistry, type GemEvidenceReader } from "./gemReleaseEvidence"
import type { GoModuleEvidenceReader } from "./goModuleEvidence"
import { loadGoModuleChanges } from "./goPackageChanges"
import { groupPackageChanges } from "./groupPackageChanges"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { recordDecision } from "./inspectionDecisions"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { readInspectionSource } from "./inspectionSourceReader"
import type { MavenCentralReader } from "./mavenCentralReader"
import { loadMavenPackageChanges } from "./mavenPackageChanges"
import type { MavenEvidenceReader } from "./mavenPackageEvidence"
import { loadNpmPackageChanges } from "./npmPackageChanges"
import { createNugetRegistry, type NugetEvidenceReader } from "./nugetPackageEvidence"
import { listReportedChanges } from "./packageChangeList"
import { listReportedGaps } from "./packageCoverage"
import { type PackageDependency, readDependencies } from "./packageDependencies"
import { isCargoManifest, isJvmBuildFile, isPackageManifestPath } from "./packageManifestPaths"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import type { PerformanceSite } from "./packageReplacementReviews"
import { createPackagistRegistry, type PackagistEvidenceReader } from "./packagistRegistry"
import { bindPodImports } from "./podImports"
import { createPodSourceReader } from "./podSource"
import { loadPythonPackageChanges } from "./pythonPackageChanges"
import type { PythonEvidenceReader } from "./pythonRegistry"
import { rankPackageFeatureAdoptions, readSavedRanking } from "./rankPackageFeatureAdoptions"
import { loadRegistryPackageChanges } from "./registryPackageChanges"
import { UNVERIFIED_CRATE_REASON } from "./rustDependencies"
import { createCratesIoRegistry, type RustEvidenceReader } from "./rustRegistry"
import { addCandidates } from "./staticCheckCounts"
import { createPodRegistry, createSwiftRegistry, type SwiftEvidenceReader } from "./swiftRegistry"
import { toUniqueInspectionFindings } from "./verifyInspectionFinding"
import { verifyPackageChanges } from "./verifyPackageChanges"

export type PackageChangeRead = {
	// identify the repository and ranking scope
	repositoryUrl?: string
	performanceSites?: () => Promise<PerformanceSite[]>
	rankScope?: string
	registryCheckpoint?: { inspectionId: string; topicId: string; commitSha: string }
	asOf?: Date
	// supply the evidence and checkpoint operations
	metadata: Map<string, string>
	isPrivate: boolean
	loadPackageEvidence?: (packageName: string) => Promise<PackageReleaseEvidence>
	loadGoModuleEvidence?: GoModuleEvidenceReader
	loadPythonEvidence?: PythonEvidenceReader
	loadRustEvidence?: RustEvidenceReader
	loadPackagistEvidence?: PackagistEvidenceReader
	loadNugetEvidence?: NugetEvidenceReader
	loadGemEvidence?: GemEvidenceReader
	loadSwiftEvidence?: SwiftEvidenceReader
	loadPodEvidence?: SwiftEvidenceReader
	// a Maven or Gradle build needs published POMs to decide its versions before any release is read
	mavenCentralReader?: MavenCentralReader
	loadMavenEvidence?: MavenEvidenceReader
	save: (
		packageChanges: InspectionPackageChange[],
		incomplete: boolean,
		fixGuidanceByPackageChangeActionId: Record<string, string>,
		packageCoverageGaps: PackageCoverageGap[],
	) => Promise<void>
}

// why an action of these ecosystems is left out if no declaration or call site of the package could be verified
const UNVERIFIED_ACTION_REASONS: Partial<Record<PackageEcosystem, string>> = {
	pypi: "Couldn’t verify the Python declaration or call site.",
	cargo: UNVERIFIED_CRATE_REASON,
	maven: "Couldn’t verify the line that declares this package or its call site.",
	composer: "Couldn’t verify the line that requires this package or its call site.",
	nuget: "Couldn’t verify the line that decides this package’s version or its call site.",
	swift: "Could not verify the Swift declaration or its use.",
	cocoapods: "Could not verify the pod declaration or its use.",
	rubygems: "Couldn’t verify the line that declares this package or its call site.",
}

/**
 * Builds the cited list of package changes before a paid ranking of the first twenty adoptions.
 */
export async function findPackageChangeFindings(
	options: PackageFinderOptions,
): Promise<InspectionFindingPassCheckpoint> {
	const { packageChangeRead, snapshotFiles, sourceRead, pass, savePass, signal } = options
	if (!packageChangeRead) {
		throw new Error("Missing pinned dependency metadata")
	}
	// Verify manifest citations against the same commit as dependency resolution.
	const packageFiles = new Map([...snapshotFiles, ...packageChangeRead.metadata])
	const metadataManifests = await readMetadataManifests(packageChangeRead.metadata, snapshotFiles, signal)
	const packageManifests = [...sourceRead.packageManifests, ...metadataManifests]
	const packageUsage = { ...sourceRead, packageManifests }
	const { dependencies, packageCoverageGaps } = readDependencies(packageFiles, packageUsage)
	// Reuse the same podspec for import ownership and version evidence.
	const readPodSource = createPodSourceReader()
	await bindPodImports(packageUsage, dependencies, packageChangeRead, packageCoverageGaps, signal, readPodSource)
	// Dispatch only legacy and npm dependencies to npm.
	const npmDependencies = dependencies.filter(({ ecosystem }) => (ecosystem ?? "npm") === "npm")
	const goDependencies = dependencies.filter(({ ecosystem }) => ecosystem === "go")
	const packageChanges = await loadNpmPackageChanges({
		dependencies: npmDependencies,
		packageChangeRead,
		packageCoverageGaps,
		signal,
	})
	appendItems(
		packageChanges,
		await loadGoModuleChanges({ dependencies: goDependencies, packageChangeRead, packageCoverageGaps, signal }),
	)
	const pythonPackageChanges = await loadPythonPackageChanges(
		dependencies,
		packageChangeRead,
		packageCoverageGaps,
		signal,
	)
	appendItems(packageChanges, pythonPackageChanges.changes)
	let hasRegistryEvidence = pythonPackageChanges.hasEvidence
	const packageRegistries = [
		createCratesIoRegistry,
		createPackagistRegistry,
		createNugetRegistry,
		createRubyGemsRegistry,
		createSwiftRegistry,
		() => createPodRegistry(packageChangeRead, readPodSource, signal),
	]
	for (const createPackageRegistry of packageRegistries) {
		const registryPackageChanges = await loadRegistryPackageChanges({
			packageRegistry: createPackageRegistry(packageChangeRead, signal),
			dependencies,
			packageChangeRead,
			packageCoverageGaps,
			stopRequested: options.stopRequested,
			signal,
		})
		appendItems(packageChanges, registryPackageChanges.packageChanges)
		hasRegistryEvidence ||= registryPackageChanges.hasEvidence
	}

	// a parent or a BOM on Maven Central can decide a version, so these dependencies are read with their changes
	const mavenPackageChanges = await loadMavenPackageChanges({
		files: packageFiles,
		packageUsage,
		packageChangeRead,
		packageCoverageGaps,
		signal,
	})
	const allPackageChanges = [...packageChanges, ...mavenPackageChanges.packageChanges]
	const allDependencies = [...dependencies, ...mavenPackageChanges.dependencies]
	addCandidates(mavenPackageChanges.dependencies.length)
	if (!allDependencies.length && !packageCoverageGaps.length) {
		packageCoverageGaps.push({ packageCoverageReason: "No direct registry dependencies could be checked." })
	}

	const rankedPackageChanges = groupPackageChanges({
		packageChanges: allPackageChanges,
		dependencies: allDependencies,
		snapshotFiles,
	})
	// Deterministic package evidence remains publishable even if the optional ranking cannot start.
	let { ending, packageRankingResult } = await rankAfterDiscovery(options, rankedPackageChanges)
	const { packageRankingCostDollars, ranking, cachePackageRankingScores } = packageRankingResult
	// Require an actual answer when the fallback needs a feature ranking and discovery failed too.
	const needsRanking = rankedPackageChanges.some((change) => change.packageChangeKinds.includes("New features"))
	const finishedFallback = ending === "finished" && (!needsRanking || !!ranking?.scores.length)
	if (finishedFallback) {
		creditPackageRead(options)
	}
	// Keep an exhausted Python, Rust, Composer, NuGet, RubyGems or Maven lookup ungraded through publication and recovery.
	const incompleteRead = pass.usage.missingBytes !== undefined && pass.coveredPaths?.length !== snapshotFiles.size
	const isStackHealthUngraded =
		incompleteRead ||
		isUngradedStack({
			dependencies: allDependencies,
			hasUnknownPackages: mavenPackageChanges.hasUnknownPackages,
			hasRegistryEvidence: hasRegistryEvidence || mavenPackageChanges.hasEvidence,
		})
	// The charged checkpoint must survive either a list write failure or a lost completion write.
	const spentDollars = pass.spentDollars + packageRankingCostDollars
	if (packageRankingCostDollars > 0) {
		await savePass(
			{ ...pass, spentDollars, packageFeatureAdoptionRanking: ranking, upgradeRanking: undefined },
			packageRankingCostDollars,
		)
	}
	cachePackageRankingScores?.()
	// Attach verified Inspection Finding fingerprints to the ordered actions.
	const orderedPackageChanges = listReportedChanges(rankedPackageChanges, packageCoverageGaps)
	const { inspectionFindings, fixGuidanceByPackageChangeActionId } = verifyPackageChanges({
		mapFilesByPath: new Map(sourceRead.map.files.map((file) => [file.path, file])),
		orderedPackageChanges,
		onRefusal: (decision) => recordDecision(pass, decision),
		dependencies: allDependencies,
		snapshotFiles: packageFiles,
		packageManifests,
	})
	// Publish a Python, Rust, Composer, NuGet, RubyGems or Maven action only with verified Fix Prompt evidence.
	const publishablePackageChanges = orderedPackageChanges.filter((row) => {
		const unverifiedReason = row.ecosystem && UNVERIFIED_ACTION_REASONS[row.ecosystem]
		if (!unverifiedReason || row.inspectionFindingFingerprint) {
			return true
		}
		packageCoverageGaps.push({
			packageName: row.ecosystem === "swift" || row.ecosystem === "cocoapods" ? undefined : row.packageName,
			packageCoverageReason: unverifiedReason,
		})
		return false
	})

	// Keep incomplete discovery visible even when registry verification succeeded.
	if (incompleteRead && ending === "finished") {
		ending = "partial"
	}
	// save the rows with the gaps that a report can list
	await packageChangeRead.save(
		publishablePackageChanges,
		packageCoverageGaps.length > 0,
		fixGuidanceByPackageChangeActionId,
		listReportedGaps(packageCoverageGaps),
	)
	const completedPass = {
		...pass,
		step: pass.step + 1,
		spentDollars,
		packageFeatureAdoptionRanking: undefined,
		upgradeRanking: undefined,
		findings: toUniqueInspectionFindings(inspectionFindings),
		unfinishedSubjects: isStackHealthUngraded ? ["stackHealth"] : [],
		ending: { status: ending, riskPlaces: [] },
	}
	await savePass(completedPass, 0)
	return completedPass
}

type IsUngradedStackOptions = {
	dependencies: PackageDependency[]
	// A Maven or Gradle build file left a package or its version unknown.
	hasUnknownPackages: boolean
	// PyPI, crates.io, Packagist, NuGet, RubyGems.org or Maven Central listed the version of at least one package.
	hasRegistryEvidence: boolean
}

// An npm or Go dependency always grades the stack. Any other package needs evidence from its registry.
function isUngradedStack({ dependencies, hasUnknownPackages, hasRegistryEvidence }: IsUngradedStackOptions): boolean {
	const hasPackages = dependencies.length > 0 || hasUnknownPackages
	const hasNpmOrGoPackage = dependencies.some(({ ecosystem = "npm" }) => ecosystem === "npm" || ecosystem === "go")
	return hasPackages && !hasNpmOrGoPackage && !hasRegistryEvidence
}

// the plan's read covers the selected files alone. read the manifests that Tech Stack added to the selection
async function readMetadataManifests(
	metadataFiles: Map<string, string>,
	snapshotFiles: ReadonlyMap<string, string>,
	signal?: AbortSignal,
): Promise<SourceReaderPackageManifest[]> {
	// keep the manifests with text. an oversized manifest is listed with no text
	const isManifest = (filePath: string): boolean =>
		[isPackageManifestPath, isJvmBuildFile, isMsbuildFile].some((isKnownManifest) => isKnownManifest(filePath)) ||
		posix.basename(filePath) === "go.work"
	const manifestFiles = new Map([...metadataFiles].filter(([filePath, fileText]) => fileText && isManifest(filePath)))
	if (!manifestFiles.size) {
		return []
	}
	// a Cargo workspace root and a shared file of .NET change what the manifests below them say, so read the selected
	// manifests of their kind again beside them
	for (const isSharedManifest of [isCargoManifest, isMsbuildFile]) {
		if (manifestFiles.keys().some(isSharedManifest)) {
			for (const [filePath, fileText] of snapshotFiles.entries().filter(([path]) => isSharedManifest(path))) {
				manifestFiles.set(filePath, fileText)
			}
		}
	}

	// an unreadable manifest has no line to cite. every other change stays
	try {
		const { packageManifests } = await readInspectionSource({
			files: manifestFiles,
			inspectionKind: "upgrades",
			metrics: {},
			signal,
		})
		return packageManifests
	} catch (error) {
		signal?.throwIfAborted()
		reportErrorName(error, "inspection", { read: "packageManifests" })
		return []
	}
}

type PackageFinderOptions = Omit<InspectionFinderOptions, "modelFiles"> & { missingNotes?: string[] }

function creditPackageRead(options: PackageFinderOptions): void {
	const { sourceRead, pass, snapshotFiles } = options
	// Credit only files that reached the ordinary finder and passed its source checks.
	if (options.missingNotes?.length && !sourceRead.readerFailure) {
		const parsed = new Set(sourceRead.map.files.map((file) => file.path))
		const unread = new Set(sourceRead.unreadPaths)
		const covered = options.missingNotes.filter(
			(path) => snapshotFiles.has(path) && parsed.has(path) && !unread.has(path),
		)
		pass.coveredPaths = [...new Set([...(pass.coveredPaths ?? []), ...covered])]
	}
}

// Keep deterministic package evidence available even if discovery or ranking stopped.
async function rankAfterDiscovery(
	options: Omit<InspectionFinderOptions, "modelFiles">,
	rankedPackageChanges: Parameters<typeof rankPackageFeatureAdoptions>[0],
): Promise<{
	ending: "finished" | "partial" | "stoppedAtBudget"
	packageRankingResult: Awaited<ReturnType<typeof rankPackageFeatureAdoptions>>
}> {
	const { pass } = options
	let ending: "finished" | "partial" | "stoppedAtBudget" = "finished"
	let packageRankingResult: Awaited<ReturnType<typeof rankPackageFeatureAdoptions>> = { packageRankingCostDollars: 0 }
	try {
		// skip the ranking after Stop. a saved ranking is already paid for and costs nothing to apply
		if (pass.ending) {
			ending = pass.ending.status === "stoppedAtBudget" ? "stoppedAtBudget" : "partial"
		} else if (!readSavedRanking(pass) && (await options.stopRequested?.())) {
			ending = "partial"
		} else {
			packageRankingResult = await rankPackageFeatureAdoptions(rankedPackageChanges, options)
		}
	} catch (error) {
		// Distinguish a rejected authorization from a provider error.
		const inspectionPassClosedError = closedInspectionPass(error)
		if (!inspectionPassClosedError) {
			throw error
		}
		ending = inspectionPassClosedError.reason === "budget" ? "stoppedAtBudget" : "partial"
	}
	return { ending, packageRankingResult }
}
