import { createHash } from "node:crypto"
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
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import { proofAnalyzer, recordEvalSpend } from "./inspectionEvalSpend"
import { fixtureReadOutcome } from "./inspectionFixtures"
import { toInspectionModelCallReport } from "./inspectionModelCallReport"

type Fixture = {
	files: Record<string, string>
	// the files beside the manifests that an Inspection reads outside the snapshot
	metadata?: Record<string, string>
	sources: Record<
		string,
		Omit<
			PackageReleaseEvidence,
			"latestStablePackageVersion" | "packageMetadataByVersion" | "publishedAtByPackageVersion" | "measurement"
		> & {
			// the frozen evidence's own field names
			latest: string
			versions: PackageReleaseEvidence["packageMetadataByVersion"]
			dates: Record<string, string>
			alternative?: string
			measurement?: { before: number; after: number; metric: string }
		}
	>
	// the planted and clean paths, and each planted path's expected action and fix lines
	planted: string[]
	clean: string[]
	expected: Record<string, string[]>
}
const fixtureFindingTypes = new Map([
	["adopt", "adoptPackageFeature"],
	["replace", "replacePackage"],
	["review", "reviewPackageChange"],
])

// the expected fix of a fixture whose expected lines are the whole Fix Prompt
const joinFixLines = (fixLines: string[]): string => fixLines.join("\n")

// the frozen fixtures by name, with each fixture's digest, its found-path bar and the most findings that it allows on
// a path with no label
export const TECH_STACK_FIXTURES = {
	"tech-stack-python": {
		digest: "cd1dcde99440357ba85f57155dbedfd99ffbd0a6b311a4d128d003239b47766e",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-rust": {
		digest: "44ab97d9e34a9475e7e48c930463b794b2bf3e439c9b840aa702196b57f795c6",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-jvm": {
		digest: "71b07aa996b4a87e593c6e0120d04e6dd131807f563c85b1e343a6eca76b6534",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-php": {
		digest: "e0b9e53e4f8d78a545f8c76c5fdd63539ac70b9e5c8c90bd0d9215eff68b4580",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-dotnet": {
		digest: "0e9c9d13d8ac98b61361b8ebd8261827fa80c467d3da730d9e525d6df036b3b2",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-ruby": {
		digest: "c84c8aa08adf25560287d21210bc4afdd0448fe63b9cd68e575c714dd774910d",
		minimumFoundCount: 2,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack": {
		digest: "08725a53a0e3dcc3d13989c3724c99c6f80899313f1b41c7eac00f79deaefda7",
		minimumFoundCount: 9,
		maximumExtraCount: 2,
		toExpectedFix: (lines: string[], filePath: string): string =>
			[
				...lines,
				"Refresh the lockfile with npm. npm run test.",
				filePath === "src/page-kit.ts" ? "src/page-kit.ts:2, src/views/Preview.vue:5" : filePath.concat(":2"),
			].join("\n"),
	},
	"tech-stack-go": {
		digest: "5df14f3bc481bb4f8b88681ae41f285a756efba61d9a069827023ce49e3349cb",
		minimumFoundCount: 7,
		maximumExtraCount: 2,
		toExpectedFix: joinFixLines,
	},
}
export type TechStackFixtureName = keyof typeof TECH_STACK_FIXTURES

// Check the immutable fixture against its reviewed digest.
export async function readStackFixture(fixtureName: TechStackFixtureName): Promise<Fixture> {
	const { digest } = TECH_STACK_FIXTURES[fixtureName]
	const fixtureJsonText = await Bun.file(new URL(`./${fixtureName}.json`, import.meta.url)).text()

	// Reject a changed repository or label before making a model call.
	if (
		createHash("sha256")
			.update(`${JSON.stringify(JSON.parse(fixtureJsonText), null, 2)}\n`)
			.digest("hex") !== digest
	) {
		throw new Error("Tech Stack fixture changed")
	}

	const fixture: Fixture = JSON.parse(fixtureJsonText)

	return fixture
}

type PackageSave = import("@carlnotes/pipeline/inspections/packageChangeFinder").PackageChangeRead["save"]
type PackageDecisions = Awaited<ReturnType<typeof findInspectionFindings>>["decisions"]
type TechStackBaseline = {
	fixturePair?: FixtureEvidence
	decisions?: PackageDecisions
	setupDollars: number
	packages?: Parameters<PackageSave>[0]
}
async function packageBaseline(
	fixture: Fixture,
	pairedRead: Awaited<ReturnType<typeof fixtureReadPlan>> | undefined,
	inspectionModel?: InspectionModel,
): Promise<TechStackBaseline> {
	if (!pairedRead) {
		return { setupDollars: 0 }
	}
	// Keep the predecessor's verified package evidence independent of the target's scores.
	const modelAttempts = new Map<string, InspectionModelAttempt>()
	const priorRead: TechStackBaseline = { setupDollars: 0, fixturePair: { notes: new Map() } }
	const predecessorStore = createMemoryCheckpointStore()
	const predecessorResult = await withInspectionCalls(
		"tech-stack-before",
		"finder",
		() =>
			findTechStackFindings({
				fixture,
				snapshotFiles: pairedRead.predecessor,
				fixturePair: priorRead.fixturePair,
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
 * bound platform model if one is given.
 */
export async function runTechStackEval(
	inspectionModel?: InspectionModel,
	readMode: "full" | "incremental" = "full",
	fixtureName: TechStackFixtureName = "tech-stack",
	comparison?: {
		fixtureAnalyzer: InspectionModel
		frozenRead: ReadonlyMap<string, import("@carlnotes/pipeline/inspections/inspectionFileNotes").InspectionFileNote>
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
	// read the named fixture
	const { digest, minimumFoundCount, maximumExtraCount, toExpectedFix } = TECH_STACK_FIXTURES[fixtureName]
	const fixture = await readStackFixture(fixtureName)
	const snapshotFiles = new Map(Object.entries(fixture.files))
	const checkpointStore = createMemoryCheckpointStore()
	// record each call, on the bound model if one is given
	const attempts = new Map<string, InspectionModelAttempt>()
	// Recreate the predecessor package list and refresh all packages against the new usage.
	const pairedRead =
		readMode === "incremental"
			? await fixtureReadPlan(fixtureName, snapshotFiles, "upgrades", inspectionModel)
			: undefined
	const rankScope = JSON.stringify([inspectionModel, readMode, pairedRead?.target ?? digest])
	const {
		setupDollars,
		fixturePair,
		packages: previousPackages,
		decisions: predecessorDecisions,
	} = await packageBaseline(fixture, pairedRead, inspectionModel)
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
	const foundCount = fixture.planted.filter((path) => verifiedPaths.has(path)).length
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
	frozenRead?: ReadonlyMap<string, import("@carlnotes/pipeline/inspections/inspectionFileNotes").InspectionFileNote>
	save: PackageSave
	asOf?: Date
	readMode: "full" | "incremental"
	rankScope: string
	fixture: Fixture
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
		useFileNotes: true,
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
			save,
		},
	})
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
