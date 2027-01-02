import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import * as billingPin from "./inspectionBillingPin"
import { loadEligibleInspectionTopicIds } from "./inspectionPlan"

afterEach(() => {
	mock.restore()
	restoreConnectionPool()
})

test("scheduled plan checks keep owner priorities and customer grants separate", async () => {
	// Give the customer three choices and the smaller plan just one.
	const repositories = [
		{ ownerId: "customer", topicId: "one", githubRepositoryId: 1, inspectionKind: "performance" },
		{ ownerId: "customer", topicId: "two", githubRepositoryId: 2, inspectionKind: "performance" },
		{ ownerId: "customer", topicId: "other-kind", githubRepositoryId: 1, inspectionKind: "upgrades" },
		{ ownerId: "smaller", topicId: "third", githubRepositoryId: 1, inspectionKind: "performance" },
		{ ownerId: "smaller", topicId: "fourth", githubRepositoryId: 2, inspectionKind: "performance" },
		{ ownerId: "admin", topicId: "fifth", githubRepositoryId: 3, inspectionKind: "performance" },
	] as const

	// Return the same repositories in opposite priority order across two owners.
	const queries = stubConnectionPool(({ text }) => {
		if (text.includes('from "users"')) {
			return [
				["customer", "user", "enterpriseGrowth", null, null, null],
				["smaller", "user", "enterprise", null, null, null],
				["admin", "admin", "free", null, null, null],
			]
		}
		if (text.includes('from "billing_subscriptions"')) {
			return [["customer", "customer"]]
		}

		// Repeat one repository under two kinds.
		return [
			["customer", 1, 1, "tea", "first", "public"],
			["customer", 1, 1, "tea", "first", "public"],
			["customer", 2, 2, "tea", "second", "public"],
			["smaller", 2, 1, "tea", "second", "public"],
			["smaller", 1, 2, "tea", "first", "public"],
		]
	})

	// Grant one kind and reject the other without reading any credentials.
	const grant = spyOn(billingPin, "customerInspectionGrant").mockImplementation(async (_ownerId, _db, kind) =>
		kind === "performance" ? ({} as NonNullable<Awaited<ReturnType<typeof billingPin.customerInspectionGrant>>>) : null,
	)
	const eligible = await loadEligibleInspectionTopicIds([...repositories])
	expect([...eligible].sort()).toEqual(["fifth", "fourth", "one", "two"])
	expect(queries).toHaveLength(3)
	expect(grant.mock.calls.map(([ownerId, , kind]) => [ownerId, kind])).toEqual([
		["customer", "performance"],
		["customer", "upgrades"],
	])
})
