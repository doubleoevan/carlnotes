// tests for the page that a tab comes back to after GitHub: it opens once, and blocked storage keeps none
import { afterEach, expect, test } from "bun:test"
import { saveGithubReturnPath, takeGithubReturnPath } from "./githubReturnPathStore"

const originalSessionStorage = globalThis.sessionStorage
afterEach(() => {
	globalThis.sessionStorage = originalSessionStorage
})

test("the kept page is taken once", () => {
	const storedValues = new Map<string, string>()
	globalThis.sessionStorage = {
		getItem: (storageKey: string) => storedValues.get(storageKey) ?? null,
		setItem: (storageKey: string, storedValue: string) => void storedValues.set(storageKey, storedValue),
		removeItem: (storageKey: string) => void storedValues.delete(storageKey),
	} as Storage

	// a tab that no page sent to GitHub has nothing to come back to
	expect(takeGithubReturnPath()).toBeNull()
	saveGithubReturnPath("/invite/transfer-1")
	expect(takeGithubReturnPath()).toBe("/invite/transfer-1")
	expect(takeGithubReturnPath()).toBeNull()
})

test("blocked storage keeps no page and throws no error", () => {
	const throwBlockedError = (): never => {
		throw new Error("blocked")
	}
	globalThis.sessionStorage = {
		getItem: throwBlockedError,
		setItem: throwBlockedError,
		removeItem: throwBlockedError,
	} as never
	saveGithubReturnPath("/invite/transfer-1")
	expect(takeGithubReturnPath()).toBeNull()
})
