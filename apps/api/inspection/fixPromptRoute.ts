// the Fix Prompt routes behind `fixPrompt:read`: an Inspection Finding's Fix Prompt, and the export of every issue the
// issues list shows as one agent prompt. code assembles both from the findings' stored fields, and neither writes or
// charges anything

import { fixPromptExportQuery, fixPromptQuery } from "@carlnotes/contracts/fixPrompts"
import { zValidator } from "@hono/zod-validator"
import { Hono } from "hono"
import { type AppEnv, currentUser } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { readFixPrompt, readFixPromptExport } from "./fixPromptRead"

// the routes. a Topic the caller may not view reads as not found, and no cache keeps a response
export const fixPromptRoute = new Hono<AppEnv>()
	// one Inspection Finding's Fix Prompt in each format
	.get(
		"/topics/:id/inspection-findings/:findingId/fix-prompt",
		zValidator("query", fixPromptQuery),
		async (context) => {
			// a signed-out visitor is refused before any read
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}

			// the read, which no cache keeps
			context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
			const topicId = context.req.param("id")
			const inspectionFindingId = context.req.param("findingId")
			const { packageChangeActionId, upgradeActionId } = context.req.valid("query")
			const readResult = await readFixPrompt({
				userId,
				topicId,
				inspectionFindingId,
				packageChangeActionId: packageChangeActionId ?? upgradeActionId,
			})

			// the Fix Prompt, or not found and forbidden
			switch (readResult.outcome) {
				case "returned":
					return context.json(readResult.fixPrompt)
				// a Topic the caller may not view or no such finding, then the gate
				case "notFound":
					return context.json({ error: "not found" }, 404)
				case "forbidden":
					return context.json({ error: "forbidden" }, 403)
			}
		},
	)
	// the export of every issue of the statuses asked, or of a report card's row by severity, the most severe first
	.get("/topics/:id/fix-prompt", zValidator("query", fixPromptExportQuery), async (context) => {
		// a signed-out visitor is refused before any read
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// the export of the statuses asked, which no cache keeps
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		const {
			statuses,
			subject,
			order,
			isInspected,
			packageNameSearch,
			packageChangeFilters,
			upgradeSearch,
			upgradeFilters,
		} = context.req.valid("query")
		const topicId = context.req.param("id")
		const exportResult = await readFixPromptExport({
			userId,
			topicId,
			statuses,
			subject,
			order,
			isInspected: isInspected === "true",
			packageNameSearch: packageNameSearch ?? upgradeSearch,
			packageChangeFilters: packageChangeFilters ?? upgradeFilters,
		})

		// the export, or not found and forbidden
		switch (exportResult.outcome) {
			case "returned":
				return context.json(exportResult.fixPromptExport)
			// a Topic the caller may not view or no such finding, then the gate
			case "notFound":
				return context.json({ error: "not found" }, 404)
			case "forbidden":
				return context.json({ error: "forbidden" }, 403)
		}
	})
