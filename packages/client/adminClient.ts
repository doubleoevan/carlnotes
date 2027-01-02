import type { OwnedTopicsPage } from "@carlnotes/contracts/activity"
import type {
	AdminConsoleResponse,
	AdminInspectionContext,
	AdminInspectionPage,
	AdminInspectionWeekRow,
	AdminSkillPage,
	AdminTeamTopicsPage,
	AdminTopicSubscriberPage,
	UserSearchPage,
} from "@carlnotes/contracts/admin"
import { userSearchPage } from "@carlnotes/contracts/admin"
import type { MobilePlatform } from "@carlnotes/contracts/clientTelemetry"
import {
	type FixPromptModelRecommendationPayload,
	type FixPromptModelRecommendationRow,
	fixPromptModelRecommendationRow,
} from "@carlnotes/contracts/fixPrompts"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import {
	type PlatformInspectionInventory,
	type PlatformInspectionRequest,
	platformInspectionInventory,
} from "@carlnotes/contracts/inspectionProviders"
import { DEFAULT_PAGE_SIZE, type TableQuery, toTableQuery } from "@carlnotes/contracts/pagination"
import type { SpendControlSettingsPayload } from "@carlnotes/contracts/payloads"
import type { Plan } from "@carlnotes/contracts/plans"
import type { AdminTeamMembersPage, TeamSummariesPage } from "@carlnotes/contracts/teams"
import { z } from "zod"
import { apiClient, readApiErrorMessage, readApiResponse } from "./apiClient"

// Load the tables and totals for the admin console.

export async function fetchAdminConsole(
	signal?: AbortSignal,
	users: TableQuery = { pageSize: DEFAULT_PAGE_SIZE },
	teams: TableQuery = { pageSize: DEFAULT_PAGE_SIZE },
	isBlockedOnly = false,
): Promise<AdminConsoleResponse> {
	const teamQuery = toTableQuery(teams)
	const response = await apiClient().api.admin.console.$get(
		{
			query: {
				...toTableQuery(users),
				blocked: isBlockedOnly ? "1" : undefined,
				teamPage: teamQuery.page,
				teamPageSize: teamQuery.pageSize,
				teamSortKey: teamQuery.sortKey,
				teamDescending: teamQuery.descending,
			},
		},
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error("Could not load the admin console")
	}
	const consolePayload = await response.json()
	// Reject a partial console response for a full console request.
	if ("skillPageOnly" in consolePayload) {
		throw new Error("Missing admin tables")
	}
	return consolePayload
}

/** Load another page of Skills without reloading unrelated console data. */
export async function fetchAdminSkills({
	cursor,
	table,
	signal,
}: {
	cursor?: string
	table?: TableQuery
	signal: AbortSignal
}): Promise<AdminSkillPage> {
	const { page, pageSize, sortKey, descending } = toTableQuery(table ?? {})
	const response = await apiClient().api.admin.console.$get(
		{
			query: {
				skillCursor: cursor,
				skillPage: cursor ? undefined : page,
				skillPageSize: cursor ? undefined : pageSize,
				skillSortKey: sortKey === "entry" || sortKey === "status" ? sortKey : undefined,
				skillDescending: descending,
			},
		},
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error("Couldn't load Skills.")
	}
	const skillsPage = await response.json()
	// Require the Skills-only contract for this table.
	if (!("skillPageOnly" in skillsPage)) {
		throw new Error("Missing Skills page")
	}
	return skillsPage
}

/**
 * Loads a page of the users whose email or username contains an admin's search, after the cursor of the page before it.
 * Without a role the page includes admins and all other users.
 */
export async function fetchUserSearchPage({
	role,
	searchText,
	userPageCursor,
	signal,
}: {
	role?: "admin" | "user"
	searchText?: string
	userPageCursor?: string
	signal: AbortSignal
}): Promise<UserSearchPage> {
	const response = await apiClient().api.admin.console.accounts.$get(
		{ query: { role, search: searchText || undefined, after: userPageCursor } },
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error("Could not load users")
	}
	return readApiResponse(userSearchPage, response)
}

// change a user's role from the admin table. returns false if the api rejects the change
export async function sendUserRole(userId: string, role: "admin" | "user"): Promise<boolean> {
	const response = await apiClient().api.admin.users[":id"].role.$post({ param: { id: userId }, json: { role } })
	return response.ok
}

/**
 * Sets a user's plan from the admin table without billing. Returns the api's error message if it rejects the admin plan
 * change, or null once it is saved.
 */
export async function sendAdminPlanChange(userId: string, plan: Plan): Promise<string | null> {
	// a request that never reaches the api is a rejection too. a rejection includes its reason, such as an active paid
	// subscription
	const response = await apiClient()
		.api.admin.users[":id"].plan.$post({ param: { id: userId }, json: { plan } })
		.catch(() => null)
	if (!response) {
		return "admin plan change failed: the request did not reach the server"
	}

	// a saved admin plan change returns null, and a rejection returns the api's error
	if (response.ok) {
		return null
	}
	const rejection = (await response.json().catch(() => ({}))) as { error?: string }
	return rejection.error ?? `admin plan change failed: ${response.status}`
}

/**
 * Sets or clears a user's admin block from reactions and comments everywhere. Returns false if the api rejects it.
 */
export async function sendAdminBlock(userId: string, isAdminBlocked: boolean): Promise<boolean> {
	const adminBlockRoute = apiClient().api.admin.users[":id"].block
	const response = await (isAdminBlocked ? adminBlockRoute.$post : adminBlockRoute.$delete)({ param: { id: userId } })
	return response.ok
}

// one user's topics, read when an admin opens their row in the console
export async function fetchAdminUserTopics(
	userId: string,
	options: { cursor?: string; table?: TableQuery; signal?: AbortSignal } = {},
): Promise<OwnedTopicsPage> {
	const response = await apiClient().api.admin.users[":id"].topics.$get(
		{ param: { id: userId }, query: { cursor: options.cursor, ...(options.table ? toTableQuery(options.table) : {}) } },
		{ init: { signal: options.signal } },
	)
	if (!response.ok) {
		throw new Error(`admin user topics failed: ${response.status}`)
	}
	return response.json()
}

// one team's active members for the admin table's expandable row
export async function fetchAdminTeamMembers(
	teamId: string,
	options: { cursor?: string; table?: TableQuery; signal?: AbortSignal } = {},
): Promise<AdminTeamMembersPage> {
	const response = await apiClient().api.admin.teams[":id"].members.$get(
		{ param: { id: teamId }, query: { cursor: options.cursor, ...(options.table ? toTableQuery(options.table) : {}) } },
		{ init: { signal: options.signal } },
	)
	if (!response.ok) {
		throw new Error(`admin team members failed: ${response.status}`)
	}
	return response.json()
}

// a page of one topic's subscribers in the order asked for, with the totals on the default order's first page, for the
// admin console's topics subtable
export async function fetchAdminTopicSubscribers(
	topicId: string,
	query: { page: string; pageSize: string; sortKey?: string; descending?: "1" },
): Promise<AdminTopicSubscriberPage> {
	const response = await apiClient().api.admin.topics[":id"].subscribers.$get({ param: { id: topicId }, query })
	if (!response.ok) {
		throw new Error(`admin topic subscribers failed: ${response.status}`)
	}
	return (await response.json()) as AdminTopicSubscriberPage
}

// the teams a user belongs to, for the admin table's expandable row
export async function fetchAdminUserTeams(
	userId: string,
	cursor?: string,
	signal?: AbortSignal,
): Promise<TeamSummariesPage> {
	const response = await apiClient().api.admin.users[":id"].teams.$get(
		{ param: { id: userId }, query: { cursor } },
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error(`admin user teams failed: ${response.status}`)
	}
	return (await response.json()) as TeamSummariesPage
}

// one zero-based page of a team's topics for the admin table's expandable row
export async function fetchAdminTeamTopics(teamId: string, page: number): Promise<AdminTeamTopicsPage> {
	const response = await apiClient().api.admin.teams[":id"].topics.$get({
		param: { id: teamId },
		query: { page: String(page) },
	})
	if (!response.ok) {
		throw new Error(`admin team topics failed: ${response.status}`)
	}
	return response.json()
}

/**
 * Set or clear a user's budget override in cents from the admin table.
 * Throws on a rejection, and returns whether the proxy key was resized to the new budget.
 */
export async function sendUserBudgetOverride(
	userId: string,
	budgetOverrideCents: number | null,
): Promise<{ isKeyResized: boolean }> {
	const response = await apiClient().api.admin.users[":id"].budget.$post({
		param: { id: userId },
		json: { budgetOverrideCents },
	})
	if (!response.ok) {
		throw new Error(`budget override failed: ${response.status}`)
	}
	return (await response.json()) as { isKeyResized: boolean }
}

/**
 * Saves or clears a platform's minimum app version from the admin console. Throws an error on a rejection.
 */
export async function sendMobileMinimumVersion(platform: MobilePlatform, minimumVersion: string | null): Promise<void> {
	const response = await apiClient().api.admin["mobile-minimum-versions"][":platform"].$post({
		param: { platform },
		json: { minimumVersion },
	})
	if (!response.ok) {
		throw new Error(`mobile minimum version failed: ${response.status}`)
	}
}

// the rows the recommendations read returns
export async function sendPlatformInspectionInventory(
	request: PlatformInspectionRequest,
): Promise<PlatformInspectionInventory> {
	const response = await apiClient().api.admin["inspection-models"].$post({ json: request })
	if (!response.ok) {
		throw new Error("Inspection inventory unavailable")
	}
	return readApiResponse(platformInspectionInventory, response)
}

const fixPromptModelRecommendationsResponse = z.object({ rows: z.array(fixPromptModelRecommendationRow) })

/**
 * Returns every Fix Prompt model recommendation row in order of kind, case, fix effort, and position, with who last
 * saved it.
 */
export async function fetchFixPromptModelRecommendations(): Promise<FixPromptModelRecommendationRow[]> {
	const response = await apiClient().api.admin["fix-prompt-model-recommendations"].$get()
	if (!response.ok) {
		throw new Error(`fix prompt model recommendations failed: ${response.status}`)
	}
	return (await readApiResponse(fixPromptModelRecommendationsResponse, response)).rows
}

// a Fix Prompt model recommendation write: the stored row's id, or null to add a row, and the row's fields
export type SendFixPromptModelRecommendationOptions = {
	id: string | null
	payload: FixPromptModelRecommendationPayload
}

/**
 * Adds a Fix Prompt model recommendation row, or saves the stored row of the id. Returns the api's reason if it refuses
 * the write, such as a kind, case, fix effort, and position that another row holds, or null once the row is saved.
 */
export async function sendFixPromptModelRecommendation({
	id,
	payload,
}: SendFixPromptModelRecommendationOptions): Promise<string | null> {
	// the add of a new row, or the save of a stored one
	const recommendationsRoute = apiClient().api.admin["fix-prompt-model-recommendations"]
	const writeRequest =
		id === null
			? recommendationsRoute.$post({ json: payload })
			: recommendationsRoute[":id"].$put({ param: { id }, json: payload })

	// a request that never reaches the api is a refusal too
	const response = await writeRequest.catch(() => null)
	if (!response) {
		return "the request did not reach the server"
	}

	// a saved row returns null, and a refusal returns the api's reason or its status
	if (response.ok) {
		return null
	}
	const apiErrorMessage = await readApiErrorMessage(response)
	return typeof apiErrorMessage === "string" ? apiErrorMessage : `the api refused it with ${response.status}`
}

/**
 * Deletes a Fix Prompt model recommendation row from the admin console. Throws an error on a refusal.
 */
export async function sendDeleteFixPromptModelRecommendation(id: string): Promise<void> {
	const response = await apiClient().api.admin["fix-prompt-model-recommendations"][":id"].$delete({ param: { id } })
	if (!response.ok) {
		throw new Error(`fix prompt model recommendation delete failed: ${response.status}`)
	}
}

/**
 * Saves the spend control overrides from the admin console. Throws an error on a rejection.
 */
export async function sendSpendControlSettings(payload: SpendControlSettingsPayload): Promise<void> {
	const response = await apiClient().api.admin["spend-control-settings"].$post({ json: payload })
	if (!response.ok) {
		throw new Error(`spend control settings failed: ${response.status}`)
	}
}

// close another user's account from the admin console. throws an error on a rejection, so the table can show it failed
export async function sendDeleteUser(userId: string): Promise<void> {
	const response = await apiClient().api.admin.users[":id"].$delete({ param: { id: userId } })
	if (!response.ok) {
		throw new Error(`user delete failed: ${response.status}`)
	}
}

/** Fetch protected commit and module details only when the reader opens the tooltip. */
export async function fetchAdminInspectionContext(inspectionId: string): Promise<AdminInspectionContext | null> {
	// Deleted topics and unavailable repositories return no details.
	const response = await apiClient().api.admin.inspections[":id"].context.$get({ param: { id: inspectionId } })
	if (!response.ok) {
		throw new Error("Could not load inspection details")
	}
	return (await response.json()).details
}

/** List one page of the selected week's inspections before loading any model calls, from the first or after a cursor. */
export async function fetchAdminInspections(
	{ weekStart, inspectionKind }: AdminInspectionWeekRow,
	cursor?: string,
): Promise<AdminInspectionPage> {
	// Only the public display name and inspection accounting fields are available here.
	const query = { week: weekStart, kind: inspectionKind, ...(cursor ? { cursor } : {}) }
	const response = await apiClient().api.admin.inspections.$get({ query })
	if (!response.ok) {
		throw new Error("Could not load inspections")
	}
	return await response.json()
}

/** Read one page of model requests for a single inspection. */
export async function fetchAdminInspectionCalls(
	{ weekStart, inspectionKind }: AdminInspectionWeekRow,
	inspectionId: string,
	offset: number,
): Promise<{ calls: InspectionModelAttempt[]; hasMore: boolean }> {
	const response = await apiClient().api.admin["inspection-calls"].$get({
		query: { week: weekStart, kind: inspectionKind, inspectionId, offset: String(offset) },
	})
	if (!response.ok) {
		throw new Error("Could not load inspection calls")
	}
	return await response.json()
}

/**
 * Retire only the revision the admin reviewed.
 */
export async function retireSkillEntry(id: string, digest: string) {
	const response = await apiClient().api.admin["skill-entries"][":id"].retire.$post({ param: { id }, json: { digest } })
	if (!response.ok) {
		throw Error("Could not retire the entry. Refresh and try again.")
	}
}
