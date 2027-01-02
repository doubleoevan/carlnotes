import { createHash } from "node:crypto"
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { isSecurityInspectionModelId } from "@carlnotes/contracts/inspectionProviders"
import { SECURITY_INSPECTION_ALIASES, toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import type { fixtureReadPlan } from "./inspectionEvalPolicy"
import { proofAnalyzer, recordEvalSpend } from "./inspectionEvalSpend"
import { type InspectionFixtureScore, scoreInspectionFindings } from "./inspectionFixtureScores"
import { type loadInspectionFixture, runFixtureInspectionFindingPass } from "./inspectionFixtures"
import { requestedInspectionAlias, toInspectionModelCallReport } from "./inspectionModelCallReport"

// Bind the scored controls and planted findings separately from the repository tree.
export function fixtureLabelsDigest(labels: Awaited<ReturnType<typeof loadInspectionFixture>>["labels"]): string {
	return createHash("sha256").update(JSON.stringify(labels)).digest("hex")
}

export type FixtureReport = InspectionFixtureScore & {
	kind: "performance" | "quality" | "security"
	readMode: string
	bytes: number
	setupDollars: number
	previousDigest?: string
	targetDigest?: string
	selectedFiles: number
	changedPathRead?: boolean
	fixtureName: string
	models: string[]
	coverage: { subject: string; files: number }[]
	unfinishedSubjects: string[]
	commitSha: string
	labelsDigest?: string
	fixtureMechanisms: {
		focusLine: number
		subject: string
		relatedSubjects?: string[]
		filePath: string
		symbolName: string
		mechanism: string
		findingType: string
	}[]
	secretMarkerLeakCount: number
	receiptCount: number
	receiptDollars: number
	maxGapMs: number
	toolResultBytes: number
	unknownReceipts: number
	reportGaps: Awaited<ReturnType<typeof runFixtureInspectionFindingPass>>["reportGaps"]
	decisions?: Awaited<ReturnType<typeof runFixtureInspectionFindingPass>>["decisions"]
	predecessorDecisions?: Awaited<ReturnType<typeof runFixtureInspectionFindingPass>>["decisions"]
	decisionModels?: Record<string, string[]>
	predecessorDecisionModels?: Record<string, string[]>
	verifiedFingerprints: string[]
	predecessorFingerprints?: string[]
	// the predecessor's findings that the read closed, without the findings in the changed file
	lostInspectionFindings: string[]
	recheckDecisions: Record<string, string>
	passEnding: string
	modelIds: string[]
	otherModelCallCount: number
	costDollars: number
	durationSeconds: number
	usage: InspectionFindingUsage
}
type FixtureRun = {
	fixture: Awaited<ReturnType<typeof loadInspectionFixture>>
	fixtureName: string
	inspectionKind: InspectionKind
	inspectionModel: InspectionModel | undefined
	pair: Awaited<ReturnType<typeof fixtureReadPlan>> | undefined
	// whether the read uses file notes. if false, the ordinary finder reads the fixture
	shouldUseFileNotes?: boolean
}
type PreviousFixtureRead = NonNullable<Parameters<typeof runFixtureInspectionFindingPass>[1]>["previousRead"]
export type FixturePredecessor = {
	previousRead: PreviousFixtureRead
	setupDollars: number
	predecessorDecisions?: FixtureReport["decisions"]
	predecessorDecisionModels?: Record<string, string[]>
}

/**
 * Returns the findings of an earlier read that a later read closed, without the findings in the changed file.
 */
export function listLostInspectionFindings(
	earlierInspectionFindings: VerifiedInspectionFinding[],
	{
		openFindings: openInspectionFindings,
		changedPath,
	}: { openFindings: VerifiedInspectionFinding[]; changedPath: string | undefined },
): string[] {
	const openFingerprints = new Set(openInspectionFindings.map(({ fingerprint }) => fingerprint))
	return earlierInspectionFindings
		.filter(({ filePath, fingerprint }) => filePath !== changedPath && !openFingerprints.has(fingerprint))
		.map(({ filePath, symbolName, findingType }) => `${filePath} ${symbolName} ${findingType}`)
}

/**
 * Reads the predecessor of a paired fixture in full.
 */
export async function preparePredecessor({
	fixture: inspectionFixture,
	fixtureName,
	inspectionKind,
	inspectionModel,
	pair: pairedRead,
	shouldUseFileNotes,
}: FixtureRun): Promise<FixturePredecessor> {
	const modelAttempts = new Map<string, InspectionModelAttempt>()
	let previousRead: PreviousFixtureRead
	let setupDollars = 0
	let predecessorDecisions: FixtureReport["decisions"]
	let predecessorDecisionModels: Record<string, string[]> | undefined
	if (pairedRead) {
		// Establish a real completed predecessor under this arm, including its own distinct receipts.
		const fixturePair = { notes: new Map() }
		const predecessorResult = await withInspectionCalls(
			`${fixtureName}-before`,
			"finder",
			() =>
				runFixtureInspectionFindingPass(
					{
						...inspectionFixture,
						commitSha: pairedRead.previous.map.digest,
						snapshotFiles: pairedRead.predecessor,
						treeEntries: [...pairedRead.predecessor].map(([filePath, fileText]) => ({
							path: filePath,
							size: Buffer.byteLength(fileText),
						})),
					},
					{ fixturePair, shouldUseFileNotes },
				),
			async (modelAttempt, pendingCents) => {
				await recordEvalSpend({ ...modelAttempt, readMode: "incremental" }, pendingCents)
				modelAttempts.set(modelAttempt.id, modelAttempt)
			},
			inspectionModel
				? { inspectionKind, inspectionModel, fixtureAnalyzer: proofAnalyzer(inspectionModel) }
				: undefined,
		)
		// Reject incomplete or off-route predecessors.
		const setupReceipts = [...modelAttempts.values()]
		predecessorDecisions = predecessorResult.decisions
		const setupReport = toInspectionModelCallReport({
			attempts: setupReceipts,
			inspectionKind,
			inspectionModel,
			analyzer: proofAnalyzer(inspectionModel),
		})
		predecessorDecisionModels = setupReport.decisionModels
		if (
			predecessorResult.passEnding !== "finished" ||
			predecessorResult.unfinishedSubjects.length ||
			// Reject unpriced work even if all issues were found.
			setupReceipts.some((modelAttempt) => modelAttempt.costDollars === null) ||
			setupReport.otherModelCallCount
		) {
			throw new Error(
				`Incomplete predecessor ${fixtureName} (${predecessorResult.reportGaps.map((gap) => gap.reason).join(", ") || "model receipt"})`,
			)
		}
		// Freeze the baseline data and start a new checkpoint for the changed tree.
		previousRead = {
			fixturePair,
			findings: structuredClone(predecessorResult.inspectionFindings),
			selectedPaths: pairedRead.decision.paths,
			fileChanges: pairedRead.fileChanges,
		}
		setupDollars = setupReceipts.reduce(
			(totalDollars, modelAttempt) => totalDollars + (modelAttempt.costDollars ?? 0),
			0,
		)
	}

	return { previousRead, setupDollars, predecessorDecisions, predecessorDecisionModels }
}

/**
 * Reads a fixture and scores its findings. A paired fixture starts from its predecessor's read on the same model.
 * A caller can pass the predecessor's read on another model.
 */
export async function evaluateFixture(
	fixtureRun: FixtureRun,
	fixturePredecessorPromise: Promise<FixturePredecessor> = preparePredecessor(fixtureRun),
): Promise<FixtureReport> {
	const readMode = fixtureRun.pair ? "incremental" : "full"
	const { fixtureName, fixture: inspectionFixture, inspectionKind, inspectionModel, pair: pairedRead } = fixtureRun
	const { shouldUseFileNotes } = fixtureRun
	const startedAt = performance.now()
	const modelAttempts = new Map<string, InspectionModelAttempt>()

	// read the fixture after its predecessor, and record each model attempt
	const { previousRead, setupDollars, predecessorDecisions, predecessorDecisionModels } =
		await fixturePredecessorPromise
	const findInspectionFindingsResult = await withInspectionCalls(
		fixtureName,
		"finder",
		() => runFixtureInspectionFindingPass(inspectionFixture, { previousRead, shouldUseFileNotes }),
		async (modelAttempt, pendingCents) => {
			await recordEvalSpend({ ...modelAttempt, readMode }, pendingCents)
			modelAttempts.set(modelAttempt.id, modelAttempt)
		},
		inspectionModel ? { inspectionKind, inspectionModel, fixtureAnalyzer: proofAnalyzer(inspectionModel) } : undefined,
	)
	const modelReceipts = [...modelAttempts.values()]

	// Verify which model served each request.
	const { modelIds, otherModelCallCount, decisionModels } = toInspectionModelCallReport({
		attempts: modelReceipts,
		analyzer: proofAnalyzer(inspectionModel),
		inspectionKind,
		inspectionModel,
	})

	// Reject an unexpected Security route before grading.
	const wrongModelReceipts =
		inspectionKind === "security"
			? modelReceipts.filter(
					(modelCallReceipt) =>
						!SECURITY_INSPECTION_ALIASES.includes(requestedInspectionAlias(modelCallReceipt, modelReceipts)) ||
						(modelCallReceipt.modelId !== undefined && !isSecurityInspectionModelId(modelCallReceipt.modelId)),
				)
			: []
	if (wrongModelReceipts.length > 0) {
		const unexpectedModelIds = wrongModelReceipts.map(
			(modelCallReceipt) => modelCallReceipt.modelId ?? modelCallReceipt.alias,
		)
		throw new Error(`${fixtureName} called models outside the Security set: ${unexpectedModelIds.join(", ")}`)
	}

	// Compare receipt totals with the reported cost.
	const receiptDollars = modelReceipts.reduce(
		(totalDollars, modelReceipt) => totalDollars + (modelReceipt.costDollars ?? 0),
		0,
	)
	const maxGapMs = Math.max(
		0,
		...modelReceipts
			.slice(1)
			.map(
				(modelReceipt, receiptIndex) =>
					modelReceipt.startedAt - (modelReceipts[receiptIndex]?.startedAt ?? modelReceipt.startedAt),
			),
	)
	const toolResultBytes = modelReceipts
		.flatMap((modelReceipt) => modelReceipt.tools)
		.reduce((totalResultBytes, toolCall) => totalResultBytes + toolCall.resultBytes, 0)
	// Reject a receipt discrepancy larger than the ledger precision.
	if (
		Math.abs(receiptDollars + inspectionFixture.context.costDollars - findInspectionFindingsResult.costDollars) >
		0.000001
	) {
		throw new Error("Inspection receipts disagree with the fixture charge")
	}

	// Check all stored outputs for the synthetic credential marker.
	const { secretMarker } = inspectionFixture.labels
	const storedTexts = [
		...findInspectionFindingsResult.inspectionFindings,
		findInspectionFindingsResult.architecture,
		findInspectionFindingsResult.decisions ?? [],
		predecessorDecisions ?? [],
	].map((storedValue) => JSON.stringify(storedValue))
	const secretMarkerLeakCount = secretMarker
		? storedTexts.filter((storedText) => storedText.includes(secretMarker)).length
		: 0

	// Return the score alongside its usage and timing evidence.
	const aliases = toInspectionModelAliases(inspectionKind, inspectionModel)
	const expectedAlias = readMode === "full" ? aliases.fullRead : aliases.incrementalRead
	const shared = !!findInspectionFindingsResult.usage.fileRoute
	// Verify the expected route for both fresh reads and ordinary fallback sessions.
	const hasUnexpectedRole = modelReceipts.some((attempt) => {
		const requested = requestedInspectionAlias(attempt, modelReceipts)
		if (attempt.role === "fileRead") {
			return !shared || requested !== aliases.fullRead
		}
		return attempt.role === "finder" && requested !== (shared ? aliases.fullRead : expectedAlias)
	})
	// Require a successful discovery receipt on the actual path that produced the coverage.
	const sawReader = modelReceipts.some(
		(row) => row.status === "succeeded" && row.role === (shared ? "fileRead" : "finder"),
	)
	return {
		readMode,
		setupDollars,
		previousDigest: pairedRead?.previous.map.digest,
		targetDigest: pairedRead?.target,
		selectedFiles: pairedRead?.decision.paths.length ?? inspectionFixture.snapshotFiles.size,
		changedPathRead: pairedRead
			? [...findInspectionFindingsResult.coveredPathsBySubject.values()].some((coveredPaths) =>
					coveredPaths.has(pairedRead.changedPath),
				)
			: undefined,
		bytes: [...inspectionFixture.snapshotFiles.values()].reduce(
			(totalBytes, fileText) => totalBytes + Buffer.byteLength(fileText),
			0,
		),
		kind: inspectionFixture.labels.inspectionKind ?? "performance",
		models: [
			...new Set(
				modelReceipts.map((modelAttempt) =>
					[modelAttempt.modelId ?? modelAttempt.alias, modelAttempt.effort].join("/"),
				),
			),
		],
		coverage: [...findInspectionFindingsResult.coveredPathsBySubject].map(([inspectionSubject, coveredPaths]) => ({
			subject: inspectionSubject,
			files: coveredPaths.size,
		})),
		unfinishedSubjects: findInspectionFindingsResult.unfinishedSubjects,
		secretMarkerLeakCount,
		fixtureMechanisms: findInspectionFindingsResult.inspectionFindings.map(
			({ filePath, symbolName, mechanism, findingType, focusLine, subject, qualityEvidence }) => ({
				focusLine,
				...(qualityEvidence?.relatedSubjects?.length ? { relatedSubjects: qualityEvidence.relatedSubjects } : {}),
				subject,
				filePath,
				symbolName,
				mechanism,
				findingType,
			}),
		),
		receiptCount: modelReceipts.length,
		receiptDollars,
		maxGapMs,
		toolResultBytes,
		unknownReceipts: modelReceipts.filter((modelAttempt) => modelAttempt.costDollars === null).length,
		fixtureName,
		commitSha: inspectionFixture.commitSha,
		labelsDigest: fixtureLabelsDigest(inspectionFixture.labels),
		reportGaps: findInspectionFindingsResult.reportGaps,
		verifiedFingerprints: findInspectionFindingsResult.verifiedFingerprints,
		decisions: findInspectionFindingsResult.decisions,
		predecessorDecisions,
		decisionModels,
		predecessorDecisionModels,
		predecessorFingerprints: previousRead?.findings.map((row) => row.fingerprint),
		lostInspectionFindings: listLostInspectionFindings(previousRead?.findings ?? [], {
			openFindings: findInspectionFindingsResult.inspectionFindings,
			changedPath: pairedRead?.changedPath,
		}),
		recheckDecisions: findInspectionFindingsResult.recheckDecisions,
		passEnding: findInspectionFindingsResult.passEnding,
		modelIds,
		otherModelCallCount: otherModelCallCount + Number(hasUnexpectedRole || !sawReader),
		costDollars: findInspectionFindingsResult.costDollars,
		durationSeconds: Math.round((performance.now() - startedAt) / 1000),
		usage: findInspectionFindingsResult.usage,
		...scoreInspectionFindings(inspectionFixture.labels, findInspectionFindingsResult.inspectionFindings),
	}
}
