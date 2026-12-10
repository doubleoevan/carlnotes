// an inspection Topic's report card route for whoever may view the Topic, with whether the reader passes
// `fixPrompt:read` and so sees Fix all on its rows

import type { InspectionReportCardResponse } from "@carlnotes/contracts/inspectionReportCards"
import { Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AppEnv, currentUser } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { loadViewableTopic } from "../topic/accessibleFindings"
import { readInspectionPackageCoverage } from "./inspectionPackageChanges"
import { readGradedInspection } from "./inspectionReportCardRead"

// the route. a Topic the caller may not view, or one that runs Scans, reads as not found, and the response holds the
// reader's own access, so no cache shares it
export const inspectionReportCardRoute = new Hono<AppEnv>().get(
	"/topics/:id/inspection-report-card",
	async (context) => {
		// a Topic the caller may not view, or one with no inspection kind, returns nothing
		const userId = currentUser(context)
		const topicId = context.req.param("id")
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		const topic = await loadViewableTopic(userId, topicId)
		if (!topic?.inspectionKind) {
			return context.json({ error: "not found" }, 404)
		}

		// the latest report card, and whether the reader may export its issues
		const [grade, canFixAll] = await Promise.all([
			readGradedInspection(topicId),
			userId ? isAllowed(userId, "fixPrompt:read", topic) : false,
		])
		// Pin the coverage lookup to this grade rather than asking for the latest inspection twice.
		const coverage =
			topic.inspectionKind === "upgrades" && grade
				? await readInspectionPackageCoverage(topicId, grade.inspectionId)
				: undefined
		const reportCardResponse: InspectionReportCardResponse = {
			reportCard: grade?.reportCard ?? null,
			canFixAll,
			...coverage,
		}
		return context.json(reportCardResponse)
	},
)
