// an inspection Topic's report card route for whoever may view the Topic, with whether the reader passes
// `fixPrompt:read` and so sees Fix all on its rows

import type { InspectionReportCardResponse } from "@carlnotes/contracts/inspectionReportCards"
import { Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AppEnv, currentUser } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { loadViewableTopic } from "../topic/accessibleFindings"
import { readInspectionPackageCoverage } from "./inspectionPackageChanges"
import { readGradedInspection, readInspectionCoverage } from "./inspectionReportCardRead"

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
		const offset = Number(context.req.query("offset") ?? 0)
		if (!Number.isSafeInteger(offset) || offset < 0) {
			return context.json({ error: "Invalid offset" }, 400)
		}
		const [gradedInspection, canFixAll, latestReport] = await Promise.all([
			readGradedInspection(topicId),
			userId ? isAllowed(userId, "fixPrompt:read", topic) : false,
			readInspectionCoverage(topicId, offset),
		])
		// read package evidence from the current report even when its score comes from a prior read.
		const reportId = latestReport?.inspectionId ?? gradedInspection?.inspectionId
		const packageCoverage =
			topic.inspectionKind === "upgrades" && reportId
				? await readInspectionPackageCoverage(topicId, reportId)
				: undefined
		const reportCardResponse: InspectionReportCardResponse = {
			reportCard: gradedInspection?.reportCard ?? null,
			canFixAll,
			...packageCoverage,
			...(latestReport?.coverage ? { coverage: latestReport.coverage } : {}),
		}
		return context.json(reportCardResponse)
	},
)
