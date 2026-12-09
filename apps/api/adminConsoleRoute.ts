import { inspectionKinds } from "@carlnotes/contracts/enums"
import { db } from "@carlnotes/db"
import { inspectionModelCalls, inspections } from "@carlnotes/db/schema/inspections"
import { zValidator } from "@hono/zod-validator"
import { and, desc, eq, gte, lt } from "drizzle-orm"
import { type Context, Hono, type TypedResponse } from "hono"
import { z } from "zod"
import {
	ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE,
	ADMIN_CONSOLE_FIRST_PAGE_SIZE,
	loadAdminTeams,
	loadAdminTotals,
	loadAdminUsers,
} from "./adminConsole"
import { loadAdminInspectionContext, loadAdminInspections, loadAdminInspectionWeeks } from "./adminInspectionWeeks"
import { isAllowed } from "./authorization"
import { type AppEnv, currentUser } from "./currentUser"
import { loadMobileMinimumVersionRows } from "./mobileMinimumVersions"
import { loadAdminDailySpendCutoffs } from "./spendControlSettings"

/**
 * Returns the signed-in user's id if the gate grants them the admin console, or the response that turns them away.
 */
export async function toConsoleAdminId(
	context: Context<AppEnv>,
): Promise<string | (Response & TypedResponse<{ error: string }, 401 | 403, "json">)> {
	// reject a signed-out visitor, then anyone but an admin
	const userId = currentUser(context)
	if (!userId) {
		return context.json({ error: "unauthorized" }, 401)
	}
	return (await isAllowed(userId, "admin:console")) ? userId : context.json({ error: "forbidden" }, 403)
}

const consolePageQuery = z.object({ after: z.string().min(1).max(128) })
const inspectionWeekQuery = z.object({ week: z.iso.date(), kind: z.enum(inspectionKinds) })

export const adminConsoleRoute = new Hono<AppEnv>()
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
	.get("/admin/console/users", zValidator("query", consolePageQuery), async (context) => {
		const userId = await toConsoleAdminId(context)
		if (typeof userId !== "string") {
			return userId
		}
		const users = await loadAdminUsers(context.req.valid("query").after)
		return context.json({
			users,
			userPageCursor: users.length === ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE ? users.at(-1)?.id : null,
		})
	})
	.get("/admin/console/teams", zValidator("query", consolePageQuery), async (context) => {
		const userId = await toConsoleAdminId(context)
		if (typeof userId !== "string") {
			return userId
		}
		const teams = await loadAdminTeams(context.req.valid("query").after)
		return context.json({
			teams,
			teamPageCursor: teams.length === ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE ? teams.at(-1)?.teamId : null,
		})
	})
	.get("/admin/console", zValidator("query", z.object({ paged: z.literal("1").optional() })), async (context) => {
		// reject a signed-out visitor
		const userId = await toConsoleAdminId(context)
		if (typeof userId !== "string") {
			return userId
		}
		const users = await loadAdminUsers()
		let userPageCursor = users.length === ADMIN_CONSOLE_FIRST_PAGE_SIZE ? users.at(-1)?.id : null
		// Older consoles expect a complete table in one response.
		while (userPageCursor && !context.req.valid("query").paged) {
			const more = await loadAdminUsers(userPageCursor)
			users.push(...more)
			userPageCursor = more.length === ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE ? more.at(-1)?.id : null
		}
		const [teams, totals, mobileMinimumVersions, dailySpendCutoffs, inspectionWeeks] = await Promise.all([
			loadAdminTeams(),
			loadAdminTotals(users),
			loadMobileMinimumVersionRows(),
			loadAdminDailySpendCutoffs(),
			loadAdminInspectionWeeks(),
		])
		// Legacy consoles request all pages together.
		let teamPageCursor = teams.length === ADMIN_CONSOLE_FIRST_PAGE_SIZE ? teams.at(-1)?.teamId : null
		while (teamPageCursor && !context.req.valid("query").paged) {
			const more = await loadAdminTeams(teamPageCursor)
			teams.push(...more)
			teamPageCursor = more.length === ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE ? more.at(-1)?.teamId : null
		}
		return context.json({
			users,
			userPageCursor,
			teams,
			teamPageCursor,
			totals,
			mobileMinimumVersions,
			dailySpendCutoffs,
			inspectionWeeks,
		})
	})
