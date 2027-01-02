import {
	type AdminSkillPage,
	adminSkillCursor,
	retireSkillEntryPayload,
	type UserSearchPage,
	userSearchQuery,
} from "@carlnotes/contracts/admin"
import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { tableQuery } from "@carlnotes/contracts/pagination"
import { db } from "@carlnotes/db"
import { toOpenAccountFilter } from "@carlnotes/db/accountClosing"
import { loadAdminSkills, retireSkillEntry } from "@carlnotes/db/adminSkills"
import { inspectionModelCalls, inspections } from "@carlnotes/db/schema/inspections"
import { users } from "@carlnotes/db/schema/users"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { and, desc, eq, gt, gte, like, lt, ne, or, sql } from "drizzle-orm"
import { Hono } from "hono"
import { z } from "zod"
import { loadAdminTotals } from "./adminConsole"
import { loadAdminTeamTable, loadAdminUserTable } from "./adminConsolePages"
import { loadAdminInspectionContext, loadAdminInspectionsPage } from "./adminInspections"
import { loadAdminInspectionWeeks } from "./adminInspectionWeeks"
import { isAdminRole, toAllowedUserId } from "./authorization"
import type { AppEnv } from "./currentUser"
import { parseJsonCursor, timedRowCursor, toJsonCursor } from "./cursors"
import { toContainsLikePattern } from "./likePattern"
import { loadMobileMinimumVersionRows } from "./mobileMinimumVersions"
import { loadAdminDailySpendCutoffs } from "./spendControlSettings"

const inspectionWeekQuery = z.object({ week: z.iso.date(), kind: z.enum(inspectionKinds) })

// a page of a week's Inspections, whose cursor must be one that the page before returned
const inspectionPageQuery = inspectionWeekQuery.extend({
	cursor: z
		.string()
		.max(512)
		.refine((cursor) => parseJsonCursor(timedRowCursor, cursor) !== null)
		.optional(),
})

// how many users a page of the user search holds
export const USER_SEARCH_PAGE_SIZE = 100

// Keep the initial console and the Skills table's later pages on the same contract.
async function readAdminSkillPage(query: Parameters<typeof loadAdminSkills>[0] = {}): Promise<AdminSkillPage> {
	const { nextSkillCursor, ...page } = await loadAdminSkills(query)
	return { ...page, nextSkillCursor: nextSkillCursor ? toJsonCursor(nextSkillCursor) : null }
}

export const adminConsoleRoute = new Hono<AppEnv>()
	.post("/admin/skill-entries/:id/retire", zValidator("json", retireSkillEntryPayload), async (context) => {
		const actor = await toAllowedUserId(context, "admin:console")
		if (typeof actor !== "string") {
			return actor
		}
		// Reject a stale row instead of retiring a replacement.
		if (!(await retireSkillEntry(context.req.param("id"), context.req.valid("json").digest))) {
			return context.json({ error: "Refresh this entry." }, 409)
		}
		trackEvent("skill_entry_retired", actor, {})
		return context.json({ ok: true })
	})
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
	.get("/admin/inspections", zValidator("query", inspectionPageQuery), async (context) => {
		// The weekly list can include names from private repositories.
		const adminUserId = await toAllowedUserId(context, "admin:console")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}

		// one page of the week's Inspections of the kind asked for
		const { week, kind: inspectionKind, cursor } = context.req.valid("query")
		return context.json(await loadAdminInspectionsPage({ adminId: adminUserId, week, inspectionKind, cursor }))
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
	.get("/admin/console/accounts", zValidator("query", userSearchQuery), async (context) => {
		// only an admin may search the accounts
		const adminUserId = await toAllowedUserId(context, "admin:console")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}

		// the users of the role asked for whose email or username contains the search
		const { after: afterUserId, role: searchedRole, search: searchText } = context.req.valid("query")
		const roleFilter = searchedRole && (isAdminRole(searchedRole) ? eq(users.role, "admin") : ne(users.role, "admin"))
		const searchFilter = searchText
			? or(
					like(sql`lower(${users.email})`, toContainsLikePattern(searchText)),
					like(sql`lower(${users.username})`, toContainsLikePattern(searchText)),
				)
			: undefined

		// read the page's users in id order, and one more user to tell whether another page follows
		const userRows = await db
			.select({
				id: users.id,
				username: users.username,
				email: users.email,
				role: users.role,
				avatarKey: users.avatarKey,
				avatarSource: users.avatarSource,
			})
			.from(users)
			.where(and(afterUserId ? gt(users.id, afterUserId) : undefined, toOpenAccountFilter(), roleFilter, searchFilter))
			.orderBy(users.id)
			.limit(USER_SEARCH_PAGE_SIZE + 1)

		// the page's users with their avatar version in place of its storage fields, and the cursor of the next page
		const pageUserRows = userRows.slice(0, USER_SEARCH_PAGE_SIZE)
		const userSearchPage: UserSearchPage = {
			users: pageUserRows.map((userRow) => ({
				id: userRow.id,
				username: userRow.username,
				email: userRow.email,
				role: userRow.role,
				avatarVersion: toAvatarVersion(userRow),
			})),
			userPageCursor: userRows.length > USER_SEARCH_PAGE_SIZE ? (pageUserRows.at(-1)?.id ?? null) : null,
		}
		return context.json(userSearchPage)
	})
	.get(
		"/admin/console",
		zValidator(
			"query",
			tableQuery.extend({
				blocked: z.literal("1").optional(),
				skillCursor: z.string().min(1).max(2048).optional(),
				skillPage: tableQuery.shape.page,
				skillPageSize: tableQuery.shape.pageSize,
				skillSortKey: z.enum(["entry", "package", "status"]).optional(),
				skillDescending: tableQuery.shape.descending,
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

			// Avoid reloading unrelated totals when only the Skills table changes.
			const query = context.req.valid("query")
			const cursor = query.skillCursor ? parseJsonCursor(adminSkillCursor, query.skillCursor) : null
			if (query.skillCursor && (!cursor || query.skillPage || query.skillSortKey || query.skillDescending)) {
				return context.json({ error: "invalid skill cursor" }, 400)
			}
			if (cursor || query.skillPage !== undefined) {
				return context.json({
					skillPageOnly: true as const,
					...(await readAdminSkillPage({
						cursor: cursor ?? undefined,
						page: query.skillPage,
						pageSize: query.skillPageSize,
						sortKey: query.skillSortKey,
						descending: query.skillDescending,
					})),
				})
			}
			// Load the initial table pages and totals together.
			const signal = context.req.raw.signal
			const [
				{ storageAndCostTotals, ...userTable },
				teamTable,
				mobileMinimumVersions,
				dailySpendCutoffs,
				inspectionWeeks,
				skillPage,
			] = await Promise.all([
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
				readAdminSkillPage(),
			])
			return context.json({
				...userTable,
				...teamTable,
				totals: await loadAdminTotals(storageAndCostTotals),
				mobileMinimumVersions,
				dailySpendCutoffs,
				inspectionWeeks,
				...skillPage,
			})
		},
	)
