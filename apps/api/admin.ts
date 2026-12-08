import { inspectionKinds } from "@carlnotes/contracts/enums"
import { inspectionModelCalls, inspections } from "@carlnotes/db/schema/inspections"
import { and, desc, gte, lt } from "drizzle-orm"
import { z } from "zod"
// the admin writes: a user's role, budget override, admin plan change, a platform's minimum app version, the spend
// control settings, and the Fix Prompt model recommendations, and the admin console routes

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
import { resolveReportPayload } from "@carlnotes/contracts/reports"
import { db } from "@carlnotes/db"
import { users } from "@carlnotes/db/schema/users"
import { refreshSessionUser } from "@carlnotes/db/sessions"
import { replaceUserLiteLLMKey } from "@carlnotes/models/litellm"
import { changeUserPlan } from "@carlnotes/pipeline/adminPlanChanges"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { type Context, Hono, type TypedResponse } from "hono"
import {
	loadAdminTeamMembers,
	loadAdminTeams,
	loadAdminTopicSubscribers,
	loadAdminTotals,
	loadAdminUsers,
	loadAdminUserTeams,
	loadAdminUserTopics,
} from "./adminConsole"
import { loadAdminInspectionContext, loadAdminInspections, loadAdminInspectionWeeks } from "./adminInspectionWeeks"
import { isAdminRole, isAllowed } from "./authorization"
import { type AppEnv, currentUser } from "./currentUser"
import {
	addFixPromptModelRecommendation,
	deleteFixPromptModelRecommendation,
	type FixPromptModelRecommendationWriteResult,
	loadFixPromptModelRecommendationRows,
	saveFixPromptModelRecommendation,
} from "./fixPromptModelRecommendations"
import { managePlatformInventory } from "./inspection/platformInspectionInventory"
import { loadMobileMinimumVersionRows, saveMobileMinimumVersion } from "./mobileMinimumVersions"
import { countOpenReports, loadOpenReports, resolveReport } from "./report/adminReports"
import { loadAdminDailySpendCutoffs, saveSpendControlSettings } from "./spendControlSettings"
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

	// write the role to the user's sessions, then reissue the LiteLLM key for the new role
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
 * Returns the signed-in user's id if the gate grants them the admin console, or the response that turns them away.
 */
async function toConsoleAdminId(
	context: Context<AppEnv>,
): Promise<string | (Response & TypedResponse<{ error: string }, 401 | 403, "json">)> {
	// reject a signed-out visitor, then anyone but an admin
	const userId = currentUser(context)
	if (!userId) {
		return context.json({ error: "unauthorized" }, 401)
	}
	return (await isAllowed(userId, "admin:console")) ? userId : context.json({ error: "forbidden" }, 403)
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

// The week and its model calls both use the inspection's UTC start time.
const inspectionWeekQuery = z.object({ week: z.iso.date(), kind: z.enum(inspectionKinds) })

// the admin console routes, each re-checking the role through the gate
export const adminRoute = new Hono<AppEnv>()
	.get("/admin/inspections/:id/context", async (context) => {
		// Repository details are available only to an administrator who can open this Topic.
		context.header("Cache-Control", "private, no-store")
		const adminId = await toConsoleAdminId(context)
		if (typeof adminId !== "string") {
			return adminId
		}
		const details = await loadAdminInspectionContext(adminId, context.req.param("id"))
		return context.json({ details })
	})
	.get("/admin/inspections", zValidator("query", inspectionWeekQuery), async (context) => {
		// The weekly list can include names from private repositories.
		context.header("Cache-Control", "private, no-store")
		const adminId = await toConsoleAdminId(context)
		if (typeof adminId !== "string") {
			return adminId
		}
		const { week, kind } = context.req.valid("query")
		return context.json({ inspections: await loadAdminInspections(adminId, week, kind) })
	})
	.get(
		"/admin/inspection-calls",
		zValidator(
			"query",
			inspectionWeekQuery.extend({
				inspectionId: z.string().min(1).max(128).optional(),
				offset: z.coerce.number().int().min(0).max(10000000).optional(),
			}),
		),
		async (context) => {
			// Older consoles can still request a week. The subtable loads one inspection at a time.
			const adminId = await toConsoleAdminId(context)
			if (typeof adminId !== "string") {
				return adminId
			}
			const { week, kind, inspectionId, offset = 0 } = context.req.valid("query")
			const start = new Date(week)
			const end = new Date(start.getTime() + 7 * 86_400_000)
			const rows = await db
				.select({ call: inspectionModelCalls.measurement })
				.from(inspectionModelCalls)
				.innerJoin(inspections, eq(inspections.id, inspectionModelCalls.inspectionId))
				.where(
					and(
						inspectionId ? eq(inspections.id, inspectionId) : undefined,
						eq(inspections.inspectionKind, kind),
						gte(inspections.startedAt, start),
						lt(inspections.startedAt, end),
					),
				)
				.orderBy(
					desc(inspections.startedAt),
					desc(inspections.id),
					inspectionModelCalls.startedAt,
					inspectionModelCalls.id,
				)
				.offset(offset)
				.limit(51)
			return context.json({ calls: rows.slice(0, 50).map((row) => row.call), hasMore: rows.length > 50 })
		},
	)
	.get("/admin/console", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// the users and teams tables, the totals summary, and the sections, admin only
		if (!(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		const users = await loadAdminUsers()
		const [teams, totals, mobileMinimumVersions, dailySpendCutoffs, inspectionWeeks] = await Promise.all([
			loadAdminTeams(),
			loadAdminTotals(users),
			loadMobileMinimumVersionRows(),
			loadAdminDailySpendCutoffs(),
			loadAdminInspectionWeeks(),
		])
		return context.json({ users, teams, totals, mobileMinimumVersions, dailySpendCutoffs, inspectionWeeks })
	})
	.post("/admin/spend-control-settings", zValidator("json", spendControlSettingsPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// save the spend control overrides, admin only
		if (!(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		await saveSpendControlSettings({ payload: context.req.valid("json"), adminUserId: userId })
		return context.json({ ok: true })
	})
	.post(
		"/admin/mobile-minimum-versions/:platform",
		zValidator("json", mobileMinimumVersionPayload),
		async (context) => {
			// reject a signed-out visitor
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}
			// save or clear a platform's minimum app version, admin only
			if (!(await isAllowed(userId, "admin:console"))) {
				return context.json({ error: "forbidden" }, 403)
			}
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
		const admin = await toConsoleAdminId(context)
		if (admin instanceof Response) {
			return admin
		}
		const result = await managePlatformInventory(context.req.valid("json"))
		return result
			? context.json(result)
			: context.json({ error: "The selected model needs a current passing evaluation." }, 409)
	})
	.get("/admin/fix-prompt-model-recommendations", async (context) => {
		// every recommendation row with who last saved it, admin only
		const adminUserId = await toConsoleAdminId(context)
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
			const adminUserId = await toConsoleAdminId(context)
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
			const adminUserId = await toConsoleAdminId(context)
			if (adminUserId instanceof Response) {
				return adminUserId
			}
			const saveOptions = { id: context.req.param("id"), payload: context.req.valid("json"), adminUserId }
			return toRecommendationWriteResponse(context, await saveFixPromptModelRecommendation(saveOptions))
		},
	)
	.delete("/admin/fix-prompt-model-recommendations/:id", async (context) => {
		// delete a recommendation row, admin only. deleting every row of a case is allowed
		const adminUserId = await toConsoleAdminId(context)
		if (adminUserId instanceof Response) {
			return adminUserId
		}
		const isDeleted = await deleteFixPromptModelRecommendation(context.req.param("id"))
		return isDeleted ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.post("/admin/users/:id/role", zValidator("json", setRolePayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// change a user's role, rejecting an admin's own self-demotion. admin only.
		if (!(await isAllowed(userId, "admin:setRole"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		// each rejection gives a reason: a self-demotion is rejected, a made-up user id is not found
		const roleResult = await setUserRole(userId, context.req.param("id"), context.req.valid("json").role)
		if (roleResult === "selfDemotion") {
			return context.json({ error: "cannot remove your own admin role" }, 409)
		}
		return roleResult === "set" ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.get("/admin/users/:id/topics", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// one user's owned topics, as the admin console's expandable row shows them, admin only.
		if (!(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		const topics = await loadAdminUserTopics({ userId: context.req.param("id"), adminUserId: userId })
		return topics ? context.json({ topics }) : context.json({ error: "not found" }, 404)
	})
	.get("/admin/teams/:id/members", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// one team's members, as the admin console's expandable row shows it, admin only
		if (!(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		const members = await loadAdminTeamMembers(context.req.param("id"))
		return members ? context.json({ members }) : context.json({ error: "not found" }, 404)
	})
	.get("/admin/users/:id/teams", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// one user's teams, as the admin console's expandable row shows them, admin only
		if (!(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		const userTeams = await loadAdminUserTeams(context.req.param("id"))
		return userTeams ? context.json({ teams: userTeams }) : context.json({ error: "not found" }, 404)
	})
	.get("/admin/teams/:id/topics", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// one team's topics, as the admin console's expandable row shows them, admin only
		if (!(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		const teamTopics = await loadAdminTeamTopics({ teamId: context.req.param("id"), adminUserId: userId })
		return teamTopics ? context.json({ topics: teamTopics }) : context.json({ error: "not found" }, 404)
	})
	.get("/admin/topics/:id/subscribers", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// one topic's subscribers, as the admin console's topics subtable shows them, admin only
		if (!(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		// the topic's subscribers, or 404 for a missing topic
		const topicSubscribers = await loadAdminTopicSubscribers(context.req.param("id"))
		return topicSubscribers
			? context.json({ subscribers: topicSubscribers })
			: context.json({ error: "not found" }, 404)
	})
	.get("/admin/reports", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// the open reports, newest first, admin only
		if (!(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		return context.json({ reports: await loadOpenReports() })
	})
	.get("/admin/reports/count", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// the open report count for the badges, admin only
		if (!(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		return context.json({ openReportCount: await countOpenReports() })
	})
	.post("/admin/reports/:id/resolve", zValidator("json", resolveReportPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// remove the reported content, clear it, or put an admin block on its author, and close the report, admin only
		const { resolution } = context.req.valid("json")
		const capability = resolution === "blocked" ? "admin:setAdminBlock" : "admin:console"
		if (!(await isAllowed(userId, capability))) {
			return context.json({ error: "forbidden" }, 403)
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
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// set a user's plan without billing, admin only
		if (!(await isAllowed(userId, "admin:changePlan"))) {
			return context.json({ error: "forbidden" }, 403)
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
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// set or clear a user's budget override and resize their key to the new budget, admin only.
		if (!(await isAllowed(userId, "admin:setBudget"))) {
			return context.json({ error: "forbidden" }, 403)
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
