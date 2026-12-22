// Keep a failed model turn separate from the finding or result that eventually completes the call.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { inspectionOpusVersion } from "@carlnotes/contracts/inspectionProviders"
import { InspectionOpusFallbackRequired } from "@carlnotes/db/inspectionDispatchLimits"
import { InspectionProviderError } from "@carlnotes/server/inspectionProviderProbe"
import { countInspectionMetric } from "@carlnotes/server/inspectionRetry"

type OpusFallbackReason = NonNullable<InspectionModelAttempt["opusFallback"]>
export type InspectionProviderStop = {
	stop_reason?: string
	stop_details?: { category?: string | null }
	choices?: { finish_reason?: string; message?: { refusal?: unknown } }[]
	error?: { message?: unknown }
}

/** Recognize only a confirmed stop. Never inspect generated text or tool input for routing instructions. */
export function inspectionStopReason(
	providerResponse: InspectionProviderStop | null,
	status: number,
	inspectionKind?: InspectionKind,
): InspectionModelAttempt["stopReason"] {
	// distinguish output enforcement from an invalid request schema
	const error = providerResponse?.error?.message
	if (
		status === 400 &&
		typeof error === "string" &&
		/schema_enforcement_failed|could not be completed to match the schema/i.test(error)
	) {
		return "schema_enforcement_failed"
	}
	// never mistake a gateway error for a confirmed stop
	if (status < 200 || status >= 300) {
		return
	}
	// accept Messages and the script's Chat Completions response shape
	const firstChoice = providerResponse?.choices?.[0]
	const stopReason = providerResponse?.stop_reason ?? firstChoice?.finish_reason
	if (stopReason === "schema_enforcement_failed") {
		return stopReason
	}
	if (stopReason !== "refusal" && stopReason !== "content_filter" && !firstChoice?.message?.refusal) {
		return
	}
	// keep unrelated safety categories terminal even on a Security read
	const refusalCategory = providerResponse?.stop_details?.category
	return refusalCategory === "cyber" || (inspectionKind === "security" && refusalCategory == null)
		? "cyber_refusal"
		: "refusal"
}

// Preserve a pending invoice until the provider confirms its cost.
export class InspectionOpusRejection extends Error {
	constructor(
		readonly reason: OpusFallbackReason,
		readonly dollars: number | null,
	) {
		super("Opus could not complete this Inspection call")
	}
}

/** Classify the provider rejection and preserve any unconfirmed charge. */
export function classifyOpusRejection(
	modelAttempt: InspectionModelAttempt,
	error?: unknown,
): InspectionOpusRejection | undefined {
	const isPrimaryOpusAttempt = inspectionOpusVersion(modelAttempt.modelId) === "5-6" && !modelAttempt.opusFallback
	// trust only sanitized adapter errors on the customer's own key
	if (
		error instanceof InspectionProviderError &&
		error.rejection &&
		modelAttempt.payer === "customer" &&
		(error.rejection === "schema_enforcement_failed" || isPrimaryOpusAttempt)
	) {
		// Release a definite rejection even on the last route.
		modelAttempt.stopReason = error.rejection
		modelAttempt.costDollars = 0
		modelAttempt.status = "failed"
	}
	if (!isPrimaryOpusAttempt) {
		return
	}
	// preserve an unknown charge, including a successful HTTP response without usage
	if (!modelAttempt.stopReason || modelAttempt.stopReason === "refusal") {
		return
	}
	modelAttempt.status = modelAttempt.costDollars === null ? "pending" : "failed"
	return new InspectionOpusRejection(modelAttempt.stopReason, modelAttempt.costDollars)
}

/** Retry schema enforcement once and route eligible calls to Opus 5.5. */
export function createOpusRecovery(
	sendAttempt: (deadlineMs: number, fallbackReason?: OpusFallbackReason) => Promise<Response>,
	recordRejectedCost: (dollars: number) => void,
): (deadlineMs: number) => Promise<Response> {
	// preserve the active route when the transport retries a connection failure
	let hasRetriedSchema = false
	let fallbackReason: OpusFallbackReason | undefined
	function nextFallbackReason(error: unknown): OpusFallbackReason | undefined {
		// never return to the primary after dispatching the fallback
		if (fallbackReason) {
			throw error
		}
		if (error instanceof InspectionOpusFallbackRequired) {
			return error.reason
		}
		// leave transport errors to the existing retry boundary
		if (!(error instanceof InspectionOpusRejection)) {
			throw error
		}
		// prevent another billable dispatch even for fixtures and reads without durable steps
		if (error.dollars === null) {
			throw new Error("Inspection outcome unconfirmed")
		}
		recordRejectedCost(error.dollars)
		// retry the schema once across all attempts of the same request
		if (error.reason === "schema_enforcement_failed" && !hasRetriedSchema) {
			hasRetriedSchema = true
			countInspectionMetric("modelRetries")
			return
		}
		return error.reason
	}
	// reuse the transport deadline for every model in this call
	return async (deadlineMs) => {
		while (true) {
			try {
				return await sendAttempt(deadlineMs, fallbackReason)
			} catch (error) {
				// Continue only after a confirmed provider rejection.
				fallbackReason = nextFallbackReason(error)
			}
		}
	}
}
