// the time zone of the browser or the device, which a schedule save sends

import { isTimeZone, UTC_TIME_ZONE } from "@carlnotes/contracts/time"

// the app's own time zone read for a device whose Intl names no time zone. no read by default
let readFallbackTimeZone: () => string | null | undefined = () => null

/**
 * Sets the time zone read that runs if Intl names no time zone, such as the device locale's calendar on mobile.
 */
export function configureDeviceTimeZone({ readTimeZone }: { readTimeZone: () => string | null | undefined }): void {
	readFallbackTimeZone = readTimeZone
}

/**
 * Returns the IANA time zone of the browser or the device: Intl's first, then the app's own read, then UTC.
 */
export function toDeviceTimeZone(): string {
	// Intl names the time zone on the web and on Hermes
	const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
	if (timeZone && isTimeZone(timeZone)) {
		return timeZone
	}

	// a device whose Intl names no time zone reads it through the app, and a time zone nothing names reads as UTC
	const fallbackTimeZone = readFallbackTimeZone()
	return fallbackTimeZone && isTimeZone(fallbackTimeZone) ? fallbackTimeZone : UTC_TIME_ZONE
}
