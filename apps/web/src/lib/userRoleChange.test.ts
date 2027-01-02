import { expect, spyOn, test } from "bun:test"
import * as adminClient from "@carlnotes/client/adminClient"
import { fetchAdminConsole } from "@carlnotes/client/adminClient"
import * as client from "@carlnotes/client/apiClient"
import { applyAdminUserChange, changeUserRole } from "./userRoleChange"

test("a saved admin edit keeps the other pages and their totals without another request", async () => {
	// The console should never follow legacy cursors.
	let requests = 0
	const page = (body: unknown) => async () => {
		requests++
		return Response.json(body)
	}
	const endpoint = {
		$get: page({
			users: [{ id: "first" }, { id: "last", role: "user", plan: "free" }],
			teams: [{ teamId: "a" }],
			userPageCursor: "u",
			teamPageCursor: "t",
			totals: { attributedBytes: 200, monthVariableCostCents: 400, netRevenueCents: 1000, contributionCents: 600 },
		}),
		users: {
			$get: page({
				users: [{ id: "last", role: "user", plan: "free", attributedBytes: 100, monthVariableCostCents: 200 }],
			}),
		},
		teams: { $get: page({ teams: [{ teamId: "b" }] }) },
	}
	const api = spyOn(client, "apiClient").mockReturnValue({
		api: { admin: { console: endpoint } },
	} as unknown as ReturnType<typeof client.apiClient>)
	try {
		// apply two saved changes to the same user without losing either
		const data = await fetchAdminConsole()
		expect(requests).toBe(1)
		const users = applyAdminUserChange(data.users, { id: "last", budgetOverrideCents: 123 })
		const updated = applyAdminUserChange(users, { id: "last", role: "admin" })
		expect(updated[0]).toBe(data.users[0])
		expect(updated[1]).toMatchObject({ role: "admin", budgetCents: 123 })
		expect(data.teams).toHaveLength(1)
		expect(data.totals).toEqual({
			attributedBytes: 200,
			monthVariableCostCents: 400,
			netRevenueCents: 1000,
			contributionCents: 600,
		})
		expect(requests).toBe(1)
	} finally {
		api.mockRestore()
	}
})

test("role changes for one user finish in order even if the first fails", async () => {
	// hold the first change while another account finishes
	const first = Promise.withResolvers<boolean>()
	const save = spyOn(adminClient, "sendUserRole")
		.mockImplementationOnce(() => first.promise)
		.mockResolvedValue(true)
	try {
		// queue opposing role changes for one user
		const account = { userId: "one", username: "one" }
		const promotionRequest = changeUserRole({ ...account, role: "admin" })
		const demotionRequest = changeUserRole({ ...account, role: "user" })
		// check that another write can proceed
		expect(await changeUserRole({ userId: "two", username: "two", role: "admin" })).toBe(true)
		expect(save.mock.calls).toEqual([
			["one", "admin"],
			["two", "admin"],
		])

		// a rejected promotion leaves the following change free to run
		first.resolve(false)
		expect(await Promise.all([promotionRequest, demotionRequest])).toEqual([false, true])
		expect(save.mock.calls.at(-1)).toEqual(["one", "user"])
	} finally {
		first.resolve(false)
		save.mockRestore()
	}
})
