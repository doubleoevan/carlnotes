// the admin writes: a user's role, budget override, admin plan change, a platform's minimum app version, the spend
// control settings, and the Fix Prompt model recommendations, and the admin console routes

import { adminUserTopicsQuery } from "@carlnotes/contracts/activity"
import { cardsPageQuery } from "@carlnotes/contracts/cardPages"
import { isNativePlatform } from "@carlnotes/contracts/clientTelemetry"
import { fixPromptModelRecommendationPayload } from "@carlnotes/contracts/fixPrompts"
import { platformInspectionRequest } from "@carlnotes/contracts/inspectionProviders"
import {
	adminPlanChangePayload,
	budgetOverridePayload,
	mobileMinimumVersionPayload,
	setRolePayload,
	spendControlSettingsPayload,
} from "@carlnotes/contracts/payloads"
import { adminReportsQuery, resolveReportPayload } from "@carlnotes/contracts/reports"
import { adminUserTeamsQuery, teamMembersPageQuery } from "@carlnotes/contracts/teams"
import { db } from "@carlnotes/db"
import { requestInspectionChecks } from "@carlnotes/db/inspectionChecks"
import { users } from "@carlnotes/db/schema/users"
import { refreshSessionUser } from "@carlnotes/db/sessions"
import { replaceUserLiteLLMKey } from "@carlnotes/models/litellm"
import { changeUserPlan } from "@carlnotes/pipeline/adminPlanChanges"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { z } from "zod"
import { loadAdminTeamMembers, loadAdminUserTeams, loadAdminUserTopics } from "./adminConsole"
import { adminConsoleRoute } from "./adminConsoleRoute"
import { ADMIN_TOPIC_SUBSCRIBER_PAGE_SIZE, loadAdminTopicSubscribers } from "./adminTopicSubscribers"
import { isAdminRole, toAllowedUserId } from "./authorization"
import type { AppEnv } from "./currentUser"
import { parseJsonCursor, timedRowCursor } from "./cursors"
import {
	addFixPromptModelRecommendation,
	deleteFixPromptModelRecommendation,
	type FixPromptModelRecommendationWriteResult,
	loadFixPromptModelRecommendationRows,
	saveFixPromptModelRecommendation,
} from "./fixPromptModelRecommendations"
import { managePlatformInventory } from "./inspection/platformInspectionInventory"
import { saveMobileMinimumVersion } from "./mobileMinimumVersions"
import { countOpenReports, loadOpenReports, resolveReport } from "./report/adminReports"
import { saveSpendControlSettings } from "./spendControlSettings"
import { loadAdminTeamTopics } from "./team/helpers"

/**
 * Change a user's role. An admin cannot remove their own admin role,
 * so the platform can never get locked out of its last admin.
 */
async function setUserRole(
	actingUserId: string,
	targetUserId: string,
	role: "admin" | "user",
): Promise<"set" | "selfDemotion" | "missing"> {
	if (isSelfDemotion(actingUserId, targetUserId, role)) {
		return "selfDemotion"
	}

	// the role has its own spend backstop, so the litellm key follows with their role change
	const [updated] = await db.update(users).set({ role }).where(eq(users.id, targetUserId)).returning({ id: users.id })
	if (!updated) {
		return "missing"
	}

	// make the next sweep check the user's Inspection Repositories, write the role to the user's sessions, then reissue
	// the LiteLLM key for the new role
	await requestInspectionChecks(targetUserId, db)
	await refreshSessionUser(targetUserId)
	await replaceUserLiteLLMKey(targetUserId)
	return "set"
}

// whether a role change is an admin demoting themselves, the one change setUserRole rejects
export function isSelfDemotion(actingUserId: string, targetUserId: string, role: "admin" | "user"): boolean {
	return actingUserId === targetUserId && !isAdminRole(role)
}

/**
 * Set or clear a user's budget override, then reissue their LiteLLM key for the new budget.
 * Returns false if no such user exists.
 */
async function setUserBudgetOverride(
	targetUserId: string,
	budgetOverrideCents: number | null,
): Promise<"applied" | "key-unchanged" | "missing"> {
	// the update reports whether it matched a row, so a made-up user id returns missing instead of ok
	const [updated] = await db
		.update(users)
		.set({ budgetOverrideCents })
		.where(eq(users.id, targetUserId))
		.returning({ id: users.id })
	if (!updated) {
		return "missing"
	}

	// the key is resized to the budget, which includes the override. the user is notified if the proxy rejected
	return (await replaceUserLiteLLMKey(targetUserId)) ? "applied" : "key-unchanged"
}

/**
 * Returns a recommendation write's response: the row's id, not found for a missing row, or a conflict for a kind,
 * case, and position that another row holds.
 */
function toRecommendationWriteResponse(
	context: Context<AppEnv>,
	writeResult: FixPromptModelRecommendationWriteResult,
): Response {
	if (writeResult.status === "positionTaken") {
		return context.json({ error: "another row holds this kind, case, fix size, and position" }, 409)
	}
	return writeResult.status === "saved"
		? context.json({ ok: true, id: writeResult.id })
		: context.json({ error: "not found" }, 404)
}

// the admin console routes, each re-checking the role through the gate
export const adminRoute = new Hono<AppEnv>()
	.route("/", adminConsoleRoute)
	.post("/admin/spend-control-settings", zValidator("json", spendControlSettingsPayload), async (context) => {
		// reject a signed-out visitor and anyone but an admin
		const userId = await toAllowedUserId(context, "admin:console")
		if (typeof userId !== "string") {
			return userId
		}
		await saveSpendControlSettings({ payload: context.req.valid("json"), adminUserId: userId })
		return context.json({ ok: true })
	})
	.post(
		"/admin/mobile-minimum-versions/:platform",
		zValidator("json", mobileMinimumVersionPayload),
		async (context) => {
			// reject a signed-out visitor and anyone but an admin
			const userId = await toAllowedUserId(context, "admin:console")
			if (typeof userId !== "string") {
				return userId
			}

			// save the minimum for a platform the app ships on
			const platform = context.req.param("platform")
			if (!isNativePlatform(platform)) {
				return context.json({ error: "unknown platform" }, 400)
			}
			await saveMobileMinimumVersion({
				platform,
				minimumVersion: context.req.valid("json").minimumVersion,
				adminUserId: userId,
			})
			return context.json({ ok: true })
		},
	)
	.post("/admin/inspection-models", zValidator("json", platformInspectionRequest), async (context) => {
		// reject a signed-out visitor and anyone but an admin
		const adminUserId = await toAllowedUserId(context, "admin:console")
		if (adminUserId instanceof Response) {
			return adminUserId
		}

		// discover a provider's models or recommend one, which needs a current passing evaluation
		const result = await managePlatformInventory(context.req.valid("json"))
		return result
			? context.json(result)
			: context.json({ error: "The selected model needs a current passing evaluation." }, 409)
	})
	.get("/admin/fix-prompt-model-recommendations", async (context) => {
		// every recommendation row with who last saved it, admin only
		const adminUserId = await toAllowedUserId(context, "admin:console")
		if (adminUserId instanceof Response) {
			return adminUserId
		}
		return context.json({ rows: await loadFixPromptModelRecommendationRows() })
	})
	.post(
		"/admin/fix-prompt-model-recommendations",
		zValidator("json", fixPromptModelRecommendationPayload),
		async (context) => {
			// add a recommendation row, admin only
			const adminUserId = await toAllowedUserId(context, "admin:console")
			if (adminUserId instanceof Response) {
				return adminUserId
			}
			const payload = context.req.valid("json")
			return toRecommendationWriteResponse(context, await addFixPromptModelRecommendation({ payload, adminUserId }))
		},
	)
	.put(
		"/admin/fix-prompt-model-recommendations/:id",
		zValidator("json", fixPromptModelRecommendationPayload),
		async (context) => {
			// save a recommendation row, admin only
			const adminUserId = await toAllowedUserId(context, "admin:console")
			if (adminUserId instanceof Response) {
				return adminUserId
			}
			const saveOptions = { id: context.req.param("id"), payload: context.req.valid("json"), adminUserId }
			return toRecommendationWriteResponse(context, await saveFixPromptModelRecommendation(saveOptions))
		},
	)
	.delete("/admin/fix-prompt-model-recommendations/:id", async (context) => {
		// delete a recommendation row, admin only. deleting every row of a case is allowed
		const adminUserId = await toAllowedUserId(context, "admin:console")
		if (adminUserId instanceof Response) {
			return adminUserId
		}
		const isDeleted = await deleteFixPromptModelRecommendation(context.req.param("id"))
		return isDeleted ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.post("/admin/users/:id/role", zValidator("json", setRolePayload), async (context) => {
		// change a user's role, rejecting an admin's own self-demotion. admin only
		const userId = await toAllowedUserId(context, "admin:setRole")
		if (typeof userId !== "string") {
			return userId
		}

		// each rejection gives a reason: a self-demotion is rejected, a made-up user id is not found
		const roleResult = await setUserRole(userId, context.req.param("id"), context.req.valid("json").role)
		if (roleResult === "selfDemotion") {
			return context.json({ error: "cannot remove your own admin role" }, 409)
		}
		return roleResult === "set" ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.get("/admin/users/:id/topics", zValidator("query", adminUserTopicsQuery), async (context) => {
		// reject a signed-out visitor and anyone but an admin
		const userId = await toAllowedUserId(context, "admin:console")
		if (typeof userId !== "string") {
			return userId
		}
		// a sequential cursor applies only to the default order
		const { cursor, ...adminTable } = context.req.valid("query")
		const topicCursor = cursor ? parseJsonCursor(timedRowCursor, cursor) : null
		if (cursor && (!topicCursor || adminTable.sortKey || adminTable.page)) {
			return context.json({ error: "invalid cursor" }, 400)
		}
		const page = await loadAdminUserTopics({
			userId: context.req.param("id"),
			adminUserId: userId,
			cursor: topicCursor ?? undefined,
			adminTable,
		})
		return page ? context.json(page) : context.json({ error: "not found" }, 404)
	})
	.get("/admin/teams/:id/members", zValidator("query", teamMembersPageQuery), async (context) => {
		// reject a signed-out visitor and anyone but an admin
		const userId = await toAllowedUserId(context, "admin:console")
		if (typeof userId !== "string") {
			return userId
		}
		// reject invalid continuation keys before returning any members
		const page = await loadAdminTeamMembers(context.req.param("id"), context.req.valid("query"))
		if (page === "invalidCursor") {
			return context.json({ error: "invalid cursor" }, 400)
		}
		return page ? context.json(page) : context.json({ error: "not found" }, 404)
	})
	.get("/admin/users/:id/teams", zValidator("query", adminUserTeamsQuery), async (context) => {
		// reject a signed-out visitor and anyone but an admin
		const userId = await toAllowedUserId(context, "admin:console")
		if (typeof userId !== "string") {
			return userId
		}
		// Load the next active memberships in creation order.
		const userTeams = await loadAdminUserTeams(context.req.param("id"), context.req.valid("query").cursor)
		if (userTeams === "invalidCursor") {
			return context.json({ error: "invalid cursor" }, 400)
		}
		return userTeams ? context.json(userTeams) : context.json({ error: "not found" }, 404)
	})
	.get("/admin/teams/:id/topics", zValidator("query", cardsPageQuery), async (context) => {
		// reject a signed-out visitor and anyone but an admin
		const userId = await toAllowedUserId(context, "admin:console")
		if (typeof userId !== "string") {
			return userId
		}
		const teamTopicsPage = await loadAdminTeamTopics({
			teamId: context.req.param("id"),
			adminUserId: userId,
			page: context.req.valid("query").page,
		})
		return teamTopicsPage ? context.json(teamTopicsPage) : context.json({ error: "not found" }, 404)
	})
	.get(
		"/admin/topics/:id/subscribers",
		zValidator(
			"query",
			z.object({
				page: z.coerce.number().int().min(0).max(10000000).default(0),
				pageSize: z.coerce.number().int().min(1).max(ADMIN_TOPIC_SUBSCRIBER_PAGE_SIZE).optional(),
				sortKey: z.string().optional(),
				descending: z.literal("1").optional(),
			}),
		),
		async (context) => {
			// reject a signed-out visitor and anyone but an admin
			const userId = await toAllowedUserId(context, "admin:console")
			if (typeof userId !== "string") {
				return userId
			}

			// the topic's page of subscribers in the order asked for, or 404 for a missing topic
			const { descending, ...options } = context.req.valid("query")
			const topicSubscribers = await loadAdminTopicSubscribers(context.req.param("id"), {
				...options,
				isDescending: Boolean(descending),
			})
			return topicSubscribers ? context.json(topicSubscribers) : context.json({ error: "not found" }, 404)
		},
	)
	.get("/admin/reports", zValidator("query", adminReportsQuery), async (context) => {
		// reject a signed-out visitor and anyone but an admin
		const userId = await toAllowedUserId(context, "admin:console")
		if (typeof userId !== "string") {
			return userId
		}
		return context.json(await loadOpenReports(context.req.valid("query")))
	})
	.get("/admin/reports/count", async (context) => {
		// reject a signed-out visitor and anyone but an admin
		const userId = await toAllowedUserId(context, "admin:console")
		if (typeof userId !== "string") {
			return userId
		}
		return context.json({ openReportCount: await countOpenReports() })
	})
	.post("/admin/reports/:id/resolve", zValidator("json", resolveReportPayload), async (context) => {
		// remove the reported content, clear it, or put an admin block on its author, and close the report, admin only
		const { resolution } = context.req.valid("json")
		const capability = resolution === "blocked" ? "admin:setAdminBlock" : "admin:console"
		const userId = await toAllowedUserId(context, capability)
		if (typeof userId !== "string") {
			return userId
		}
		const isResolved = await resolveReport({
			context,
			adminUserId: userId,
			reportId: context.req.param("id"),
			resolution,
		})
		return isResolved ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.post("/admin/users/:id/plan", zValidator("json", adminPlanChangePayload), async (context) => {
		// set a user's plan without billing, admin only
		const userId = await toAllowedUserId(context, "admin:changePlan")
		if (typeof userId !== "string") {
			return userId
		}

		// a user billed through the web billing provider or a store keeps their plan, and a made-up user id is not found
		const planChangeResult = await changeUserPlan({
			userId: context.req.param("id"),
			adminUserId: userId,
			plan: context.req.valid("json").plan,
		})
		if (planChangeResult === "billed") {
			return context.json(
				{ error: "this user has an active paid subscription, so only billing changes their plan" },
				409,
			)
		}
		return planChangeResult === "changed" ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.post("/admin/users/:id/budget", zValidator("json", budgetOverridePayload), async (context) => {
		// set or clear a user's budget override and resize their key to the new budget, admin only
		const userId = await toAllowedUserId(context, "admin:setBudget")
		if (typeof userId !== "string") {
			return userId
		}
		const budgetOverrideOutcome = await setUserBudgetOverride(
			context.req.param("id"),
			context.req.valid("json").budgetOverrideCents,
		)
		if (budgetOverrideOutcome === "missing") {
			return context.json({ error: "not found" }, 404)
		}
		// the saved budget is reported either way, with a flag if the proxy key did not follow it
		return context.json({ ok: true, isKeyResized: budgetOverrideOutcome === "applied" })
	})
