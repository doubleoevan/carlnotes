import { useSyncExternalStore } from "react"

// the width below which a page lays out for a phone, the same as the phone CSS rules' 48rem
const PHONE_WIDTH_QUERY = "(max-width: 47.99rem)"

/**
 * Returns whether the viewport is phone width, read again as it crosses 48rem. The server render reads desktop width.
 */
export function useIsPhoneWidth(): boolean {
	return useSyncExternalStore(subscribeToPhoneWidth, readIsPhoneWidth, readServerIsPhoneWidth)
}

// a change of the query's match calls the store's listener
function subscribeToPhoneWidth(onChange: () => void): () => void {
	const mediaQuery = window.matchMedia(PHONE_WIDTH_QUERY)
	mediaQuery.addEventListener("change", onChange)
	return () => mediaQuery.removeEventListener("change", onChange)
}

// whether the browser's viewport matches the query now
function readIsPhoneWidth(): boolean {
	return window.matchMedia(PHONE_WIDTH_QUERY).matches
}

// the server render lays out at desktop width
function readServerIsPhoneWidth(): boolean {
	return false
}
