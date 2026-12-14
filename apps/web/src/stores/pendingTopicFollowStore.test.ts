// pending topic follow tests: the tab keeps one topic's follow, returns it once for that topic, and blocked storage keeps
// nothing
import { afterEach, expect, test } from "bun:test"
import { savePendingTopicFollow, takePendingTopicFollow } from "./pendingTopicFollowStore"

// the page's storage, which the store reads through the global
const storedValues = new Map<string, string>()
const originalSessionStorage = globalThis.sessionStorage

// a storage that keeps values in the map
function setMapStorage(): void {
	storedValues.clear()
	globalThis.sessionStorage = {
		getItem: (key: string) => storedValues.get(key) ?? null,
		setItem: (key: string, value: string) => void storedValues.set(key, value),
		removeItem: (key: string) => void storedValues.delete(key),
	} as Storage
}

afterEach(() => {
	globalThis.sessionStorage = originalSessionStorage
})

test("a kept follow is taken once, and only for its topic", () => {
	setMapStorage()

	// another topic's page clears the follow without taking it
	savePendingTopicFollow("topic-1")
	expect(takePendingTopicFollow("topic-2")).toBe(false)
	expect(takePendingTopicFollow("topic-1")).toBe(false)

	// the topic's own page takes it once
	savePendingTopicFollow("topic-1")
	expect(takePendingTopicFollow("topic-1")).toBe(true)
	expect(takePendingTopicFollow("topic-1")).toBe(false)
})

test("blocked storage keeps no follow and throws no error", () => {
	// storage that throws on every call, as a browser that blocks it does
	globalThis.sessionStorage = {
		getItem: () => {
			throw new Error("blocked")
		},
		setItem: () => {
			throw new Error("blocked")
		},
		removeItem: () => {
			throw new Error("blocked")
		},
	} as unknown as Storage
	savePendingTopicFollow("topic-1")
	expect(takePendingTopicFollow("topic-1")).toBe(false)
})
