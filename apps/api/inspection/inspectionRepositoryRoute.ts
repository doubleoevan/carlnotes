// an editor's routes for an inspection Topic's Inspection Repository: the picker's read of its modules, the save of its
// module paths, and Check again, which clears a pause that no longer holds. each reads GitHub, so each counts against
// the tool callers' limit

import {
	type InspectionRepositoryCheckResponse,
	type InspectionRepositoryModulePathsResponse,
	type InspectionRepositoryModulesRefusalResponse,
	type InspectionRepositoryModulesResponse,
	inspectionRepositoryModulePathsPayload,
	inspectionSelectionPayload,
} from "@carlnotes/contracts/inspectionRepositories"
import { PENDING_WAIT_HEADER, toPendingWait } from "@carlnotes/contracts/pendingWork"
import { db } from "@carlnotes/db"
import { loadInspectionPayer } from "@carlnotes/db/inspectionBillingPin"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { checkInspectionRepositoryPause } from "@carlnotes/pipeline/inspections/checkInspectionRepositoryPause"
import { createGitHubRepositoryReader } from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { canUseInspectionFileNotes } from "@carlnotes/pipeline/inspections/inspectionReadEvidence"
import { previewInspectionReadOptions } from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import { inspectionRepositoryReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { reportError } from "@carlnotes/server/monitoring"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AppEnv, currentUser } from "../currentUser"
import { toPendingResponse } from "../pendingResponse"
import { toolCallerRateLimiter } from "../rateLimit"
import { loadViewableTopic } from "../topic/accessibleFindings"
import { loadTopicGateResponse } from "../topic/helpers"
import {
	type InspectionRepositoryModulesRefused,
	type PickedInspectionRepository,
	readInspectionRepositoryModules,
	saveInspectionSelection,
} from "./inspectionRepositoryModules"

// what a read returns if GitHub fails for a reason other than the repository
const GITHUB_UNAVAILABLE_ERROR = "GitHub is temporarily unavailable, try again in a minute"

// the routes, each behind `topic:edit`
export const inspectionRepositoryRoute = new Hono<AppEnv>()
	.get("/topics/:id/repository/modules", toolCallerRateLimiter, async (context) => {
		// the editor's Inspection Repository, or the response that turns the request away
		const editable = await loadEditableInspectionRepository(context)
		if (editable instanceof Response) {
			return editable
		}

		// the modules at the default branch's commit, or the refusal
		const modulesResult = await readGitHub(context, editable.topicId, async () =>
			readInspectionRepositoryModules(editable, await inspectionRepositoryReader(editable.topicId)),
		)
		if (modulesResult instanceof Response) {
			return modulesResult
		}

		// a refusal, then the picker's modules
		if (modulesResult.status === "refused") {
			return toModulesRefusalResponse(context, modulesResult)
		}
		const { modules, modulePaths, inspectableBytes, omittedFileCount, succeededInspectionCosts } = modulesResult
		const payer = await loadInspectionPayer(editable.ownerId)
		const canEditInspectionModel = currentUser(context) === editable.ownerId && payer === "platform"
		const modulesResponse: InspectionRepositoryModulesResponse = {
			canEditInspectionModel,
			canUseSharedReads: await canUseInspectionFileNotes(editable.inspectionKind, "anthropicStandard", payer),
			inspectableFileCount: modulesResult.inspectableFileCount,
			inspectionModel: editable.inspectionModel,
			defaultInspectionModel: defaultInspectionModel(),
			modules,
			modulePaths,
			inspectableBytes,
			omittedFileCount,
			succeededInspectionCosts,
		}
		return context.json(modulesResponse)
	})
	.post(
		"/topics/:id/repository/estimate",
		toolCallerRateLimiter,
		zValidator("json", inspectionSelectionPayload),
		async (context) => {
			// Return only the price for this owner's draft. No confirmation or start is possible here.
			const repository = await loadEditableInspectionRepository(context)
			if (repository instanceof Response) {
				return repository
			}
			if (repository.ownerId !== currentUser(context)) {
				return context.json({ error: "forbidden" }, 403)
			}
			const estimates = await previewInspectionReadOptions(repository.topicId, repository.ownerId, {
				ownerFull: false,
				draft: context.req.valid("json"),
				pendingWait: toPendingWait(context.req.header(PENDING_WAIT_HEADER)),
			}).catch(() => null)
			// Reuse the ordinary preview's polling and error behavior.
			if (estimates === "pending") {
				return toPendingResponse(context)
			}
			if (!estimates) {
				return context.json({ error: "Inspection estimate unavailable." }, 409)
			}
			const { estimateCents, estimateLowCents, estimateHighCents } = estimates.quote
			return context.json({ estimateCents, estimateLowCents, estimateHighCents })
		},
	)
	.put(
		"/topics/:id/repository/module-paths",
		toolCallerRateLimiter,
		zValidator("json", inspectionRepositoryModulePathsPayload),
		async (context) => {
			// the editor's Inspection Repository, or the response that turns the request away
			const editable = await loadEditableInspectionRepository(context)
			if (editable instanceof Response) {
				return editable
			}

			// the save, or the refusal
			const selection = context.req.valid("json")
			const saveResult = await readGitHub(context, editable.topicId, () =>
				saveInspectionSelection(editable, currentUser(context) ?? "", selection),
			)
			if (saveResult instanceof Response) {
				return saveResult
			}

			// a refusal, then the saved pick
			if (saveResult.status === "forbidden") {
				return context.json({ error: "forbidden" }, 403)
			}
			if (saveResult.status === "refused") {
				return toModulesRefusalResponse(context, saveResult)
			}
			const { modulePaths, inspectableBytes, pauseReason, omittedFileCount } = saveResult
			const savedResponse: InspectionRepositoryModulePathsResponse = {
				modulePaths,
				inspectableBytes,
				pauseReason,
				omittedFileCount,
			}
			return context.json(savedResponse)
		},
	)
	.post("/topics/:id/repository/check", toolCallerRateLimiter, async (context) => {
		// Permit a public recheck from the owner's recovery page without opening the report.
		const topicId = context.req.param("id")
		const editableRepository = await loadEditableInspectionRepository(context)
		const topicGate =
			editableRepository instanceof Response ? await loadTopicGateResponse(topicId, currentUser(context)) : null
		if (editableRepository instanceof Response && !topicGate?.inspectionRecovery?.canCheck) {
			return editableRepository
		}

		// Keep private origins on the installed reader.
		const pauseReason = await readGitHub(context, topicId, async () =>
			checkInspectionRepositoryPause({
				topicId,
				reader: topicGate ? createGitHubRepositoryReader() : await inspectionRepositoryReader(topicId),
			}),
		)
		if (pauseReason instanceof Response) {
			return pauseReason
		}
		const checkResponse: InspectionRepositoryCheckResponse = { pauseReason }
		return context.json(checkResponse)
	})

/**
 * Returns the Inspection Repository of the request's Topic if the signed-in user may edit the Topic, or the response that
 * turns the request away: unauthorized for a signed-out visitor, not found for a Topic they may not view or one with
 * no Inspection Repository, and forbidden for one they may view and not edit.
 */
async function loadEditableInspectionRepository(
	context: Context<AppEnv>,
): Promise<PickedInspectionRepository | Response> {
	// reject a signed-out visitor
	const userId = currentUser(context)
	if (!userId) {
		return context.json({ error: "unauthorized" }, 401)
	}

	// the Topic the user may view, and its Inspection Repository
	const topicId = context.req.param("id") ?? ""
	const topic = await loadViewableTopic(userId, topicId)
	const [inspectionRepository] = topic
		? await db
				.select({
					topicId: inspectionRepositories.topicId,
					githubRepositoryId: inspectionRepositories.githubRepositoryId,
					modulePaths: authorizedRepositoryColumns.modulePaths,
					pauseReason: inspectionRepositories.pauseReason,
					repositoryVisibility: inspectionRepositories.repositoryVisibility,
					inspectionModel: inspectionRepositories.inspectionModel,
					inspectionKind: inspectionRepositories.inspectionKind,
					ownerId: inspectionRepositories.ownerId,
					inspectableBytes: inspectionRepositories.inspectableBytes,
				})
				.from(inspectionRepositories)
				.where(eq(inspectionRepositories.topicId, topicId))
		: []

	// a Topic the user may not view, or one that is no inspection Topic, then the edit gate
	if (!topic || !inspectionRepository) {
		return context.json({ error: "not found" }, 404)
	}
	return (await isAllowed(userId, "topic:edit", topic))
		? inspectionRepository
		: context.json({ error: "forbidden" }, 403)
}

/**
 * Runs a read of GitHub, and returns a 503 with the failure reported if GitHub fails for a reason other than the
 * repository, which the read itself answers with a refusal.
 */
async function readGitHub<Result>(
	context: Context<AppEnv>,
	topicId: string,
	read: () => Promise<Result>,
): Promise<Result | Response> {
	try {
		return await read()
	} catch (error) {
		reportError(error, "inspection", { topicId })
		return context.json({ error: GITHUB_UNAVAILABLE_ERROR }, 503)
	}
}

/**
 * Reports a conflict for an unavailable or archived repository and rejects unknown workspace paths.
 */
function toModulesRefusalResponse(context: Context<AppEnv>, refused: InspectionRepositoryModulesRefused): Response {
	const { refusal, modules, inspectableBytes } = refused
	const refusalResponse: InspectionRepositoryModulesRefusalResponse = { refusal, modules, inspectableBytes }
	const isRepositoryRefusal = refusal === "archived" || refusal === "unavailable"
	return context.json(refusalResponse, isRepositoryRefusal ? 409 : 422)
}
