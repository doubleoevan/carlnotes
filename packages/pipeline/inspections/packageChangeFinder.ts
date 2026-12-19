import { posix } from "node:path"
import {
	type InspectionPackageChange,
	type PackageCoverageGap,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReader"
import { closedInspectionPass } from "@carlnotes/db/inspectionDispatchLimits"
import { reportErrorName } from "@carlnotes/server/monitoring"
import type { GoModuleEvidenceReader } from "./goModuleEvidence"
import { loadGoModuleChanges } from "./goPackageChanges"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinder"
import { readInspectionSource } from "./inspectionSourceReader"
import { loadNpmPackageChanges } from "./npmPackageChanges"
import { groupPackageChanges } from "./packageChangeCandidates"
import { readDependencies } from "./packageDependencies"
import { isPackageManifestPath } from "./packageManifestPaths"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import type { PerformanceSite } from "./packageReplacementReviews"
import { rankPackageFeatureAdoptions, readSavedRanking } from "./rankPackageFeatureAdoptions"
import { toUniqueInspectionFindings } from "./verifyInspectionFinding"
import { verifyPackageChanges } from "./verifyPackageChanges"

export type PackageChangeRead = {
	// identify the repository and ranking scope
	repositoryUrl?: string
	performanceSites?: () => Promise<PerformanceSite[]>
	rankScope?: string
	asOf?: Date
	// supply the evidence and checkpoint operations
	metadata: Map<string, string>
	isPrivate: boolean
	loadPackageEvidence?: (packageName: string) => Promise<PackageReleaseEvidence>
	loadGoModuleEvidence?: GoModuleEvidenceReader
	save: (
		packageChanges: InspectionPackageChange[],
		incomplete: boolean,
		fixGuidanceByPackageChangeActionId: Record<string, string>,
		packageCoverageGaps: PackageCoverageGap[],
	) => Promise<void>
}

/**
 * Builds the cited list of package changes before a paid ranking of the first twenty adoptions.
 */
export async function findPackageChangeFindings(
	options: InspectionFinderOptions,
): Promise<InspectionFindingPassCheckpoint> {
	const { packageChangeRead, snapshotFiles, sourceRead, pass, savePass, signal } = options
	if (!packageChangeRead) {
		throw new Error("Missing pinned dependency metadata")
	}
	// Verify manifest citations against the same commit as dependency resolution.
	const packageFiles = new Map([...snapshotFiles, ...packageChangeRead.metadata])
	const metadataManifests = await readMetadataManifests(packageChangeRead.metadata, signal)
	const packageManifests = [...sourceRead.packageManifests, ...metadataManifests]
	const { dependencies, packageCoverageGaps } = readDependencies(packageFiles, { ...sourceRead, packageManifests })
	if (!dependencies.length && !packageCoverageGaps.length) {
		packageCoverageGaps.push({ packageCoverageReason: "No direct registry dependencies could be checked." })
	}
	// load the npm and Go changes into one list. one report holds the changes of both ecosystems
	const npmDependencies = dependencies.filter(({ ecosystem }) => ecosystem !== "go")
	const goDependencies = dependencies.filter(({ ecosystem }) => ecosystem === "go")
	const packageChanges = await loadNpmPackageChanges({
		dependencies: npmDependencies,
		packageChangeRead,
		packageCoverageGaps,
		signal,
	})
	packageChanges.push(
		...(await loadGoModuleChanges({ dependencies: goDependencies, packageChangeRead, packageCoverageGaps, signal })),
	)
	const rankedPackageChanges = groupPackageChanges(packageChanges, dependencies)
	// Deterministic package evidence remains publishable even if the optional ranking cannot start.
	let ending: "finished" | "partial" | "stoppedAtBudget" = "finished"
	let packageRankingResult: Awaited<ReturnType<typeof rankPackageFeatureAdoptions>> = { packageRankingCostDollars: 0 }
	try {
		// skip the ranking after Stop. a saved ranking is already paid for and costs nothing to apply
		if (!readSavedRanking(pass) && (await options.stopRequested?.())) {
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
	const { packageRankingCostDollars, ranking, cachePackageRankingScores } = packageRankingResult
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
	const orderedPackageChanges = selectInspectionPackageChanges(rankedPackageChanges)
	const { inspectionFindings, fixGuidanceByPackageChangeActionId } = verifyPackageChanges({
		orderedPackageChanges,
		dependencies,
		snapshotFiles: packageFiles,
		packageManifests,
	})
	// collapse identical upstream gaps shared by several workspaces
	const uniquePackageCoverageGaps = new Map(packageCoverageGaps.map((gap) => [JSON.stringify(gap), gap]))
	await packageChangeRead.save(
		orderedPackageChanges,
		uniquePackageCoverageGaps.size > 0,
		fixGuidanceByPackageChangeActionId,
		[...uniquePackageCoverageGaps.values()],
	)
	const completedPass = {
		...pass,
		step: pass.step + 1,
		spentDollars,
		packageFeatureAdoptionRanking: undefined,
		upgradeRanking: undefined,
		findings: toUniqueInspectionFindings(inspectionFindings),
		ending: { status: ending, riskPlaces: [] },
	}
	await savePass(completedPass, 0)
	return completedPass
}

// the plan's read covers the selected files alone. read the manifests that Tech Stack added to the selection
async function readMetadataManifests(
	metadataFiles: Map<string, string>,
	signal?: AbortSignal,
): Promise<SourceReaderPackageManifest[]> {
	// keep the manifests with text. an oversized manifest is listed with no text
	const manifestFiles = new Map(
		[...metadataFiles].filter(
			([filePath, fileText]) => fileText && (isPackageManifestPath(filePath) || posix.basename(filePath) === "go.work"),
		),
	)
	if (!manifestFiles.size) {
		return []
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
