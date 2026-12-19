import { createHash } from "node:crypto"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import {
	hasSettledInspectionAttempt,
	readInspectionResult,
	saveInspectionAttempt,
	saveInspectionResult,
} from "@carlnotes/db/inspectionModelCalls"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { type InspectionCallContext, inspectionCallContext } from "./inspectionCallContext"
import { releaseUserSpendReservation, replaceUserSpendReservation } from "./spendReservations"

// Settle the receipt even when the parser rejects the response.
async function generateInspectionResult<T>(
	inspectionResultContext: InspectionCallContext,
	generate: () => Promise<T>,
): Promise<T> {
	try {
		return await inspectionCallContext.run(inspectionResultContext, generate)
	} catch (error) {
		// Keep failed validation out of the reusable result.
		if (inspectionResultContext.completed) {
			await inspectionResultContext.save({ ...inspectionResultContext.completed })
			await releaseLateScript(inspectionResultContext, inspectionResultContext.completed)
		}
		throw error
	}
}

/**
 * Restores validated output when a worker stops before advancing its cursor.
 */
export async function withInspectionResult<
	T extends { dollars: number; output: unknown; stopReason: unknown; outputIssues: unknown[] },
>(input: unknown, generateResult: () => Promise<T>): Promise<T> {
	// Persist results only for durable Inspection activities.
	const inspectionCall = inspectionCallContext.getStore()
	const activity = inspectionAttempt.getStore()
	if (!activity?.durable || !inspectionCall || inspectionCall.save !== saveInspectionAttempt) {
		return generateResult()
	}
	// Hash the complete request shape without persisting the prompt or a provider response.
	const digest = createHash("sha256")
		.update(JSON.stringify([inspectionCall.role, inspectionCall.inspectionModel, input]))
		.digest("hex")
	const resultKey = `result:${digest}`
	const storedResult = await readInspectionResult<T>(inspectionCall.inspectionId, resultKey)
	const resultContext: InspectionCallContext = { ...inspectionCall, resultKey, completed: undefined }
	const callResult = storedResult ?? (await generateInspectionResult(resultContext, generateResult))
	// keep the parsed result alone and exclude parser messages and raw SDK metadata.
	if (resultContext.completed) {
		const { output, stopReason, dollars } = callResult
		await saveInspectionResult(resultContext.completed, { output, stopReason, dollars, outputIssues: [] })
	}
	// Exclude this receipt when the enclosing stage reports its total.
	if (storedResult || resultContext.completed) {
		activity.settledResultDollars = (activity.settledResultDollars ?? 0) + callResult.dollars
	}
	return callResult
}

// Look for the paid alternate before trying a recovered primary route again.
async function readScriptDraft<Draft>(
	inspectionId: string,
	resultKey: string,
	shouldCheckFallback: boolean,
): Promise<{ scriptDraft: Draft | null } | undefined> {
	const saved = await readInspectionResult<{ scriptDraft: Draft | null }>(inspectionId, resultKey)
	if (saved || !shouldCheckFallback) {
		return saved
	}
	return readInspectionResult(inspectionId, resultKey.replace(":primary:", ":fallback:"))
}

/**
 * Reserves each late platform dispatch after the original recording hold expires.
 */
export async function reserveLateScript(
	scope: InspectionCallContext,
	reservationId: string,
	pendingCents?: number,
): Promise<void> {
	// Require a positive price only for late platform scripts.
	if (!scope.scriptReservationOwnerId || !scope.resultKey?.startsWith("script:")) {
		return
	}
	if (pendingCents === undefined || !Number.isSafeInteger(pendingCents) || pendingCents <= 0) {
		throw Error("Missing Inspection script reservation")
	}
	await replaceUserSpendReservation({
		userId: scope.scriptReservationOwnerId,
		reservationId,
		kind: "inspection",
		maxDollars: pendingCents / 100,
	})
}

/**
 * Releases a late script hold only after the exact dispatch has a known charge.
 */
export async function releaseLateScript(
	scope: Pick<InspectionCallContext, "scriptReservationOwnerId" | "resultKey">,
	attempt: InspectionModelAttempt,
): Promise<void> {
	if (!scope.scriptReservationOwnerId || !scope.resultKey?.startsWith("script:")) {
		return
	}
	// Read the stored charge only when a late receipt could have overtaken this response.
	if (attempt.costDollars !== null || (await hasSettledInspectionAttempt(attempt))) {
		await releaseUserSpendReservation({ userId: scope.scriptReservationOwnerId, reservationId: attempt.id })
	}
}

/**
 * Restores a paid recording draft and settles new receipts with the episode cost before acknowledgement.
 */
export async function withInspectionScriptDraft<Draft>(
	{
		podcastEpisodeId,
		chapterIndex,
		draftNumber,
		scriptEvidenceHash,
		shouldUseFallback,
	}: {
		podcastEpisodeId?: string
		chapterIndex?: number
		draftNumber?: number
		scriptEvidenceHash?: string
		shouldUseFallback?: boolean
	},
	generateDraft: () => Promise<{ scriptDraft: Draft | null; costDollars: number }>,
): Promise<{ scriptDraft: Draft | null; costDollars: number }> {
	const inspectionCall = inspectionCallContext.getStore()
	// Customer credentials use only their verified provider routes.
	if (shouldUseFallback && inspectionCall?.inspectionPayer === "customer") {
		throw Error("Customer script routes exhausted")
	}
	// keep unrelated callers on their original model path
	if (
		!podcastEpisodeId ||
		!inspectionAttempt.getStore()?.durable ||
		!inspectionCall ||
		inspectionCall.save !== saveInspectionAttempt
	) {
		return generateDraft()
	}
	// isolate each chapter and validation attempt within the episode
	const scriptRouteKey = scriptEvidenceHash
		? `:${scriptEvidenceHash}:${shouldUseFallback ? "fallback" : "primary"}`
		: ""
	const resultKey = `script:${podcastEpisodeId}${scriptRouteKey}:${chapterIndex === undefined ? "outline" : `chapter:${chapterIndex}`}:${draftNumber ?? 1}`
	const savedDraft = await readScriptDraft<Draft>(
		inspectionCall.inspectionId,
		resultKey,
		!!scriptEvidenceHash && !shouldUseFallback && inspectionCall.inspectionPayer === "platform",
	)
	if (savedDraft) {
		return { ...savedDraft, costDollars: 0 }
	}
	// Settle the charge and reusable draft before releasing the hold.
	const draftCall: InspectionCallContext = { ...inspectionCall, resultKey, completed: undefined }
	const draft = await generateInspectionResult(draftCall, generateDraft)
	if (!draftCall.completed) {
		return draft
	}
	// Keep the unresolved hold if this transaction rolls back.
	await saveInspectionResult(draftCall.completed, { scriptDraft: draft.scriptDraft }, podcastEpisodeId)
	await releaseLateScript(draftCall, draftCall.completed)
	return { scriptDraft: draft.scriptDraft, costDollars: 0 }
}
