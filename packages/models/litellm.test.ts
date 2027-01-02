// LiteLLM key replacement tests: the replacement stores its key over the key it read alone, and a replacement that
// another one beat deletes its own key
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { loadBudgetExhaustedUserIds, replaceUserLiteLLMKey, resetMonthlyBudgets } from "./litellm"
import * as litellmProxy from "./litellmProxy"
import {
	restoreLiteLLMTest,
	setUpLiteLLMTest,
	stubConnectionPoolInCallOrder,
	stubProxy,
	toUserRow,
} from "./litellmTestFixtures"

// set the proxy settings before each test, and leave the run the way it was found after
beforeEach(setUpLiteLLMTest)
afterEach(restoreLiteLLMTest)

// a proxy that creates sk-new, accepts every delete, and reports the stored key at the user's budget
function stubReplacementProxy(): ReturnType<typeof stubProxy> {
	return stubProxy((path) =>
		Response.json(
			path === "/key/generate"
				? { key: "sk-new" }
				: path.startsWith("/key/info")
					? { info: { spend: 0, max_budget: 12.34 } }
					: {},
		),
	)
}

// the store names the user and the key that was read, so a row whose key another replacement moved on is left alone
test("a replacement stores the new key over the key it read, then retires that key", async () => {
	// a user on sk-old, whose row still has that key at the store
	const sentQueries = stubConnectionPoolInCallOrder((sentQuery) =>
		sentQuery.text.startsWith("update") ? [["user-1"]] : [toUserRow("sk-old")],
	)
	const proxyRequests = stubReplacementProxy()
	expect(await replaceUserLiteLLMKey("user-1")).toBe(true)

	// the update stores the new key on the row that has the user's id and the old key
	const keyUpdate = sentQueries.find((sentQuery) => sentQuery.text.startsWith("update"))
	expect(keyUpdate?.text).toContain('"users"."id" = $')
	expect(keyUpdate?.text).toContain('"users"."litellm_virtual_key" = $')
	expect(keyUpdate?.values).toEqual(expect.arrayContaining(["sk-new", "user-1", "sk-old"]))

	// the old key is retired once the new one is stored
	expect(proxyRequests.map((proxyRequest) => proxyRequest.path)).toEqual(["/key/generate", "/key/delete"])
	expect(proxyRequests[1]?.body).toEqual({ keys: ["sk-old"] })
})

test("a cancelled monthly reset starts no replacement after the second owner read", async () => {
	// Track cancellation across both owner reads.
	const controller = new AbortController()
	const cancellation = new Error("Reset cancelled")
	// Return the first page, then lose the update.
	stubConnectionPoolInCallOrder(({ text }) => {
		if (text.includes("order by")) {
			return [["user-1", ...toUserRow("stale")]]
		}
		if (text.startsWith("update")) {
			return []
		}
		// Cancel as the retry loads the owner.
		controller.abort(cancellation)
		return [toUserRow("stale")]
	})
	// Remove the unused replacement and keep the original abort reason.
	const requests = stubReplacementProxy()
	await expect(resetMonthlyBudgets({ signal: controller.signal })).rejects.toBe(cancellation)
	expect(requests.map(({ path }) => path)).toEqual(["/key/generate", "/key/delete"])
})

test("a reset records a failure if the key is still due after two lost updates", async () => {
	// Keep returning a key from before the month boundary.
	stubConnectionPoolInCallOrder(({ text }) => {
		if (text.includes("order by")) {
			return [["user-1", ...toUserRow("stale")]]
		}
		return text.startsWith("update") ? [] : [toUserRow("stale")]
	})
	// Report the unresolved reset and discard both unused keys.
	const requests = stubReplacementProxy()
	expect(await resetMonthlyBudgets()).toEqual({ replacedCount: 0, failedCount: 1 })
	expect(requests.map(({ path }) => path)).toEqual(["/key/generate", "/key/delete", "/key/generate", "/key/delete"])
})

test("a monthly reset keeps the winner's current-month key after losing a store race", async () => {
	// Return a stale owner on the page, then no owner due before the original cutoff.
	const queries = stubConnectionPoolInCallOrder((query) =>
		query.text.includes("order by") ? [["user-1", ...toUserRow("sk-old")]] : [],
	)
	const proxy = stubReplacementProxy()
	expect(await resetMonthlyBudgets()).toEqual({ replacedCount: 1, failedCount: 0 })
	expect(proxy.map((request) => request.path)).toEqual(["/key/generate", "/key/delete"])

	// Keep both reads on the same month boundary.
	const reads = queries.filter((query) => query.text.startsWith("select"))
	expect(reads[1]?.text).toContain('"litellm_key_created_at" <')
	expect(reads[1]?.values).toContain(reads[0]?.values[0])
})

// two replacements of one user overlap. the one whose store matched no row deletes the key it created, keeps the
// stored key, and reads as done once the stored key's budget is the user's
test("a replacement that another one beat deletes its own key and leaves the stored key", async () => {
	// a user on sk-old, whose row no longer has that key at the store
	stubConnectionPoolInCallOrder((sentQuery) => (sentQuery.text.startsWith("update") ? [] : [toUserRow("sk-old")]))
	const proxyRequests = stubReplacementProxy()
	expect(await replaceUserLiteLLMKey("user-1")).toBe(true)

	// the created key is deleted, the old key is never retired, and the stored key's budget is read
	expect(proxyRequests.map((proxyRequest) => proxyRequest.path)).toEqual(["/key/generate", "/key/delete", "/key/info"])
	expect(proxyRequests[1]?.body).toEqual({ keys: ["sk-new"] })
})

// a budget that changed between the read and the store sizes the new key wrong, so the store matches no row and the
// stale key reads as not replaced
test("a replacement sized before a budget change stores nothing and reads as not replaced", async () => {
	// the row's plan moved on, so the update matches no row, and the proxy knows no budget for the stored key
	stubConnectionPoolInCallOrder((sentQuery) => (sentQuery.text.startsWith("update") ? [] : [toUserRow("sk-old")]))
	const proxyRequests = stubProxy((path) => Response.json(path === "/key/generate" ? { key: "sk-new" } : {}))
	expect(await replaceUserLiteLLMKey("user-1")).toBe(false)

	// the created key is deleted, and the store names the plan and the override the key was sized from
	expect(proxyRequests[1]?.body).toEqual({ keys: ["sk-new"] })
})

test("the users past their budgets come from one query and one proxy read, and a failed read names none", async () => {
	// a user at the budget, one under it, one with no maximum, and one the proxy did not name
	const sentQueries = stubConnectionPoolInCallOrder(() => [
		["spent", "sk-spent"],
		["under", "sk-under"],
		["unlimited", "sk-unlimited"],
		["unread", "sk-unread"],
	])
	const readSpy = spyOn(litellmProxy, "readLiteLLMKeyBudgets").mockResolvedValue(
		new Map([
			["sk-spent", { spendDollars: 5, maxBudgetDollars: 5 }],
			["sk-under", { spendDollars: 4.99, maxBudgetDollars: 5 }],
			["sk-unlimited", { spendDollars: 500, maxBudgetDollars: null }],
		]),
	)

	// only the spent key's user, from one query and one read
	const userIds = ["spent", "under", "unlimited", "unread", "no-key"]
	expect(await loadBudgetExhaustedUserIds(userIds)).toEqual(new Set(["spent"]))
	expect([sentQueries.length, readSpy.mock.calls.length]).toEqual([1, 1])

	// a proxy that cannot be read stops no user
	readSpy.mockResolvedValue(null)
	expect(await loadBudgetExhaustedUserIds(userIds)).toEqual(new Set())
})
