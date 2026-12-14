import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { tableQuery } from "@carlnotes/contracts/pagination"
import { db } from "@carlnotes/db"
import { toOpenAccountFilter } from "@carlnotes/db/accountClosing"
import { inspectionModelCalls, inspections } from "@carlnotes/db/schema/inspections"
import { users as rolePickerUsers } from "@carlnotes/db/schema/users"
import { zValidator } from "@hono/zod-validator"
import { and, desc, eq, gt, gte, like, lt, ne, or, sql } from "drizzle-orm"
import { Hono } from "hono"
import { z } from "zod"
import { ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE, loadAdminTeams, loadAdminTotals, loadAdminUsers } from "./adminConsole"
import { loadAdminTeamTable, loadAdminUserTable } from "./adminConsolePages"
import { loadAdminInspectionContext, loadAdminInspections, loadAdminInspectionWeeks } from "./adminInspectionWeeks"
import { isAdminRole, toAllowedUserId } from "./authorization"
import type { AppEnv } from "./currentUser"
import { toContainsLikePattern } from "./likePattern"
import { loadMobileMinimumVersionRows } from "./mobileMinimumVersions"
import { loadAdminDailySpendCutoffs } from "./spendControlSettings"

const consolePageQuery = z.object({ after: z.string().min(1).max(128) })
const inspectionWeekQuery = z.object({ week: z.iso.date(), kind: z.enum(inspectionKinds) })

// the role picker's page size, which is also the largest page a request may ask for
export const ROLE_PICKER_PAGE_SIZE = 100

// a role picker page: the user id it starts after, the role its users hold, and the text their email or username
// contains
const rolePickerPageQuery = z.object({
	after: consolePageQuery.shape.after.optional(),
	role: z.enum(["admin", "user"]).optional(),
	search: z.string().trim().max(128).optional(),
})

export const adminConsoleRoute = new Hono<AppEnv>()
	.get("/admin/inspections/:id/context", async (context) => {
		// Repository details are available only to an administrator who can open this Topic.
		const adminUserId = await toAllowedUserId(context, "admin:console")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}

		// the Inspection's repository details as this admin may read them
		const details = await loadAdminInspectionContext(adminUserId, context.req.param("id"))
		return context.json({ details })
	})
	.get("/admin/inspections", zValidator("query", inspectionWeekQuery), async (context) => {
		// The weekly list can include names from private repositories.
		const adminUserId = await toAllowedUserId(context, "admin:console")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}

		// the week's Inspections of the kind asked for
		const { week, kind } = context.req.valid("query")
		return context.json({ inspections: await loadAdminInspections(adminUserId, week, kind) })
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
			const adminUserId = await toAllowedUserId(context, "admin:console")
			if (typeof adminUserId !== "string") {
				return adminUserId
			}

			// the week the calls' Inspections started in
			const { week, kind, inspectionId, offset = 0 } = context.req.valid("query")
			const start = new Date(week)
			const end = new Date(start.getTime() + 7 * 86_400_000)

			// the week's model calls, newest Inspection first, and one past the page to tell whether more follow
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
		// reject a signed-out visitor and anyone but an admin
		const userId = await toAllowedUserId(context, "admin:console")
		if (typeof userId !== "string") {
			return userId
		}

		// the page of users after the cursor, and the cursor of the next page if this one is full
		const users = await loadAdminUsers(context.req.valid("query").after)
		return context.json({
			users,
			userPageCursor: users.length === ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE ? users.at(-1)?.id : null,
		})
	})
	.get("/admin/console/teams", zValidator("query", consolePageQuery), async (context) => {
		// reject a signed-out visitor and anyone but an admin
		const userId = await toAllowedUserId(context, "admin:console")
		if (typeof userId !== "string") {
			return userId
		}

		// the page of teams after the cursor, and the cursor of the next page if this one is full
		const teams = await loadAdminTeams(context.req.valid("query").after)
		return context.json({
			teams,
			teamPageCursor: teams.length === ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE ? teams.at(-1)?.teamId : null,
		})
	})

	.get("/admin/console/accounts", zValidator("query", rolePickerPageQuery), async (context) => {
		// only an admin may page the accounts
		const adminUserId = await toAllowedUserId(context, "admin:console")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}

		// the users of the role asked for whose email or username contains the search
		const { after: afterUserId, role: pickedRole, search: searchText } = context.req.valid("query")
		const roleFilter =
			pickedRole && (isAdminRole(pickedRole) ? eq(rolePickerUsers.role, "admin") : ne(rolePickerUsers.role, "admin"))
		const searchFilter = searchText
			? or(
					like(sql`lower(${rolePickerUsers.email})`, toContainsLikePattern(searchText)),
					like(sql`lower(${rolePickerUsers.username})`, toContainsLikePattern(searchText)),
				)
			: undefined

		// read the page's role picker fields in id order, and one user past it to tell whether another page follows
		const rolePickerRows = await db
			.select({
				id: rolePickerUsers.id,
				username: rolePickerUsers.username,
				email: rolePickerUsers.email,
				role: rolePickerUsers.role,
				avatarKey: rolePickerUsers.avatarKey,
				avatarSource: rolePickerUsers.avatarSource,
			})
			.from(rolePickerUsers)
			.where(
				and(
					afterUserId ? gt(rolePickerUsers.id, afterUserId) : undefined,
					toOpenAccountFilter(rolePickerUsers),
					roleFilter,
					searchFilter,
				),
			)
			.orderBy(rolePickerUsers.id)
			.limit(ROLE_PICKER_PAGE_SIZE + 1)

		// the page's users with their avatar version in place of its storage fields, and the cursor of the next page
		const pageRolePickerRows = rolePickerRows.slice(0, ROLE_PICKER_PAGE_SIZE)
		const rolePickerPageUsers = pageRolePickerRows.map((rolePickerRow) => ({
			id: rolePickerRow.id,
			username: rolePickerRow.username,
			email: rolePickerRow.email,
			role: rolePickerRow.role,
			avatarVersion: toAvatarVersion(rolePickerRow),
		}))
		const userPageCursor =
			rolePickerRows.length > ROLE_PICKER_PAGE_SIZE ? (pageRolePickerRows.at(-1)?.id ?? null) : null
		return context.json({ users: rolePickerPageUsers, userPageCursor })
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
			// only an admin may read the console
			const adminUserId = await toAllowedUserId(context, "admin:console")
			if (typeof adminUserId !== "string") {
				return adminUserId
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
