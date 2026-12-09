import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { tableQuery } from "@carlnotes/contracts/pagination"
import { db } from "@carlnotes/db"
import { inspectionModelCalls, inspections } from "@carlnotes/db/schema/inspections"
import { users as rolePickerUsers } from "@carlnotes/db/schema/users"
import { zValidator } from "@hono/zod-validator"
import { and, desc, eq, gte, lt } from "drizzle-orm"
import { type Context, Hono, type TypedResponse } from "hono"
import { z } from "zod"
import { ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE, loadAdminTeams, loadAdminTotals, loadAdminUsers } from "./adminConsole"
import { loadAdminTeamTable, loadAdminUserTable } from "./adminConsolePages"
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

	.get("/admin/console/accounts", async (context) => {
		context.header("Cache-Control", "private, no-store")
		const admin = await toConsoleAdminId(context)
		if (typeof admin !== "string") {
			return admin
		}

		// read only the user fields shown in the role picker
		const rows = await db
			.select({
				id: rolePickerUsers.id,
				username: rolePickerUsers.username,
				email: rolePickerUsers.email,
				role: rolePickerUsers.role,
				avatarKey: rolePickerUsers.avatarKey,
				avatarSource: rolePickerUsers.avatarSource,
			})
			.from(rolePickerUsers)
			.orderBy(rolePickerUsers.id)
		return context.json(
			rows.map((row) => ({
				id: row.id,
				username: row.username,
				email: row.email,
				role: row.role,
				avatarVersion: toAvatarVersion(row),
			})),
		)
	})
	.get(
		"/admin/console",
		zValidator(
			"query",
			tableQuery.extend({
				blocked: z.literal("1").optional(),
				teamPage: tableQuery.shape.page,
				teamPageSize: tableQuery.shape.pageSize,
				teamSortKey: tableQuery.shape.sortKey,
				teamDescending: tableQuery.shape.descending,
			}),
		),
		async (context) => {
			context.header("Cache-Control", "private, no-store")
			const admin = await toConsoleAdminId(context)
			if (typeof admin !== "string") {
				return admin
			}

			// load the two table pages with their totals
			const query = context.req.valid("query")
			const signal = context.req.raw.signal
			const [{ spend, ...userTable }, teamTable, mobileMinimumVersions, dailySpendCutoffs, inspectionWeeks] =
				await Promise.all([
					loadAdminUserTable(query, !!query.blocked, signal),
					loadAdminTeamTable(
						{
							page: query.teamPage,
							pageSize: query.teamPageSize,
							sortKey: query.teamSortKey,
							descending: query.teamDescending,
						},
						signal,
					),
					loadMobileMinimumVersionRows(),
					loadAdminDailySpendCutoffs(),
					loadAdminInspectionWeeks(),
				])
			return context.json({
				...userTable,
				...teamTable,
				totals: await loadAdminTotals(spend),
				mobileMinimumVersions,
				dailySpendCutoffs,
				inspectionWeeks,
			})
		},
	)
