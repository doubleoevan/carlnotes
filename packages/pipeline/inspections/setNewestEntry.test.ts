import { expect, test } from "bun:test"
import { setNewestEntry } from "./setNewestEntry"

test("a map keeps its newest entries, and a key that is set again removes no other entry", () => {
	const entries = new Map<string, number>()
	const setEntry = (key: string, value: number): void => setNewestEntry({ entries, maxEntries: 2, key, value })
	setEntry("first", 1)
	setEntry("second", 2)

	// the first key is set again at the limit and becomes the newest
	setEntry("first", 3)
	expect([...entries]).toEqual([
		["second", 2],
		["first", 3],
	])

	// a new key removes the oldest entry
	setEntry("third", 4)
	expect([...entries.keys()]).toEqual(["first", "third"])
})
