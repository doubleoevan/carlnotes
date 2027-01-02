import {
	type InspectionConnectionChange,
	type InspectionConnectionState,
	inspectionConnectionState,
} from "@carlnotes/contracts/inspectionProviders"
import {
	type InspectionRepositoryChoices,
	inspectionRepositoryChoices,
} from "@carlnotes/contracts/inspectionRepositoryChoices"
import type { CheckoutPayload, StoreCheckoutPayload } from "@carlnotes/contracts/payloads"
import { type BillingState, billingWireState, fromBillingWireState } from "@carlnotes/contracts/profiles"
import { apiClient, readApiResponse } from "./apiClient"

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

export async function fetchRepositoryChoices(): Promise<InspectionRepositoryChoices> {
	return readApiResponse(inspectionRepositoryChoices, await apiClient().api.billing.repositories.$get())
}
export async function saveRepositoryPriorities(ids: number[]): Promise<boolean> {
	return (await apiClient().api.billing.repositories.$put({ json: ids })).ok
}
