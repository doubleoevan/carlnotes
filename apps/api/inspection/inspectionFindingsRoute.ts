// the Inspection Findings routes: the read of a Topic's findings, of one finding, and of the findings of a list of ids
// for whoever may view it, the thumbs of any signed-in user who may view it, and mark fixed, dismiss, and restore for
// whoever passes inspectionFinding:update

import {
	INSPECTION_FINDINGS_LIST_PAGE_SIZE,
	type InspectionFindingResponse,
	type InspectionFindingsByIdResponse,
	type InspectionFindingsResponse,
	type InspectionFindingUpdateRefusalResponse,
	inspectionFindingDismissPayload,
	inspectionFindingsByIdQuery,
	inspectionFindingsQuery,
} from "@carlnotes/contracts/inspectionFindings"
import { findingRatingPayload } from "@carlnotes/contracts/payloads"
import { zValidator } from "@hono/zod-validator"
import { type Context, Hono } from "hono"
import { type AppEnv, currentUser } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { loadViewableTopic } from "../topic/accessibleFindings"
import { rateInspectionFinding } from "./inspectionFindingRatings"
import { readInspectionFinding, readInspectionFindings, readInspectionFindingsById } from "./inspectionFindingsRead"
import { type InspectionFindingAction, updateInspectionFinding } from "./inspectionFindingUpdates"
import { readInspectionPackageChanges } from "./inspectionPackageChanges"
import { loadInspectionPermissions } from "./inspectionTopicPage"

// the routes. a Topic the caller may not view reads as not found, and a read holds the reader's own thumbs, so no cache
// shares it
export const inspectionFindingsRoute = new Hono<AppEnv>()
	.get("/topics/:id/inspection-findings", zValidator("query", inspectionFindingsQuery), async (context) => {
		// a Topic the caller may not view returns nothing
		const userId = currentUser(context)
		const topicId = context.req.param("id")
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		const topic = await loadViewableTopic(userId, topicId)
		if (!topic) {
			return context.json({ error: "not found" }, 404)
		}

		// one page with whether the reader may read its Fix Prompts and update its findings, or a 400 for a cursor that
		// does not parse. the Topics feed asks for five issues and an individual Topic defaults to ten
		const {
			statuses,
			issueTypes,
			subject,
			sort,
			isInspected,
			cursor,
			page: pageNumber,
			pageSize: requestedPageSize,
		} = context.req.valid("query")
		const pageSize = pageNumber && !cursor ? (requestedPageSize ?? INSPECTION_FINDINGS_LIST_PAGE_SIZE) : undefined
		const [findingsPage, { canReadFixPrompts, canUpdateInspectionFindings }] = await Promise.all([
			readInspectionFindings({
				includePackageChanges: topic.inspectionKind === "upgrades" && !!pageSize,
				issueTypes,
				topicId,
				userId,
				statuses,
				subject,
				isInspected: isInspected === "true",
				sort,
				cursor,
				pageNumber,
				pageSize,
			}),
			loadInspectionPermissions(userId, topic),
		])
		if (!findingsPage) {
			return context.json({ error: "invalid cursor" }, 400)
		}
		const findingsResponse: InspectionFindingsResponse = {
			...findingsPage,
			...(topic.inspectionKind === "upgrades" && !pageSize
				? await readInspectionPackageChanges(topicId, issueTypes)
				: {}),
			canReadFixPrompts,
			canUpdateInspectionFindings,
		}
		return context.json(findingsResponse)
	})
	.get("/topics/:id/inspection-findings/by-id", zValidator("query", inspectionFindingsByIdQuery), async (context) => {
		// a Topic the caller may not view returns nothing
		const userId = currentUser(context)
		const topicId = context.req.param("id")
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		if (!(await loadViewableTopic(userId, topicId))) {
			return context.json({ error: "not found" }, 404)
		}

		// the findings of those ids that the Topic holds, an id it does not hold left out
		const findingIds = context.req.valid("query").ids
		const findingsByIdResponse: InspectionFindingsByIdResponse = {
			findings: await readInspectionFindingsById({ topicId, findingIds, userId }),
		}
		return context.json(findingsByIdResponse)
	})
	.get("/topics/:id/inspection-findings/:findingId", async (context) => {
		// a Topic the caller may not view returns nothing
		const userId = currentUser(context)
		const topicId = context.req.param("id")
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		if (!(await loadViewableTopic(userId, topicId))) {
			return context.json({ error: "not found" }, 404)
		}

		// the finding, or a 404 for one the Topic does not hold
		const finding = await readInspectionFinding({ topicId, findingId: context.req.param("findingId"), userId })
		if (!finding) {
			return context.json({ error: "not found" }, 404)
		}
		const findingResponse: InspectionFindingResponse = { finding }
		return context.json(findingResponse)
	})
	.post(
		"/topics/:id/inspection-findings/:findingId/rating",
		zValidator("json", findingRatingPayload),
		async (context) => {
			// a signed-out visitor is unauthorized
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}

			// the thumbs and note, set or cleared, or a 404 for a Topic the user may not view or a finding it does not hold
			const { rating, note } = context.req.valid("json")
			const finding = await rateInspectionFinding({
				userId,
				topicId: context.req.param("id"),
				findingId: context.req.param("findingId"),
				rating,
				note,
			})
			if (!finding) {
				return context.json({ error: "not found" }, 404)
			}
			const findingResponse: InspectionFindingResponse = { finding }
			return context.json(findingResponse)
		},
	)
	.post("/topics/:id/inspection-findings/:findingId/mark-fixed", (context) =>
		respondToUpdate(context, { kind: "markFixed" }),
	)
	.post(
		"/topics/:id/inspection-findings/:findingId/dismiss",
		zValidator("json", inspectionFindingDismissPayload),
		(context) => respondToUpdate(context, { kind: "dismiss", ...context.req.valid("json") }),
	)
	.post("/topics/:id/inspection-findings/:findingId/restore", (context) =>
		respondToUpdate(context, { kind: "restore" }),
	)

// apply an action for the signed-in user and return the finding, or the status that turned it away
async function respondToUpdate(context: Context<AppEnv>, action: InspectionFindingAction): Promise<Response> {
	// a signed-out visitor is unauthorized
	const userId = currentUser(context)
	if (!userId) {
		return context.json({ error: "unauthorized" }, 401)
	}

	// the update, then its result's status
	const topicId = context.req.param("id") ?? ""
	const findingId = context.req.param("findingId") ?? ""
	const result = await updateInspectionFinding({ userId, topicId, findingId, action })

	// the response for the result
	switch (result.status) {
		// a Topic the user may not view or a finding it does not hold is not found, and a refused gate is forbidden
		case "notFound":
			return context.json({ error: "not found" }, 404)
		case "forbidden":
			return context.json({ error: "forbidden" }, 403)
		// a status that refuses the action is a conflict that names the status
		case "refused": {
			const refusal: InspectionFindingUpdateRefusalResponse = {
				error: `a ${result.findingStatus} finding cannot take this action`,
				findingStatus: result.findingStatus,
			}
			return context.json(refusal, 409)
		}
		// the finding as it now is
		case "updated": {
			const updateResponse: InspectionFindingResponse = { finding: result.finding }
			return context.json(updateResponse)
		}
	}
}
