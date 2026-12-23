type SetNewestEntryOptions<Value> = {
	entries: Map<string, Value>
	maxEntries: number
	key: string
	value: Value
}

/**
 * Sets an entry as a map's newest. A new key that would take the map over its limit removes the oldest entry.
 */
export function setNewestEntry<Value>({ entries, maxEntries, key, value }: SetNewestEntryOptions<Value>): void {
	// a key that is set again takes the newest place and removes no other entry
	entries.delete(key)
	if (entries.size >= maxEntries) {
		entries.delete(entries.keys().next().value ?? "")
	}
	entries.set(key, value)
}
