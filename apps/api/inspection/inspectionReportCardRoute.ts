// an inspection Topic's report card route for whoever may view the Topic, with whether the reader passes
// `fixPrompt:read` and so sees Fix all on its rows

import type { InspectionReportCardResponse } from "@carlnotes/contracts/inspectionReportCards"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AppEnv, currentUser } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { loadViewableTopic } from "../topic/accessibleFindings"
import { readInspectionPackageCoverage } from "./inspectionPackageChanges"
import { readInspectionCoverage, readLatestInspectionReport, visibleReportCard } from "./inspectionReportCardRead"

// the route. a Topic the caller may not view, or one that runs Scans, reads as not found, and the response holds the
// reader's own access, so no cache shares it
export const inspectionReportCardRoute = new Hono<AppEnv>().get(
	"/topics/:id/inspection-report-card",
	async (context) => {
		// a Topic the caller may not view, or one that runs no Inspections, returns nothing
		const userId = currentUser(context)
		const topicId = context.req.param("id")
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		const topic = await loadViewableTopic(userId, topicId)
		if (!isInspectionTopic(topic)) {
			return context.json({ error: "not found" }, 404)
		}

		// the latest report card, and whether the reader may export its issues
		const offset = Number(context.req.query("offset") ?? 0)
		if (!Number.isSafeInteger(offset) || offset < 0) {
			return context.json({ error: "Invalid offset" }, 400)
		}
		const [latestInspectionReport, canFixAll, latestReport] = await Promise.all([
			readLatestInspectionReport(topicId),
			userId ? isAllowed(userId, "fixPrompt:read", topic) : false,
			readInspectionCoverage(topicId, offset),
		])
		// Read package evidence for the published report.
		const reportId = latestReport?.inspectionId ?? latestInspectionReport?.inspectionId
		const packageCoverage =
			topic.inspectionKind === "upgrades" && reportId
				? await readInspectionPackageCoverage(topicId, reportId)
				: undefined
		const reportCardResponse: InspectionReportCardResponse = {
			// Preserve the frozen numeric response only for clients predating area coverage.
			reportCard:
				latestInspectionReport?.reportCard.score === null &&
				context.req.header("x-carlnotes-app-version") === "0.1.0" &&
				context.req.query("areas") !== "1"
					? null
					: (latestInspectionReport?.reportCard ?? null),
			canFixAll,
			...packageCoverage,
			...(latestReport?.coverage ? { coverage: latestReport.coverage } : {}),
		}
		// Keep aggregate proof evidence private even on an anonymous view.
		if (reportCardResponse.reportCard) {
			reportCardResponse.reportCard = visibleReportCard(reportCardResponse.reportCard, !!userId)
		}
		return context.json(reportCardResponse)
	},
)
