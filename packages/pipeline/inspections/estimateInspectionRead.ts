import type { InspectionKind } from "@carlnotes/contracts/enums"
import { inspectionEstimateRange, toUncheckedFindingsCents } from "@carlnotes/contracts/inspectionEstimates"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspectionKinds"
import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	toDefaultInspectionEstimateCents,
	toInspectionReservationCents,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { canStartFullInspection } from "@carlnotes/db/inspectionBillingPin"
import {
	countUncheckedInspectionFindings,
	loadInspectionEstimateCents,
	loadSucceededInspectionCosts,
} from "@carlnotes/db/inspectionEstimates"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { splitDesignerFiles } from "./dotnetTreeRules"
import { estimateFileNotes } from "./estimateFileNotes"
import { estimateSkillReviews } from "./estimateSkillReviews"
import { collectInspectionFindingCandidates } from "./inspectionCandidates"
import { toFindingPass } from "./inspectionFindingPrompts"
import { planInspectionRead, shouldUseFileNotes } from "./inspectionReadEvidence"
import type { InspectionQuotes, InspectionReadOptions, InspectionReadQuote } from "./inspectionReadPreview"
import { limitInspectionMap } from "./inspectionRepositoryMap"
import { inspectionPolicyKey, inspectionSubjectPaths, selectInspectionSnapshotFiles } from "./inspectionScopes"
import { loadSkillReviewIdentities } from "./inspectionSkillHistory"
import { readInspectionSnapshot } from "./inspectionSnapshot"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import type { InspectionSourceReaderOptions } from "./inspectionSourceReader"
import type { PreviewRepository } from "./previewRepository"

// read the selection and estimate the next read. estimate a full read as well if asked
export async function estimateInspectionRead(
	{ topicId, reader, repository, commitSha, ...repositoryRowFields }: PreviewRepository,
	userId: string | null,
	{ ownerFull, includeFullInspection = false }: Omit<InspectionReadOptions, "chosenInspectionModel">,
	readerOptions: Pick<InspectionSourceReaderOptions, "signal" | "timeLimitMs" | "memoryLimitBytes">,
): Promise<InspectionQuotes | null> {
	// read the snapshot files
	const { inspectionKind, inspectionModel, modulePaths, ownerId, billingOwnerId, baseline } = repositoryRowFields
	const skillFiles = new Map<string, string>()
	const readSource = { reader, topicId, repository, commitSha, modulePaths, inspectionKind, skillFiles }
	const { snapshotFiles, designerFiles } = splitDesignerFiles(await readInspectionSnapshot(readSource))

	// plan the read that the finding pass would make
	const plan = await planInspectionRead({
		billingOwnerId,
		pinnedInspectionModel: inspectionModel,
		reader,
		topicId,
		repository,
		commitSha,
		modulePaths,
		inspectionKind,
		ownerFull: false,
		snapshotFiles,
		designerFiles,
		...readerOptions,
	})
	const { mode, changedBytes, totalBytes, reasons, paths } = plan.decision
	// Keep today's estimate for subject sessions and price only qualified note reuse.
	const { inspectionPayer } = plan
	const offerFullInspection =
		includeFullInspection && !ownerFull && canStartFullInspection({ userId, topicOwnerId: ownerId, inspectionPayer })
	const needsFullEstimate = ownerFull || offerFullInspection || mode === "full"
	const useNotes = shouldUseFileNotes(plan, mode)
	// count the present owner's file notes for a next owner too, because the next owner gets a copy of these notes
	const estimateNotes = shouldUseFileNotes(plan, needsFullEstimate ? "full" : mode)
		? await estimateFileNotes({ topicId, ownerId, repository, inspectionKind, inspectionModel }, plan, snapshotFiles)
		: undefined
	// Project the same evidence used by the finder. Without scanner data, the estimate covers the full fallback.
	const estimateReadCostCents = async (
		readMode: "full" | "incremental",
		readBytes: number,
		selectionFiles: Map<string, string>,
	): Promise<number | null> => {
		const repositoryMap = readMode === "full" ? plan.map : limitInspectionMap(plan.map, selectionFiles)
		const candidatesBySubject = await estimateCandidates(inspectionKind, selectionFiles, plan)
		const bytesByPath = new Map(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile.bytes]))
		const scopeBytes: Record<string, number> = {}
		// Rebuild applicability on the mode's evidence, including the fallback from an empty scan.
		for (const inspectionSubject of INSPECTION_KINDS[inspectionKind].subjects) {
			const subjectPaths = inspectionSubjectPaths({
				subject: inspectionSubject,
				files: selectionFiles,
				map: repositoryMap,
				candidates: candidatesBySubject ? candidatesBySubject.get(inspectionSubject) : null,
			})
			scopeBytes[inspectionSubject] = [...subjectPaths].reduce(
				(byteCount, filePath) => byteCount + (bytesByPath.get(filePath) ?? 0),
				0,
			)
		}
		return loadInspectionEstimateCents(topicId, db, {
			inspectionModel,
			mode: readMode,
			bytes: readBytes,
			alias: plan.aiModelAlias,
			scopeBytes,
		})
	}
	// the default estimate of a byte count on the Topic's model, for a Topic with no comparable read
	const toTopicDefaultEstimateCents = (inspectableBytes: number): number =>
		toDefaultInspectionEstimateCents({
			inspectionKind,
			inspectableBytes,
			inspectionModel,
			defaultInspectionModel: defaultInspectionModel(),
		})
	// The estimate covers every included file. Rechecks keep their own reservation even when the changed set is empty.
	const fullEstimateCents =
		(!useNotes && inspectionKind === "upgrades") || (!estimateNotes && needsFullEstimate)
			? ((await estimateReadCostCents("full", totalBytes, snapshotFiles)) ?? toTopicDefaultEstimateCents(totalBytes))
			: null
	// Estimate the incremental selection with the same excerpts and rulebook as the finder.
	const includedFiles =
		!useNotes && !ownerFull && mode === "incremental" && inspectionKind !== "upgrades"
			? selectInspectionSnapshotFiles(snapshotFiles, paths, inspectionKind, plan.decision.excerpts)
			: undefined
	// Estimate only the source visible in this selection.
	const includedBytes = selectionBytes(includedFiles, totalBytes)
	const incrementalEstimateCents = includedFiles
		? await estimateReadCostCents("incremental", includedBytes, includedFiles)
		: null
	// Use the same selection and payer for reuse and for the two start choices.
	const skillReviewSelection = { topicId, githubRepositoryId: repository.githubRepositoryId, selection: plan.selection }
	const reviews = await loadSkillReviewIdentities(skillReviewSelection)
		.then((skillReviewIdentities) =>
			estimateSkillReviews(
				inspectionKind,
				skillReviewIdentities,
				new Map([...snapshotFiles, ...skillFiles]),
				{ ...plan, topicId, billingOwnerId },
				readerOptions.signal,
			),
		)
		.catch((error) => {
			readerOptions.signal?.throwIfAborted()
			reportErrorName(error, "inspection", { step: "estimateSkillReviews" })
			return undefined
		})

	// Load the past costs that the shown range comes from.
	const histories = await priceHistory(topicId, plan.aiModelAlias, mode, needsFullEstimate, inspectionModel)
	const reviewPrice = reviews ?? { full: 0, incremental: 0 }
	const uncheckedFindingsCents = await estimateUncheckedFindings(topicId, inspectionKind, plan.canUseFileNotes)
	// Include the full reservation in each quote.
	function toQuote(forceFull: boolean): InspectionReadQuote {
		const readMode = forceFull ? "full" : mode
		// estimate the selected read mode
		const baseCents =
			estimateNotes && shouldUseFileNotes(plan, readMode)
				? estimateNotes(readMode === "full")
				: (inspectionKind === "upgrades" || readMode === "full") && fullEstimateCents !== null
					? fullEstimateCents
					: (incrementalEstimateCents ?? toTopicDefaultEstimateCents(includedBytes))
		const estimateCents = baseCents + reviewPrice[readMode] + uncheckedFindingsCents
		// Preserve the recording reserve for customer keys.
		const reservedCents = toInspectionReservationCents(inspectionKind, estimateCents, readMode)
		const platformHoldCents = inspectionPayer === "customer" ? INSPECTION_RECORDING_RESERVATION_CENTS : reservedCents
		return {
			repositoryRevision: repositoryRowFields.repositoryRevision,
			policyKey: inspectionPolicyKey(inspectionKind),
			inspectionModel,
			payer: inspectionPayer,
			platformHoldCents,
			customerHoldCents: reservedCents - platformHoldCents,
			topicId,
			ownerId,
			ownerFull: forceFull,
			mode: readMode,
			commitSha,
			estimateCents,
			...inspectionEstimateRange(inspectionKind, estimateCents, histories[readMode]),
			reasons: forceFull ? ["owner", ...reasons] : reasons,
			changedBytes,
			totalBytes,
			selection: plan.selection,
			alias: plan.aiModelAlias,
			baseline,
		}
	}
	return { quote: toQuote(ownerFull), fullInspection: offerFullInspection ? toQuote(true) : undefined }
}

// Only subjects with scanner-dependent coverage need candidates for an estimate.
async function estimateCandidates(
	inspectionKind: keyof typeof INSPECTION_KINDS,
	selectionFiles: Map<string, string>,
	sourceRead: InspectionSourceRead,
): Promise<Awaited<ReturnType<typeof collectInspectionFindingCandidates>> | undefined> {
	if (inspectionKind === "performance" || inspectionKind === "security") {
		return collectInspectionFindingCandidates({
			findingPass: toFindingPass(inspectionKind),
			snapshotFiles: selectionFiles,
			sourceRead,
		}).catch(() => undefined)
	}
}

// Price the checks that an earlier Inspection left undone, on the model that makes them. Tech Stack checks no finding.
async function estimateUncheckedFindings(
	topicId: string,
	inspectionKind: InspectionKind,
	canUseFileNotes = false,
): Promise<number> {
	if (inspectionKind === "upgrades") {
		return 0
	}
	const checkModel = inspectionKind === "security" || canUseFileNotes ? "anthropicStandard" : "anthropicPremium"
	return toUncheckedFindingsCents(await countUncheckedInspectionFindings(topicId), checkModel)
}

function selectionBytes(files: Map<string, string> | undefined, totalBytes: number): number {
	return files
		? [...files.values()].reduce((byteCount, fileText) => byteCount + Buffer.byteLength(fileText), 0)
		: totalBytes
}

async function priceHistory(
	topicId: string,
	alias: string,
	mode: string,
	needsFullEstimate: boolean,
	inspectionModel: PreviewRepository["inspectionModel"],
) {
	const fullHistory = needsFullEstimate
		? await loadSucceededInspectionCosts(topicId, { readAlias: alias, inspectionModel })
		: []
	const incrementalHistory =
		mode === "incremental"
			? await loadSucceededInspectionCosts(topicId, { readMode: "incremental", readAlias: alias, inspectionModel })
			: []

	return { full: fullHistory, incremental: incrementalHistory }
}
