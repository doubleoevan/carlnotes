import type { InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { toInspectionReservationCents } from "@carlnotes/contracts/inspections"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { findInspectionFindings } from "@carlnotes/pipeline/inspections/findInspectionFindings"
import { createMemoryCheckpointStore } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import type { FixtureEvidence } from "@carlnotes/pipeline/inspections/inspectionFinderOptions"
import { toMavenPackageName } from "@carlnotes/pipeline/inspections/mavenRegistry"
import type { PackageReleaseEvidence } from "@carlnotes/pipeline/inspections/packageReleaseEvidence"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import { listLostInspectionFindings } from "./evaluateInspectionFixture"
import { canUseFileNotes, fixtureReadPlan } from "./inspectionEvalPolicy"
import { proofAnalyzer, recordEvalSpend } from "./inspectionEvalSpend"
import { fixtureReadOutcome } from "./inspectionFixtures"
import { toInspectionModelCallReport } from "./inspectionModelCallReport"
import {
	readStackFixture,
	TECH_STACK_FIXTURES,
	type TechStackFixture,
	type TechStackFixtureName,
} from "./techStackFixtures"

const fixtureFindingTypes = new Map([
	["adopt", "adoptPackageFeature"],
	["replace", "replacePackage"],
	["review", "reviewPackageChange"],
])

type TechStackRead = { inspectionModel: InspectionModel | undefined; shouldUseFileNotes: boolean }
type PackageSave = import("@carlnotes/pipeline/inspections/packageChangeFinder").PackageChangeRead["save"]
type PackageDecisions = Awaited<ReturnType<typeof findInspectionFindings>>["decisions"]
type TechStackBaseline = {
	fixturePair?: FixtureEvidence
	decisions?: PackageDecisions
	setupDollars: number
	packages?: Parameters<PackageSave>[0]
	inspectionFindings: VerifiedInspectionFinding[]
}
async function packageBaseline(
	fixture: TechStackFixture,
	pairedRead: Awaited<ReturnType<typeof fixtureReadPlan>> | undefined,
	{ inspectionModel, shouldUseFileNotes }: TechStackRead,
): Promise<TechStackBaseline> {
	if (!pairedRead) {
		return { setupDollars: 0, inspectionFindings: [] }
	}
	// Keep the predecessor's verified package evidence independent of the target's scores.
	const modelAttempts = new Map<string, InspectionModelAttempt>()
	const priorRead: TechStackBaseline = { setupDollars: 0, fixturePair: { notes: new Map() }, inspectionFindings: [] }
	const predecessorStore = createMemoryCheckpointStore()
	const predecessorResult = await withInspectionCalls(
		"tech-stack-before",
		"finder",
		() =>
			findTechStackFindings({
				fixture,
				snapshotFiles: pairedRead.predecessor,
				fixturePair: priorRead.fixturePair,
				shouldUseFileNotes,
				checkpointStore: predecessorStore,
				readMode: "full",
				rankScope: JSON.stringify([inspectionModel, "before", pairedRead.previous.map.digest]),
				save: async (packageRows) => {
					priorRead.packages = structuredClone(packageRows)
				},
				asOf: new Date("2026-12-07T00:00:00Z"),
			}),
		async (modelAttempt, pendingCents) => {
			await recordEvalSpend({ ...modelAttempt, readMode: "incremental" }, pendingCents)
			modelAttempts.set(modelAttempt.id, modelAttempt)
		},
		inspectionModel
			? { inspectionKind: "upgrades", inspectionModel, fixtureAnalyzer: proofAnalyzer(inspectionModel) }
			: undefined,
	)
	if (predecessorResult.passEnding !== "finished" || !predecessorResult.inspectionFindings.length) {
		throw new Error("Incomplete Tech Stack predecessor")
	}
	priorRead.decisions = predecessorResult.decisions
	priorRead.inspectionFindings = predecessorResult.inspectionFindings
	priorRead.setupDollars = [...modelAttempts.values()].reduce(
		(totalDollars, modelAttempt) => totalDollars + (modelAttempt.costDollars ?? 0),
		0,
	)

	const recordedModelAttempts = [...modelAttempts.values()]
	// Require a complete predecessor on the selected model.
	if (
		!priorRead.packages?.length ||
		recordedModelAttempts.some((modelAttempt) => modelAttempt.costDollars === null) ||
		toInspectionModelCallReport({
			attempts: recordedModelAttempts,
			inspectionKind: "upgrades",
			inspectionModel,
			analyzer: proofAnalyzer(inspectionModel),
		}).otherModelCallCount
	) {
		throw new Error("Invalid package predecessor")
	}
	// Return the prior package list with its setup cost.
	return priorRead
}

/**
 * Exercises the real inspection alias against an immutable synthetic repository and frozen upstream evidence, on the
 * bound platform model if one is given. An incremental read starts from a read of the same model. A comparison can name
 * another baseline model. Both reads then use file notes only where an Inspection does.
 */
export async function runTechStackEval(
	inspectionModel?: InspectionModel,
	readMode: "full" | "incremental" = "full",
	fixtureName: TechStackFixtureName = "tech-stack",
	comparison?: {
		fixtureAnalyzer?: InspectionModel
		frozenRead?: ReadonlyMap<string, import("@carlnotes/pipeline/inspections/inspectionFileNotes").InspectionFileNote>
		baselineInspectionModel?: InspectionModel
	},
): Promise<{
	report: {
		fixtureName: string
		setupDollars: number
		readMode: "full" | "incremental"
		previousDigest?: string
		targetDigest?: string
		priorPackageCount?: number
		removedPackageCount?: number
		receiptDollars: number
		unknownReceipts: number
		bytes: number
		digest: string
		unsupported: number
		found: number
		foundPlantedPaths: string[]
		// the baseline's findings that this read closed, without the findings in the changed file
		lostInspectionFindings: string[]
		flagged: number
		extra: number
		// the units, those passed, and whether the bar is met
		unitCount: number
		passedUnitCount: number
		isBarMet: boolean
		// what the ranking and the architecture read cost
		rankingDollars: number
		architectureDollars: number
		costDollars: number
		// how the pass ended, the models that served its calls, and the calls off the bound model's aliases
		passEnding: string
		decisions?: PackageDecisions
		predecessorDecisions?: PackageDecisions
		reportGaps: ReturnType<typeof fixtureReadOutcome>["reportGaps"]
		// the packages and manifests that the read could not check, each with its reason
		packageCoverageGaps: Parameters<PackageSave>[3]
		modelIds: string[]
		failedCalls: number
		emptyCalls: number
		otherModelCallCount: number
	}
	result: Awaited<ReturnType<typeof findInspectionFindings>>
}> {
	const binding = stackBinding(inspectionModel, comparison?.fixtureAnalyzer, readMode)
	const { baselineRead, shouldUseFileNotes } = toTechStackReads({
		inspectionModel,
		baselineInspectionModel: comparison?.baselineInspectionModel,
	})
	// read the named fixture
	const { digest, minimumFoundCount, maximumExtraCount, toExpectedFix } = TECH_STACK_FIXTURES[fixtureName]
	const fixture = await readStackFixture(fixtureName)
	const snapshotFiles = new Map(Object.entries(fixture.files))
	const checkpointStore = createMemoryCheckpointStore()
	// record each call, on the bound model if one is given
	const attempts = new Map<string, InspectionModelAttempt>()
	// Recreate the predecessor package list and refresh all packages against the new usage.
	const pairedRead =
		readMode === "incremental" ? await fixtureReadPlan(fixtureName, snapshotFiles, "upgrades") : undefined
	const rankScope = JSON.stringify([inspectionModel, readMode, pairedRead?.target ?? digest])
	const {
		setupDollars,
		fixturePair,
		packages: previousPackages,
		decisions: predecessorDecisions,
		inspectionFindings: earlierInspectionFindings,
	} = await packageBaseline(fixture, pairedRead, baselineRead)
	const comparedPackages = new Set(previousPackages?.map((packageRow) => packageRow.packageName))
	let packageCoverageGaps: Parameters<PackageSave>[3] = []
	const findInspectionFindingsResult = await withInspectionCalls(
		fixtureName,
		"finder",
		() =>
			findTechStackFindings({
				fixture,
				snapshotFiles,
				fixturePair,
				shouldUseFileNotes,
				frozenRead: comparison?.frozenRead,
				checkpointStore,
				readMode,
				rankScope,
				save: async (packageRows, _isIncomplete, _fixGuidance, savedCoverageGaps) => {
					for (const packageRow of packageRows) {
						comparedPackages.delete(packageRow.packageName)
					}
					packageCoverageGaps = savedCoverageGaps
				},
			}),
		async (modelAttempt, pendingCents) => {
			await recordEvalSpend({ ...modelAttempt, readMode }, pendingCents)
			attempts.set(modelAttempt.id, modelAttempt)
		},
		binding,
	)
	// Score planted, clean and unlabelled findings independently from Performance and Quality.
	const inspectionFindingPaths = new Set(findInspectionFindingsResult.inspectionFindings.map((row) => row.filePath))
	const verifiedPaths = new Set<string>()
	let unsupportedCount = 0
	for (const row of findInspectionFindingsResult.inspectionFindings) {
		// A path alone cannot prove the action, target and citation match the frozen evidence.
		const expected = fixture.expected[row.filePath]
		if (!expected) {
			continue
		}

		// a finding is supported if its action and fix text match the expected ones, once a path
		const [kind, ...lines] = expected
		const expectedFix = toExpectedFix(lines, row.filePath)
		const expectedFindingType = kind && fixtureFindingTypes.get(kind)
		if (expectedFindingType !== row.findingType || row.fix !== expectedFix || verifiedPaths.has(row.filePath)) {
			unsupportedCount++
			continue
		}

		// a supported path counts once
		verifiedPaths.add(row.filePath)
	}

	// the planted paths found, the clean paths flagged, and the findings on neither
	const foundPlantedPaths = fixture.planted.filter((path) => verifiedPaths.has(path))
	const foundCount = foundPlantedPaths.length
	const flaggedCount = fixture.clean.filter((path) => inspectionFindingPaths.has(path)).length
	const extraCount = findInspectionFindingsResult.inspectionFindings.filter(
		(row) => !fixture.planted.includes(row.filePath) && !fixture.clean.includes(row.filePath),
	).length
	const rankingDollars = (await checkpointStore.read())?.pass.spentDollars ?? 0

	// the models that served the calls, and the calls on an alias the bound model does not run
	const modelCallReport = toInspectionModelCallReport({
		attempts: [...attempts.values()],
		analyzer: comparison?.fixtureAnalyzer ?? proofAnalyzer(inspectionModel),
		inspectionKind: "upgrades",
		inspectionModel,
	})
	const checkpoint = await checkpointStore.read()
	if (!checkpoint) {
		throw new Error("Tech Stack read did not save a checkpoint")
	}
	const outcome = fixtureReadOutcome(checkpoint, false)
	const report = {
		failedCalls: [...attempts.values()].filter((call) => call.status !== "succeeded").length,
		emptyCalls: [...attempts.values()].filter((call) => !call.tokens?.output).length,
		fixtureName,
		readMode,
		setupDollars,
		previousDigest: pairedRead?.previous.map.digest,
		targetDigest: pairedRead?.target,
		priorPackageCount: previousPackages?.length,
		removedPackageCount: comparedPackages.size,
		bytes: [...snapshotFiles.values()].reduce((totalBytes, fileText) => totalBytes + Buffer.byteLength(fileText), 0),
		receiptDollars: [...attempts.values()].reduce(
			(totalDollars, modelAttempt) => totalDollars + (modelAttempt.costDollars ?? 0),
			0,
		),
		unknownReceipts: [...attempts.values()].filter((modelAttempt) => modelAttempt.costDollars === null).length,
		digest,
		unsupported: unsupportedCount,
		found: foundCount,
		foundPlantedPaths,
		lostInspectionFindings: listLostInspectionFindings(earlierInspectionFindings, {
			openFindings: findInspectionFindingsResult.inspectionFindings,
			changedPath: pairedRead?.changedPath,
		}),
		flagged: flaggedCount,
		extra: extraCount,
		unitCount: fixture.planted.length + fixture.clean.length,
		passedUnitCount: foundCount + fixture.clean.length - flaggedCount,
		isBarMet:
			outcome.passEnding === "finished" &&
			foundCount >= minimumFoundCount &&
			!unsupportedCount &&
			!flaggedCount &&
			extraCount <= maximumExtraCount,
		rankingDollars,
		architectureDollars: findInspectionFindingsResult.architectureDollars,
		costDollars: rankingDollars + findInspectionFindingsResult.architectureDollars,
		decisions: checkpoint.pass.decisions ?? [],
		predecessorDecisions,
		packageCoverageGaps,
		...outcome,
		...modelCallReport,
	}
	console.log(JSON.stringify(report))
	return { report, result: findInspectionFindingsResult }
}

// the Tech Stack pass on the fixture's snapshot, with every upstream read served from the frozen evidence
async function findTechStackFindings({
	fixturePair,
	shouldUseFileNotes,
	frozenRead,
	fixture,
	snapshotFiles,
	checkpointStore,
	readMode,
	rankScope,
	save,
	asOf = new Date("2026-12-08T00:00:00Z"),
}: {
	fixturePair?: TechStackBaseline["fixturePair"]
	shouldUseFileNotes: boolean
	frozenRead?: ReadonlyMap<string, import("@carlnotes/pipeline/inspections/inspectionFileNotes").InspectionFileNote>
	save: PackageSave
	asOf?: Date
	readMode: "full" | "incremental"
	rankScope: string
	fixture: TechStackFixture
	snapshotFiles: Map<string, string>
	checkpointStore: ReturnType<typeof createMemoryCheckpointStore>
}): ReturnType<typeof findInspectionFindings> {
	// keep the frozen repository and its digest independent of internal field names
	const loadFrozenEvidence = async (packageName: string): Promise<PackageReleaseEvidence> => {
		const frozenPackageSource = fixture.sources[packageName]
		if (!frozenPackageSource) {
			throw new Error("Unexpected fixture lookup")
		}
		const { latest, versions, dates, alternative, measurement, ...evidence } = frozenPackageSource
		return {
			...evidence,
			latestStablePackageVersion: latest,
			packageMetadataByVersion: versions,
			publishedAtByPackageVersion: dates,
			replacementPackageName: alternative,
			measurement: measurement && {
				installedPackageMeasurement: measurement.before,
				replacementPackageMeasurement: measurement.after,
				benchmarkMetric: measurement.metric,
			},
		}
	}
	// PyPI and crates.io name a replacement on the release that the author retired
	const loadRetiredReleaseEvidence = async (packageName: string): Promise<PackageReleaseEvidence> => {
		const frozenPackageEvidence = await loadFrozenEvidence(packageName)
		// Bind the frozen package's alternative to its retired version.
		const packageMetadataByVersion = Object.fromEntries(
			Object.entries(frozenPackageEvidence.packageMetadataByVersion).map(([packageVersion, versionMetadata]) => [
				packageVersion,
				versionMetadata.deprecated
					? { ...versionMetadata, replacementPackageName: frozenPackageEvidence.replacementPackageName }
					: versionMetadata,
			]),
		)
		return { ...frozenPackageEvidence, packageMetadataByVersion }
	}
	return findInspectionFindings({
		useFileNotes: shouldUseFileNotes,
		fixturePair,
		frozenRead,
		checkpointStore,
		inspectionKind: "upgrades",
		// the fixtures are public repositories, so a prompt keeps their addresses
		repository: { githubRepositoryId: 1, visibility: "public" },
		modulePaths: null,
		readMode,
		reservedCents: toInspectionReservationCents("upgrades"),
		snapshotFiles,
		sourceRead: await readSnapshotSource({ snapshotFiles, inspectionKind: "upgrades" }),
		treeEntries: [...snapshotFiles].map(([path, body]) => ({ path, size: body.length })),
		context: { releases: [], pages: [], costDollars: 0 },
		packageChangeRead: {
			rankScope,
			asOf,
			isPrivate: false,
			metadata: new Map(Object.entries(fixture.metadata ?? {})),
			loadPackageEvidence: loadFrozenEvidence,
			loadGoModuleEvidence: loadFrozenEvidence,
			loadPythonEvidence: loadRetiredReleaseEvidence,
			loadRustEvidence: loadRetiredReleaseEvidence,
			loadMavenEvidence: async (mavenCoordinate) => ({
				releaseEvidence: await loadFrozenEvidence(toMavenPackageName(mavenCoordinate)),
			}),
			loadPackagistEvidence: loadFrozenEvidence,
			loadNugetEvidence: loadFrozenEvidence,
			loadGemEvidence: loadFrozenEvidence,
			loadSwiftEvidence: loadFrozenEvidence,
			loadPodEvidence: loadFrozenEvidence,
			save,
		},
	})
}

// choose how the baseline's read and the read after it run. with a named baseline model, both reads use file notes only
// where an Inspection does
function toTechStackReads({
	inspectionModel,
	baselineInspectionModel,
}: {
	inspectionModel: InspectionModel | undefined
	baselineInspectionModel: InspectionModel | undefined
}): { baselineRead: TechStackRead; shouldUseFileNotes: boolean } {
	if (!baselineInspectionModel) {
		return { baselineRead: { inspectionModel, shouldUseFileNotes: true }, shouldUseFileNotes: true }
	}
	return {
		baselineRead: {
			inspectionModel: baselineInspectionModel,
			shouldUseFileNotes: canUseFileNotes(baselineInspectionModel),
		},
		shouldUseFileNotes: canUseFileNotes(inspectionModel ?? baselineInspectionModel, baselineInspectionModel),
	}
}

function stackBinding(
	reader: InspectionModel | undefined,
	analyzer: InspectionModel | undefined,
	mode: "full" | "incremental",
) {
	// Prevent comparisons from silently dropping the requested analyzer.
	if (analyzer && mode !== "full") {
		throw Error("Incremental comparison needs paired evidence")
	}
	if (!reader && !analyzer) {
		return undefined
	}
	return {
		inspectionKind: "upgrades" as const,
		inspectionModel: reader ?? "anthropicStandard",
		fixtureAnalyzer: analyzer ?? proofAnalyzer(reader),
	}
}
