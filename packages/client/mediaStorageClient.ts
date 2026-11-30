import { mediaStorageOriginResponse } from "@carlnotes/contracts/podcast"
import { apiClient, readApiResponse } from "./apiClient"

/** Resolves the destination of a media connection without requesting a counted file. */
export async function fetchMediaStorageOrigin(): Promise<string | null> {
	const response = await apiClient().api.media["storage-origin"].$get()
	return response.ok ? (await readApiResponse(mediaStorageOriginResponse, response)).origin : null
}
