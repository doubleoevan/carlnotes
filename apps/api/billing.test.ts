// billing tests for the plan and billing interval read off a subscription's configured price, the subscription
// projection that the webhook applies to billing_subscriptions, the account closing that cancels only a web
// subscription, the Enterprise checkout's prices, a blank overage price, and the revenue total's cached read

import { afterEach, beforeEach, expect, mock, setSystemTime, spyOn, test } from "bun:test"
import { WEB_BILLING_PROVIDER } from "@carlnotes/contracts/enums"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import * as webBillingClientModule from "@carlnotes/server/webBillingClient"
import {
	cancelUserSubscription,
	createCheckoutSession,
	readWebBillingTotalRevenueCents,
	toPaidSubscription,
} from "./billing"
import { configurePlanPrices, PLAN_PRICE_IDS, toSubscriptionWithPrices } from "./billingTestFixtures"
import { checkoutOptions } from "./webBillingPrices"

// the web billing key, put back after each test with the connection pool and the spies
const restoreEnvSettings = saveEnvSettings(["STRIPE_SECRET_KEY"])
afterEach(() => {
	restoreEnvSettings()
	restoreConnectionPool()
	mock.restore()
})

// the configured plan prices, set before each test and put back after it
const restorePriceSettings = saveEnvSettings(Object.keys(PLAN_PRICE_IDS))
beforeEach(configurePlanPrices)
afterEach(restorePriceSettings)

// an active paid subscription holds the plan, status, customer, period end, and card-on-file flag
test("toPaidSubscription maps an active paid subscription", () => {
	const paidSubscription = toPaidSubscription({
		items: { data: [{ price: { id: PLAN_PRICE_IDS.STRIPE_PRICE_PLUS_MONTHLY } }] },
		id: "sub_1",
		status: "active",
		customer: "cus_1",
		metadata: { userId: "u1", plan: "plus", interval: "monthly" },
		current_period_end: 1_800_000_000,
		default_payment_method: "pm_1",
	})
	expect(paidSubscription).toEqual({
		inspectionPayer: "platform",
		provider: WEB_BILLING_PROVIDER,
		plan: "plus",
		status: "active",
		providerCustomerId: "cus_1",
		providerSubscriptionId: "sub_1",
		currentPeriodEnd: new Date(1_800_000_000 * 1000),
		hasPaymentMethod: true,
		billingInterval: "monthly",
	})
})

// a yearly subscription records its yearly billing interval and its card on file
test("toPaidSubscription records a yearly subscription's billing interval", () => {
	const yearlySubscription = toPaidSubscription({
		items: { data: [{ price: { id: PLAN_PRICE_IDS.STRIPE_PRICE_PLUS_YEARLY } }] },
		id: "sub_1",
		status: "active",
		customer: "cus_1",
		metadata: { userId: "u1", plan: "plus", interval: "yearly" },
		default_payment_method: "pm_1",
	})
	expect(yearlySubscription?.billingInterval).toBe("yearly")
	expect(yearlySubscription?.hasPaymentMethod).toBe(true)
})

// a canceled subscription clears the row, reverting the user to free
test("toPaidSubscription clears on cancellation", () => {
	const canceledSubscription = toPaidSubscription({
		id: "sub_1",
		status: "canceled",
		customer: "cus_1",
		metadata: { plan: "plus" },
	})
	expect(canceledSubscription).toBeNull()
})

// an unpaid status must never return a paid subscription, or an abandoned checkout would hand out a paid plan for free
test("toPaidSubscription clears on every status that is not paid up", () => {
	// each of these reaches the webhook before or after money has actually changed hands
	for (const status of ["incomplete", "incomplete_expired", "unpaid", "paused"]) {
		const unpaidSubscription = toPaidSubscription({
			id: "sub_1",
			status,
			customer: "cus_1",
			metadata: { plan: "plus" },
		})
		expect(unpaidSubscription).toBeNull()
	}
})

// a trial and the dunning window for late payments both still earn the plan
test("toPaidSubscription projects a trialing or past_due subscription", () => {
	for (const status of ["trialing", "past_due"]) {
		const lateOrTrialSubscription = toPaidSubscription({
			items: { data: [{ price: { id: PLAN_PRICE_IDS.STRIPE_PRICE_PLUS_MONTHLY } }] },
			id: "sub_1",
			status,
			customer: "cus_1",
			metadata: { plan: "plus" },
		})
		expect(lateOrTrialSubscription?.plan).toBe("plus")
		expect(lateOrTrialSubscription?.status).toBe(status)
	}
})

// the price is what a plan change in the Customer Portal rewrites, and our metadata is not, so the price wins.
test("toPaidSubscription reads the billing interval off the price, not the saved metadata", () => {
	const switchedToYearly = toPaidSubscription({
		id: "sub_1",
		status: "active",
		customer: "cus_1",
		metadata: { userId: "u1", plan: "plus", interval: "monthly" },
		items: { data: [{ price: { id: PLAN_PRICE_IDS.STRIPE_PRICE_PLUS_YEARLY, recurring: { interval: "year" } } }] },
	})
	expect(switchedToYearly?.billingInterval).toBe("yearly")

	// a subscriber who moved from yearly back to monthly can be billed overage again
	const switchedToMonthly = toPaidSubscription({
		id: "sub_1",
		status: "active",
		customer: "cus_1",
		metadata: { userId: "u1", plan: "plus", interval: "yearly" },
		items: { data: [{ price: { id: PLAN_PRICE_IDS.STRIPE_PRICE_PLUS_MONTHLY, recurring: { interval: "month" } } }] },
	})
	expect(switchedToMonthly?.billingInterval).toBe("monthly")
})

// a monthly subscription includes its plan price and the metered overage price, both billed monthly
test("toPaidSubscription reads a monthly subscription including its overage price as monthly", () => {
	const monthlyWithOverage = toPaidSubscription({
		id: "sub_1",
		status: "active",
		customer: "cus_1",
		metadata: { userId: "u1", plan: "plus" },
		items: {
			data: [
				{ price: { id: PLAN_PRICE_IDS.STRIPE_PRICE_PLUS_MONTHLY, recurring: { interval: "month" } } },
				{ price: { id: PLAN_PRICE_IDS.STRIPE_PRICE_PLUS_MONTHLY, recurring: { interval: "month" } } },
			],
		},
	})
	expect(monthlyWithOverage?.billingInterval).toBe("monthly")
})

// plan metadata with no configured price grants no plan
test("toPaidSubscription rejects plan metadata without a configured price", () => {
	const legacySubscription = toPaidSubscription({
		id: "sub_1",
		status: "active",
		customer: "cus_1",
		metadata: { userId: "u1", plan: "plus" },
	})
	expect(legacySubscription).toBeNull()
})

// a subscription with no plan metadata is not one of ours, so it clears the row
test("toPaidSubscription clears when the plan metadata is missing", () => {
	const invalidSubscription = toPaidSubscription({
		id: "sub_1",
		status: "active",
		customer: "cus_1",
		metadata: { userId: "u1" },
	})
	expect(invalidSubscription).toBeNull()
})

// a subscription without a stored card keeps the manual-scan limit hard
test("projectSubscription reports no card and reads the customer id from an object", () => {
	const singlePaymentSubscription = toPaidSubscription({
		items: { data: [{ price: { id: PLAN_PRICE_IDS.STRIPE_PRICE_PREMIUM_MONTHLY } }] },
		id: "sub_1",
		status: "active",
		customer: { id: "cus_2" },
		metadata: { plan: "premium" },
	})
	expect(singlePaymentSubscription?.hasPaymentMethod).toBe(false)
	expect(singlePaymentSubscription?.providerCustomerId).toBe("cus_2")
})

// a store subscription has no web billing row, so closing the account reads the web billing row alone and never reaches the web billing provider
test("cancelUserSubscription reads only a web billing row and leaves a store subscription to the store", async () => {
	delete Bun.env.STRIPE_SECRET_KEY
	const sentQueries = stubConnectionPool(() => [])
	await cancelUserSubscription("user-1")
	expect(sentQueries).toHaveLength(1)
	expect(sentQueries[0]?.text).toContain('"billing_subscriptions"."provider" = $2')
	expect(sentQueries[0]?.values).toEqual(["user-1", WEB_BILLING_PROVIDER])
})

// a second close finds the subscription that the first canceled, and cancels only one that is still active
test("cancelUserSubscription cancels an active web subscription and leaves a canceled one", async () => {
	// a web billing row, and a provider whose subscription reads as each status in turn
	stubConnectionPool(() => [["cus_1", "sub_1"]])
	const cancel = mock(async (_subscriptionId: string) => ({}))
	const retrieveSubscriptionSpy = mock(async (_subscriptionId: string) => ({ status: "canceled" }))
	spyOn(webBillingClientModule, "webBillingClient").mockReturnValue({
		subscriptions: { retrieve: retrieveSubscriptionSpy, cancel },
	} as never)

	// the canceled subscription is left, and the active one is canceled
	await cancelUserSubscription("user-1")
	expect(cancel).not.toHaveBeenCalled()
	retrieveSubscriptionSpy.mockResolvedValueOnce({ status: "active" })
	await cancelUserSubscription("user-1")
	expect(cancel.mock.calls).toEqual([["sub_1"]])
})

// a monthly Enterprise checkout bills the overage line beside the plan's price, and a yearly one bills the price alone
test("an Enterprise checkout uses its own prices, with the overage line on monthly alone", async () => {
	configurePlanPrices()
	const create = mock(async (_params: unknown) => ({ url: "https://checkout.billing.test/session" }))
	spyOn(webBillingClientModule, "webBillingClient").mockReturnValue({ checkout: { sessions: { create } } } as never)

	// each interval's line items and the owner ID in the subscription's metadata
	expect(await createCheckoutSession("user-1", "user@example.com", "enterprise", "monthly")).toBe(
		"https://checkout.billing.test/session",
	)
	await createCheckoutSession("user-1", "user@example.com", "enterprise", "yearly")
	const [monthlyParams, yearlyParams] = create.mock.calls.map(
		(createCall) => createCall[0] as { line_items: unknown[]; subscription_data: { metadata: unknown } },
	)
	expect(monthlyParams?.line_items).toEqual([
		{ price: "price_enterprise_monthly", quantity: 1 },
		{ price: "price_overage" },
	])
	expect(monthlyParams?.subscription_data.metadata).toEqual({
		userId: "user-1",
	})
	expect(yearlyParams?.line_items).toEqual([{ price: "price_enterprise_yearly", quantity: 1 }])
})

// a switch in the Customer Portal rewrites the prices and not the metadata, so the configured price names the plan
test("toPaidSubscription reads the plan off the configured price the subscription includes", () => {
	configurePlanPrices()

	// a switch up and a switch down, each against the plan checkout saved
	expect(toPaidSubscription(toSubscriptionWithPrices(["price_enterprise_monthly"], "premium"))?.plan).toBe("enterprise")
	expect(toPaidSubscription(toSubscriptionWithPrices(["price_premium_monthly"], "enterprise"))?.plan).toBe("premium")

	// the overage price names no plan, and a subscription with no configured plan price grants no plan
	expect(
		toPaidSubscription(toSubscriptionWithPrices(["price_enterprise_monthly", "price_overage"], "plus"))?.plan,
	).toBe("enterprise")
	expect(toPaidSubscription(toSubscriptionWithPrices(["price_unknown", "price_overage"], "plus"))).toBeNull()
})

// a blank overage price stops monthly checkouts alone, and a subscription on a monthly price keeps its plan
test("a blank overage setting disables monthly sales alone and preserves existing plans", async () => {
	Bun.env.STRIPE_PRICE_MANUAL_SCAN_OVERAGE = "  "
	const options = checkoutOptions()
	expect(options.some((option) => option.billingInterval === "monthly")).toBe(false)
	expect(options.some((option) => option.billingInterval === "yearly")).toBe(true)
	expect(await createCheckoutSession("user-1", "test@example.com", "plus", "monthly")).toBeNull()
	expect(toPaidSubscription(toSubscriptionWithPrices(["price_plus_monthly"], "plus"))?.plan).toBe("plus")
})

// a stubbed balance transaction list of three pages that each wait until the test releases the list, counting its
// list calls, with each list summing to the total set before it
function stubSlowRevenueList(): {
	listCount: () => number
	releaseList: () => void
	setNextTotalCents: (totalCents: number | Error) => void
} {
	// the list calls so far, the total the next one pages to, and the releases of the lists still waiting
	let listCount = 0
	let nextTotalCents: number | Error = 0
	const pendingReleases: (() => void)[] = []

	// Hold every date range until the test releases the shared refresh.
	const listBalanceTransactions = (): AsyncIterable<{ net: number }> => {
		listCount += 1
		const totalCents = nextTotalCents
		const listRelease = new Promise<void>((resolve) => pendingReleases.push(resolve))
		return (async function* () {
			// three pages, each waiting on the release
			for (let pageIndex = 0; pageIndex < 3; pageIndex += 1) {
				await listRelease

				// a failed read throws on its first page
				if (totalCents instanceof Error) {
					throw totalCents
				}
				yield { net: totalCents / 12 }
			}
		})()
	}

	// the client lists through the stub, and the test reads the count, releases a list, and sets the next total
	spyOn(webBillingClientModule, "webBillingClient").mockReturnValue({
		balanceTransactions: { list: listBalanceTransactions },
	} as never)
	return {
		listCount: () => listCount,
		releaseList: () => {
			for (const release of pendingReleases.splice(0)) {
				release()
			}
		},
		setNextTotalCents: (totalCents) => {
			nextTotalCents = totalCents
		},
	}
}

// whether the promise resolves before the next macrotask
async function isResolvedNow(pendingRead: Promise<unknown>): Promise<boolean> {
	return Promise.race([
		pendingRead.then(() => true),
		new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 0)),
	])
}

test("revenue counts boundary transactions once, includes refunds and leaves the last range open", async () => {
	// Include the instant before the range and one after the fixed clock.
	const since = 1_800_000_000
	setSystemTime((since + 12) * 1000)
	const times = [-1, 0, 2, 3, 5, 6, 8, 9, 12, 13]
	const ranges: { gte: number; lt?: number }[] = []
	async function* list({ created }: { created: { gte: number; lt?: number } }) {
		// Yield only transactions included in the requested range.
		ranges.push(created)
		for (const time of times) {
			const at = since + time
			if (at >= created.gte && (created.lt === undefined || at < created.lt)) {
				yield { net: time === 6 ? -10 : 1 }
			}
		}
	}
	// Request one shared total and verify the exact window boundaries.
	spyOn(webBillingClientModule, "webBillingClient").mockReturnValue({ balanceTransactions: { list } } as never)
	expect(await readWebBillingTotalRevenueCents(since)).toBe(-2)
	expect(ranges.map((range) => range.gte - since)).toEqual([0, 3, 6, 9])
	expect(ranges.at(-1)?.lt).toBeUndefined()
	setSystemTime()
})

// a month's revenue total stays fresh for a minute, then returns at once while one shared read refreshes it
test("an expired revenue total returns at once while one shared read refreshes it in the background", async () => {
	// the first read of a month waits on its pages
	const { listCount, releaseList, setNextTotalCents } = stubSlowRevenueList()
	spyOn(console, "error").mockImplementation(() => {})
	setSystemTime(new Date("2026-12-01T00:10:00Z"))
	setNextTotalCents(300)
	const firstRead = readWebBillingTotalRevenueCents(1_000)
	expect(await isResolvedNow(firstRead)).toBe(false)

	// the pages load, and the total stays fresh for the minute
	releaseList()
	expect(await firstRead).toBe(300)
	expect(await readWebBillingTotalRevenueCents(1_000)).toBe(300)
	expect(listCount()).toBe(4)

	// after the minute the last total returns at once, and the reads during the refresh share one list
	setSystemTime(new Date("2026-12-01T00:11:01Z"))
	setNextTotalCents(600)
	expect(await isResolvedNow(readWebBillingTotalRevenueCents(1_000))).toBe(true)
	expect(await readWebBillingTotalRevenueCents(1_000)).toBe(300)
	expect(listCount()).toBe(8)

	// the refreshed total returns once its pages load, with no further list
	releaseList()
	await new Promise((resolve) => setTimeout(resolve, 0))
	expect(await readWebBillingTotalRevenueCents(1_000)).toBe(600)
	expect(listCount()).toBe(8)

	// a new month never reads the last month's total, and its failed read returns null without being cached
	setNextTotalCents(new Error("unreachable"))
	const newMonthRead = readWebBillingTotalRevenueCents(2_000)
	expect(await isResolvedNow(newMonthRead)).toBe(false)
	releaseList()
	expect(await newMonthRead).toBeNull()

	// the next read of the new month reads its pages again
	setNextTotalCents(900)
	const retriedRead = readWebBillingTotalRevenueCents(2_000)
	releaseList()
	expect(await retriedRead).toBe(900)
	expect(listCount()).toBe(16)
	setSystemTime()
})
