import { createHash } from "node:crypto"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { toInspectionReservationCents } from "@carlnotes/contracts/inspections"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { findInspectionFindings } from "@carlnotes/pipeline/inspections/findInspectionFindings"
import { createMemoryCheckpointStore } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import type { PackageReleaseEvidence } from "@carlnotes/pipeline/inspections/packageReleaseEvidence"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import { recordEvalSpend } from "./inspectionEvalSpend"
import { toInspectionModelCallReport } from "./inspectionModelCallReport"

type Fixture = {
	files: Record<string, string>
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
])
const digest = "fd1548f87b933b69ced690124301fca1caab97bdfedbbc81752b8978bf8c8386"

/**
 * Exercises the real inspection alias against an immutable synthetic repository and frozen upstream evidence, on the
 * bound platform model if one is given.
 */
type PackageSave = import("@carlnotes/pipeline/inspections/packageChangeFinder").PackageChangeRead["save"]
type Prior = { setupDollars: number; packages?: Parameters<PackageSave>[0] }
async function packageBaseline(
	fixture: Fixture,
	pairedRead: Awaited<ReturnType<typeof fixtureReadPlan>> | undefined,
	inspectionModel?: InspectionModel,
): Promise<Prior> {
	if (!pairedRead) {
		return { setupDollars: 0 }
	}
	// Keep the predecessor's verified package evidence independent of the target's scores.
	const modelAttempts = new Map<string, InspectionModelAttempt>()
	const priorRead: Prior = { setupDollars: 0 }
	const predecessorStore = createMemoryCheckpointStore()
	const predecessorResult = await withInspectionCalls(
		"tech-stack-before",
		"finder",
		() =>
			findTechStackFindings({
				fixture,
				snapshotFiles: pairedRead.predecessor,
				checkpointStore: predecessorStore,
				readMode: "full",
				rankScope: JSON.stringify([inspectionModel, "before", pairedRead.previous.map.digest]),
				save: async (packageRows) => {
					priorRead.packages = structuredClone(packageRows)
				},
				asOf: new Date("2026-12-07T00:00:00Z"),
			}),
		async (modelAttempt, pendingCents) => {
			recordEvalSpend(modelAttempt, pendingCents)
			modelAttempts.set(modelAttempt.id, modelAttempt)
		},
		inspectionModel ? { inspectionKind: "upgrades", inspectionModel } : undefined,
	)
	if (predecessorResult.passEnding !== "finished" || !predecessorResult.inspectionFindings.length) {
		throw new Error("Incomplete Tech Stack predecessor")
	}
	priorRead.setupDollars = [...modelAttempts.values()].reduce(
		(totalDollars, modelAttempt) => totalDollars + (modelAttempt.costDollars ?? 0),
		0,
	)

	const modelReceipts = [...modelAttempts.values()]
	// Require a complete predecessor on the selected model.
	if (
		!priorRead.packages?.length ||
		modelReceipts.some((modelAttempt) => modelAttempt.costDollars === null) ||
		toInspectionModelCallReport({ attempts: modelReceipts, inspectionKind: "upgrades", inspectionModel })
			.otherModelCallCount
	) {
		throw new Error("Invalid package predecessor")
	}
	// Return the prior package list with its setup cost.
	return priorRead
}

export async function runTechStackEval(
	inspectionModel?: InspectionModel,
	readMode: "full" | "incremental" = "full",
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
		modelIds: string[]
		otherModelCallCount: number
	}
	result: Awaited<ReturnType<typeof findInspectionFindings>>
}> {
	// Reject a changed repository or label before making a model call.
	const text = await Bun.file(new URL("./tech-stack.json", import.meta.url)).text()
	if (
		createHash("sha256")
			.update(`${JSON.stringify(JSON.parse(text), null, 2)}\n`)
			.digest("hex") !== digest
	) {
		throw new Error("Tech Stack fixture changed")
	}

	// the fixture's snapshot, and a checkpoint store in memory
	const fixture: Fixture = JSON.parse(text)
	const snapshotFiles = new Map(Object.entries(fixture.files))
	const checkpointStore = createMemoryCheckpointStore()
	// record each call, on the bound model if one is given
	const attempts = new Map<string, InspectionModelAttempt>()
	// Recreate the predecessor package list and refresh all packages against the new usage.
	const pairedRead =
		readMode === "incremental"
			? await fixtureReadPlan("tech-stack", snapshotFiles, "upgrades", inspectionModel)
			: undefined
	const rankScope = JSON.stringify([inspectionModel, readMode, pairedRead?.target ?? digest])
	const { setupDollars, packages: previousPackages } = await packageBaseline(fixture, pairedRead, inspectionModel)
	const comparedPackages = new Set(previousPackages?.map((packageRow) => packageRow.packageName))
	const findInspectionFindingsResult = await withInspectionCalls(
		"tech-stack",
		"finder",
		() =>
			findTechStackFindings({
				fixture,
				snapshotFiles,
				checkpointStore,
				readMode,
				rankScope,
				save: async (packageRows) => {
					for (const packageRow of packageRows) {
						comparedPackages.delete(packageRow.packageName)
					}
				},
			}),
		async (modelAttempt, pendingCents) => {
			recordEvalSpend(modelAttempt, pendingCents)
			attempts.set(modelAttempt.id, modelAttempt)
		},
		inspectionModel ? { inspectionKind: "upgrades", inspectionModel } : undefined,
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
		const expectedFix = [...lines, "Refresh the lockfile with npm. npm run test.", row.filePath.concat(":2")].join("\n")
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
		inspectionKind: "upgrades",
		inspectionModel,
	})
	const report = {
		fixtureName: "tech-stack",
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
		unitCount: 20,
		passedUnitCount: foundCount + 10 - flaggedCount,
		isBarMet: foundCount >= 9 && !unsupportedCount && !flaggedCount && extraCount <= 2,
		rankingDollars,
		architectureDollars: findInspectionFindingsResult.architectureDollars,
		costDollars: rankingDollars + findInspectionFindingsResult.architectureDollars,
		passEnding: findInspectionFindingsResult.passEnding,
		...modelCallReport,
	}
	console.log(JSON.stringify(report))
	return { report, result: findInspectionFindingsResult }
}

// the Tech Stack pass on the fixture's snapshot, with every upstream read served from the frozen evidence
function findTechStackFindings({
	fixture,
	snapshotFiles,
	checkpointStore,
	readMode,
	rankScope,
	save,
	asOf = new Date("2026-12-08T00:00:00Z"),
}: {
	save: PackageSave
	asOf?: Date
	readMode: "full" | "incremental"
	rankScope: string
	fixture: Fixture
	snapshotFiles: Map<string, string>
	checkpointStore: ReturnType<typeof createMemoryCheckpointStore>
}): ReturnType<typeof findInspectionFindings> {
	return findInspectionFindings({
		checkpointStore,
		inspectionKind: "upgrades",
		modulePaths: null,
		readMode,
		reservedCents: toInspectionReservationCents("upgrades"),
		snapshotFiles,
		treeEntries: [...snapshotFiles].map(([path, body]) => ({ path, size: body.length })),
		context: { releases: [], pages: [], costDollars: 0 },
		packageChangeRead: {
			rankScope,
			asOf,
			isPrivate: false,
			metadata: new Map(),
			loadPackageEvidence: async (name) => {
				const source = fixture.sources[name]
				if (!source) {
					throw new Error("Unexpected fixture lookup")
				}
				// Keep the frozen repository and its digest independent of internal field names.
				const { latest, versions, dates, alternative, measurement, ...evidence } = source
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
			},
			save,
		},
	})
}
