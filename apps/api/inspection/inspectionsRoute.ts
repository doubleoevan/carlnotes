// the inspection routes: the preview and the create of an inspection Topic, and an editor's manual start of an
// Inspection of an inspection Topic

import {
	type InspectionCreateRefusalResponse,
	type InspectionCreateResponse,
	type InspectionReadPreview,
	type InspectionStartRefusal,
	type InspectionStartRefusalResponse,
	type InspectionStartResponse,
	type InspectionStopResponse,
	inspectionCreatePayload,
	inspectionPreviewPayload,
} from "@carlnotes/contracts/inspections"
import { PENDING_WAIT_HEADER, toPendingWait } from "@carlnotes/contracts/pendingWork"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import {
	type InspectionReadQuote,
	previewInspectionRead,
	previewInspectionReadOptions,
} from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import { type InspectionStartRefusalKind, startInspection } from "@carlnotes/pipeline/inspections/startInspection"
import { stopTopicInspection } from "@carlnotes/pipeline/inspections/stopInspection"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { reportError } from "@carlnotes/server/monitoring"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { type Context, Hono } from "hono"
import type { ContentfulStatusCode } from "hono/utils/http-status"
import { isAllowed } from "../authorization"
import { type AppEnv, currentUser } from "../currentUser"
import { isSignedConfirmation, toSignedConfirmation } from "../mcp/signedConfirmations"
import { toObjectionableContentResponse } from "../moderation"
import { toPendingResponse } from "../pendingResponse"
import { toolCallerRateLimiter } from "../rateLimit"
import { toTermsOutdatedRejection } from "../termsAcceptance"
import { loadViewableTopic } from "../topic/accessibleFindings"
import {
	createInspectionTopic,
	type InspectionCreateRefusalKind,
	type InspectionCreateRefused,
	previewInspectionTopic,
} from "./createInspectionTopic"
import { loadRemainingInspectionBudgetCents, toInspectionBudgetOverage } from "./inspectionBudget"

// what a start returns if Temporal is unavailable
const INSPECTION_UNAVAILABLE_ERROR = "inspections are temporarily unavailable, try again in a minute"

// the status of each refusal: the owner's plan is forbidden, a pause or an unchanged commit is a conflict, the budget
// refusals are a 402, and an admin's pause reads as paused with a 503
const REFUSAL_STATUSES: Record<InspectionStartRefusalKind, ContentfulStatusCode> = {
	planWithoutInspections: 403,
	unchanged: 409,
	repositoryPaused: 409,
	budgetSpent: 402,
	paused: 402,
	short: 402,
	switchedOff: 503,
}

// the status of each create refusal: the plan and the limits are forbidden, a duplicate is a conflict, the repository's
// refusals are unprocessable, the budget refusals are a 402, a Security model outside the allowlist is a bad request,
// and an admin's pause reads as paused with a 503
const CREATE_REFUSAL_STATUSES: Record<InspectionCreateRefusalKind, ContentfulStatusCode> = {
	planWithoutInspections: 403,
	overRepositoryLimit: 403,
	overTopicLimit: 403,
	duplicate: 409,
	notGitHubRepositoryUrl: 422,
	notFound: 422,
	notPublic: 422,
	archived: 422,
	overSizeLimit: 422,
	unsupportedStack: 422,
	unknownModulePath: 422,
	overTreeLimit: 422,
	budgetSpent: 402,
	paused: 402,
	short: 402,
	securityModelUnavailable: 400,
	switchedOff: 503,
}

// the inspection routes. the preview and the create count against the tool callers' limit, because each reads GitHub
export const inspectionsRoute = new Hono<AppEnv>()
	.post(
		"/inspection-topics/preview",
		toolCallerRateLimiter,
		zValidator("json", inspectionPreviewPayload),
		async (context) => {
			// reject a signed-out visitor before any request to GitHub
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}

			// the preview, which writes nothing
			const previewResult = await previewInspectionTopic({ userId, ...context.req.valid("json") }, "dialog")
			if (previewResult.status === "unavailable") {
				return context.json({ error: INSPECTION_UNAVAILABLE_ERROR }, 503)
			}
			if (previewResult.status === "refused") {
				return toCreateRefusalResponse(context, previewResult)
			}
			return context.json(previewResult.inspectionPreview)
		},
	)
	.post("/inspection-topics", toolCallerRateLimiter, zValidator("json", inspectionCreatePayload), async (context) => {
		// reject a signed-out visitor before any request to GitHub
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// Never turn a request for a free inspection from an older app into a paid one.
		const { usesFreePublicInspectionAllowance, ...request } = context.req.valid("json")
		if (usesFreePublicInspectionAllowance) {
			return context.json({ error: "This offer has ended. Update the app to review the inspection cost." }, 409)
		}
		const createResult = await createInspectionTopic({ userId, ...request })
		if (createResult.status === "unavailable") {
			return context.json({ error: INSPECTION_UNAVAILABLE_ERROR }, 503)
		}

		// a refusal
		if (createResult.status === "refused") {
			return toCreateRefusalResponse(context, createResult)
		}

		// a public Topic's name and prompt that the save checks stop, and terms the user has not accepted
		if (createResult.status === "objectionable") {
			return toObjectionableContentResponse(context, createResult.category)
		}
		if (createResult.status === "termsOutdated") {
			return toTermsOutdatedRejection(context)
		}

		// the new inspection Topic and its first Inspection
		const createResponse: InspectionCreateResponse = {
			topicId: createResult.topicId,
			inspectionId: createResult.inspectionId,
		}
		return context.json(createResponse)
	})
	.post("/topics/:id/inspections/estimate", toolCallerRateLimiter, async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// an inspection Topic this user may start Inspections on
		const topicId = context.req.param("id")
		if ((await toStartAccessStatus(userId, topicId)) !== "allowed") {
			return context.json({ error: "forbidden" }, 403)
		}

		// the quotes for the next read and for a full Inspection
		const ownerFull = context.req.header("X-Inspection-Full") === "1"
		const options = await previewInspectionReadOptions(topicId, userId, {
			ownerFull,
			includeFullInspection: true,
			pendingWait: toPendingWait(context.req.header(PENDING_WAIT_HEADER)),
		}).catch(() => null)
		if (options === "pending") {
			return toPendingResponse(context)
		}
		if (!options) {
			return context.json({ error: "Inspection estimate unavailable." }, 409)
		}

		// Keep the owner's balance private from editors.
		const remainingBudgetCents = await loadRemainingInspectionBudgetCents(
			userId,
			options.quote.ownerId,
			options.quote.payer,
		)
		// a quote's preview with its signed confirmation
		const toPreview = (quote: InspectionReadQuote): InspectionReadPreview => {
			const confirmation = toSignedConfirmation({ purpose: "inspection-read", subject: { userId, ...quote } })
			const { mode, reasons, commitSha, estimateCents, changedBytes, totalBytes } = quote
			return {
				mode,
				reasons,
				commitSha,
				estimateCents,
				estimateLowCents: quote.estimateLowCents,
				estimateHighCents: quote.estimateHighCents,
				...toInspectionBudgetOverage(remainingBudgetCents, estimateCents),
				changedBytes,
				totalBytes,
				ownerFull: quote.ownerFull,
				confirmation,
				payer: quote.payer,
				baseCommitSha: quote.baseline,
				platformHoldCents: quote.platformHoldCents,
				customerHoldCents: quote.customerHoldCents,
			}
		}
		return context.json({
			...toPreview(options.quote),
			fullInspection: options.fullInspection ? toPreview(options.fullInspection) : undefined,
		})
	})
	.post("/topics/:id/inspections", toolCallerRateLimiter, async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// an inspection Topic this user may start Inspections on
		const topicId = context.req.param("id")
		const accessStatus = await toStartAccessStatus(userId, topicId)
		if (accessStatus !== "allowed") {
			return context.json({ error: accessStatus === 404 ? "not found" : "forbidden" }, accessStatus)
		}

		// the start, billed to the Topic's owner
		const confirmation = context.req.header("X-Inspection-Confirmation")
		const full = context.req.header("X-Inspection-Full") === "1"
		const quote = confirmation ? await previewInspectionRead(topicId, userId, full).catch(() => null) : undefined

		// refuse a full or confirmed start whose quote no longer matches its signed confirmation
		if (
			(full || confirmation) &&
			(!quote || !isSignedConfirmation({ purpose: "inspection-read", subject: { userId, ...quote }, confirmation }))
		) {
			return context.json({ error: "Inspect again to confirm the current cost estimate." }, 409)
		}
		const startResult = await startInspection({
			topicId,
			trigger: "manual",
			startedByUserId: userId,
			quote: quote ?? undefined,
		})
		if (startResult.status === "previewRequired") {
			return context.json({ error: "Inspect again to confirm the current cost estimate." }, 409)
		}
		if (startResult.status === "unavailable") {
			return context.json({ error: INSPECTION_UNAVAILABLE_ERROR }, 503)
		}

		// a refusal with its reason, where an admin's pause reads as paused
		if (startResult.status === "refused") {
			const refusal: InspectionStartRefusal = startResult.refusal === "switchedOff" ? "paused" : startResult.refusal
			const refusalResponse: InspectionStartRefusalResponse = { refusal, shortCents: startResult.shortCents }
			return context.json(refusalResponse, REFUSAL_STATUSES[startResult.refusal])
		}

		// the Inspection started, or the one already under way
		const startResponse: InspectionStartResponse = {
			inspectionId: startResult.inspectionId,
			isAlreadyUnderWay: startResult.status === "underWay",
		}
		return context.json(startResponse)
	})
	.post("/topics/:id/inspections/stop", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// whoever may start an Inspection on the Topic may stop its running one
		const topicId = context.req.param("id")
		const accessStatus = await toStartAccessStatus(userId, topicId)
		if (accessStatus !== "allowed") {
			return context.json({ error: accessStatus === 404 ? "not found" : "forbidden" }, accessStatus)
		}

		// the stop, where a cancel that failed is reported and reads as unavailable
		const stop = await stopTopicInspection(topicId).catch((error: unknown) => {
			reportError(error, "inspection", { topicId, userId })
			return null
		})
		if (!stop) {
			return context.json({ error: INSPECTION_UNAVAILABLE_ERROR }, 503)
		}

		// the status after the stop
		const stopResponse: InspectionStopResponse = { status: stop.status }
		return context.json(stopResponse)
	})

/**
 * Returns whether a user may start or stop an inspection Topic's Inspections, or the status that refuses it: 404 for a
 * missing Topic or one that is not an inspection Topic, and 403 for a user the gate refuses.
 */
async function toStartAccessStatus(userId: string, topicId: string): Promise<"allowed" | 404 | 403> {
	// the Topic and its Inspection Repository
	const topic = await loadViewableTopic(userId, topicId)
	const [inspectionRepository] = await db
		.select({ topicId: inspectionRepositories.topicId })
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	if (!topic || !inspectionRepository) {
		return 404
	}

	// the gate asks for edit rights and the owner's plan
	return (await isAllowed(userId, "inspection:start", topic)) ? "allowed" : 403
}

/**
 * Returns a refused preview or create with its status, where an admin's pause reads as paused.
 */
function toCreateRefusalResponse(context: Context<AppEnv>, refused: InspectionCreateRefused): Response {
	const { refusal, shortCents, modules, inspectableBytes } = refused
	const refusalResponse: InspectionCreateRefusalResponse = {
		isUsingCustomerModel: refused.isUsingCustomerModel,
		unsupportedWorkspaces: refused.unsupportedWorkspaces,
		refusal: refusal === "switchedOff" ? "paused" : refusal,
		shortCents,
		modules,
		inspectableBytes,
		// the model the picker shows beside a short refusal on the platform's models
		...(refusal === "short" && !refused.isUsingCustomerModel
			? { defaultInspectionModel: defaultInspectionModel() }
			: {}),
	}
	return context.json(refusalResponse, CREATE_REFUSAL_STATUSES[refusal])
}
