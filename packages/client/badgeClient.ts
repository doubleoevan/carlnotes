import { type BadgesResponse, badgesResponse } from "@carlnotes/contracts/badges"
import { apiClient, readApiResponse } from "./apiClient"

/** Reads the signed-in account's badges in a single request. */
export async function fetchBadges(): Promise<BadgesResponse> {
	const response = await apiClient().api.badges.$get()
	if (!response.ok) {
		throw new Error(`badge read failed: ${response.status}`)
	}
	return readApiResponse(badgesResponse, response)
}
