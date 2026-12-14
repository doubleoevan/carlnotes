// the tab's session storage, where a blocked storage reads as empty and keeps nothing

/**
 * Returns the tab's value for the key, or null if it has none or storage is blocked.
 */
export function readTabValue(key: string): string | null {
	try {
		return sessionStorage.getItem(key)
	} catch {
		return null
	}
}

/**
 * Keeps the value for the tab, and returns whether storage kept it.
 */
export function writeTabValue(key: string, value: string): boolean {
	try {
		sessionStorage.setItem(key, value)
		return true
	} catch {
		return false
	}
}

/**
 * Removes the tab's value for the key, if storage allows it.
 */
export function removeTabValue(key: string): void {
	try {
		sessionStorage.removeItem(key)
	} catch {
		// a blocked storage kept nothing to remove
	}
}
