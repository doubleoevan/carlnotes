// the typed api client for the billing and admin routes
import type { OwnerTopic } from "@carlnotes/contracts/activity"
import {
	type AdminConsoleResponse,
	type AdminInspectionContext,
	type AdminInspectionPage,
	type AdminInspectionWeekRow,
	type AdminTeamTopicsPage,
	type AdminTopicSubscriberPage,
	type UserSearchPage,
	userSearchPage,
} from "@carlnotes/contracts/admin"
import type { MobilePlatform } from "@carlnotes/contracts/clientTelemetry"
import {
	type FixPromptModelRecommendationPayload,
	type FixPromptModelRecommendationRow,
	fixPromptModelRecommendationRow,
} from "@carlnotes/contracts/fixPrompts"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import {
	type InspectionConnectionChange,
	type InspectionConnectionState,
	inspectionConnectionState,
	type PlatformInspectionInventory,
	type PlatformInspectionRequest,
	platformInspectionInventory,
} from "@carlnotes/contracts/inspectionProviders"
import {
	type InspectionRepositoryChoices,
	inspectionRepositoryChoices,
} from "@carlnotes/contracts/inspectionRepositoryChoices"
import { DEFAULT_PAGE_SIZE, type TableQuery, toTableQuery } from "@carlnotes/contracts/pagination"
import type { CheckoutPayload, SpendControlSettingsPayload, StoreCheckoutPayload } from "@carlnotes/contracts/payloads"
import type { Plan } from "@carlnotes/contracts/plans"
import { type BillingState, billingWireState, fromBillingWireState } from "@carlnotes/contracts/profiles"
import type { TeamPageResponse, TeamSummary } from "@carlnotes/contracts/teams"
import { z } from "zod"
import { apiClient, readApiErrorMessage, readApiResponse } from "./apiClient"

export async function fetchInspectionConnection(): Promise<InspectionConnectionState> {
	return readApiResponse(inspectionConnectionState, await apiClient().api["inspection-provider"].$get())
}

export async function saveInspectionConnection(change: InspectionConnectionChange): Promise<void> {
	const response = await apiClient().api["inspection-provider"].$post({ json: change })
	if (!response.ok) {
		throw new Error("Check your connection and refresh your settings.")
	}
}

/** List available checkout combinations without exposing provider IDs. */
export async function fetchCheckoutOffers(): Promise<CheckoutPayload[]> {
	const result = await apiClient().api.billing.offers.$get()
	if (!result.ok) {
		throw new Error("Checkout is unavailable")
	}
	return (await result.json()).offers
}

// start web checkout for a plan and billing interval, returning the hosted page's url
export async function fetchCheckoutUrl(
	plan: CheckoutPayload["plan"],
	billingInterval: CheckoutPayload["billingInterval"],
	payer: CheckoutPayload["payer"] = "platform",
): Promise<string> {
	const response = await apiClient().api.billing.checkout.$post({ json: { plan, billingInterval, payer } })
	if (!response.ok) {
		throw new Error(`checkout failed: ${response.status}`)
	}
	const { url } = (await response.json()) as { url: string }
	return url
}

// the web billing portal's url, or null if there is no subscription to manage
export async function fetchBillingPortalUrl(): Promise<string | null> {
	const response = await apiClient().api.billing.portal.$post()
	if (!response.ok) {
		return null
	}
	const { url } = (await response.json()) as { url: string }
	return url
}

/**
 * Records the store purchase that the user is starting. A failed record never blocks the purchase.
 */
export async function sendStoreCheckoutStarted(storeCheckout: StoreCheckoutPayload): Promise<void> {
	await apiClient()
		.api.billing.store.checkout.$post({ json: storeCheckout })
		.catch(() => undefined)
}

/**
 * Sends the store sync, which re-reads the signed-in user's store subscription, and returns the billing state that it
 * left. The body holds only the storefront country code.
 */
export async function sendStoreSubscriptionSync(storefrontCountryCode: string | null): Promise<BillingState> {
	const response = await apiClient().api.billing.store.sync.$post({ json: { storefrontCountryCode } })
	if (!response.ok) {
		throw new Error(`store subscription sync failed: ${response.status}`)
	}
	return fromBillingWireState(await readApiResponse(billingWireState, response))
}

// the current user's billing state for the account page
export async function fetchBillingState(userId?: string): Promise<BillingState> {
	// the user's own billing state, or another user's for an admin to view
	const response = await apiClient().api.billing.state.$get({ query: userId ? { userId } : {} })
	// a rejected read includes an error body, which would otherwise parse as a billing state
	if (!response.ok) {
		throw new Error(`billing state failed: ${response.status}`)
	}
	return fromBillingWireState(await readApiResponse(billingWireState, response))
}

// the admin console payload: the users table and the totals summaries throws an error when the user is not an admin

export async function fetchAdminConsole(
	signal?: AbortSignal,
	users: TableQuery = { pageSize: DEFAULT_PAGE_SIZE },
	teams: TableQuery = { pageSize: DEFAULT_PAGE_SIZE },
	isBlockedOnly = false,
): Promise<AdminConsoleResponse> {
	const team = toTableQuery(teams)
	const response = await apiClient().api.admin.console.$get(
		{
			query: {
				...toTableQuery(users),
				blocked: isBlockedOnly ? "1" : undefined,
				teamPage: team.page,
				teamPageSize: team.pageSize,
				teamSortKey: team.sortKey,
				teamDescending: team.descending,
			},
		},
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error("Could not load the admin console")
	}
	return response.json()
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
export async function fetchAdminUserTopics(userId: string): Promise<OwnerTopic[]> {
	const response = await apiClient().api.admin.users[":id"].topics.$get({ param: { id: userId } })
	if (!response.ok) {
		throw new Error(`admin user topics failed: ${response.status}`)
	}
	return ((await response.json()) as { topics: OwnerTopic[] }).topics
}

// one team's active members for the admin table's expandable row
export async function fetchAdminTeamMembers(teamId: string): Promise<TeamPageResponse["members"]> {
	const response = await apiClient().api.admin.teams[":id"].members.$get({ param: { id: teamId } })
	if (!response.ok) {
		throw new Error(`admin team members failed: ${response.status}`)
	}
	return ((await response.json()) as { members: TeamPageResponse["members"] }).members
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
export async function fetchAdminUserTeams(userId: string): Promise<TeamSummary[]> {
	const response = await apiClient().api.admin.users[":id"].teams.$get({ param: { id: userId } })
	if (!response.ok) {
		throw new Error(`admin user teams failed: ${response.status}`)
	}
	return ((await response.json()) as { teams: TeamSummary[] }).teams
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

export async function fetchRepositoryChoices(): Promise<InspectionRepositoryChoices> {
	return readApiResponse(inspectionRepositoryChoices, await apiClient().api.billing.repositories.$get())
}
export async function saveRepositoryPriorities(ids: number[]): Promise<boolean> {
	return (await apiClient().api.billing.repositories.$put({ json: ids })).ok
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
