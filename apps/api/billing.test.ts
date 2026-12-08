// billing tests for the Enterprise checkout's prices, the plan read off a subscription's configured price, the
// subscription projection that the webhook applies to billing_subscriptions, the webhook's
// responses: a 400 for a bad signature and a 500 for a verified event that could not be applied, the LiteLLM key
// that a plan change or a stale key budget reissues, the 404 a non-admin gets for another user's billing state, and
// the account closing that cancels only a web subscription

import { afterEach, beforeEach, expect, type Mock, mock, spyOn, test } from "bun:test"
import { WEB_BILLING_PROVIDER } from "@carlnotes/contracts/enums"
import { type Plan, userBudgetCents } from "@carlnotes/contracts/plans"
import { FREE_USER_ACCESS_ROW, restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { toEveryTimerInstantSetTimeout } from "@carlnotes/db/redisFakeServer"
import * as litellm from "@carlnotes/models/litellm"
import { toHmacDigest } from "@carlnotes/server/hmac"
import type * as monitoring from "@carlnotes/server/monitoring"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import * as webBillingClientModule from "@carlnotes/server/webBillingClient"
import { cancelUserSubscription, createCheckoutSession, toPaidSubscription } from "./billing"
import { billingRoute } from "./billingRoute"
import { toSignedInApp } from "./testSession"
import { checkoutOptions } from "./webBillingPrices"

// the webhook's secret and the web billing key, put back after each test with the pool and the spies
const restoreEnvSettings = saveEnvSettings(["STRIPE_WEBHOOK_SECRET", "STRIPE_SECRET_KEY"])
afterEach(() => {
	restoreEnvSettings()
	restoreConnectionPool()
	mock.restore()
})

// the web billing provider's signature header for a payload: the timestamp and the HMAC of "<timestamp>.<payload>" under the secret
function toWebBillingSignature(payload: string, secret: string): string {
	const timestamp = Math.floor(Date.now() / 1000)
	return `t=${timestamp},v1=${toHmacDigest({ value: `${timestamp}.${payload}`, secret, encoding: "hex" })}`
}

// configure the webhook, silence the route's log, and return the spy on the report
function configureWebhook(currentPrice = "price_plus_monthly", status = "active"): Mock<typeof monitoring.reportError> {
	Bun.env.STRIPE_SECRET_KEY = "sk_test_key"
	Bun.env.STRIPE_WEBHOOK_SECRET = "whsec_test"
	// Exercise real event signature verification and isolate the subsequent subscription lookup.
	const client = webBillingClientModule.webBillingClient()
	spyOn(client.subscriptions, "retrieve").mockResolvedValue({
		...toSubscriptionWithPrices([currentPrice], "plus"),
		status,
	} as never)
	spyOn(webBillingClientModule, "webBillingClient").mockReturnValue(client)
	return quietErrorReports()
}

// post one webhook body, with a signature header if one is given
async function postWebhook(body: string, signature?: string): Promise<Response> {
	return await billingRoute.request("/webhooks/stripe", {
		method: "POST",
		headers: { "content-type": "application/json", ...(signature ? { "stripe-signature": signature } : {}) },
		body,
	})
}

// post a signed active subscription event on the plus plan for user-1. a renewal and an upgrade both arrive as
// customer.subscription.updated
async function postSignedPlusSubscriptionUpdate(): Promise<Response> {
	// the event, signed with the webhook's secret
	const payload = JSON.stringify({
		id: "evt_1",
		object: "event",
		type: "customer.subscription.updated",
		data: {
			object: {
				id: "sub_1",
				status: "active",
				customer: "cus_1",
				items: { data: [{ price: { id: PLAN_PRICE_IDS.STRIPE_PRICE_PLUS_MONTHLY } }] },
				metadata: { userId: "user-1", plan: "plus" },
			},
		},
	})
	return await postWebhook(payload, toWebBillingSignature(payload, "whsec_test"))
}

// an unsigned or badly signed event is rejected with a 400, and the rejection is reported
test("an unsigned or badly signed webhook is rejected with a 400 and reported", async () => {
	const reportErrorSpy = configureWebhook()
	const unsignedResponse = await postWebhook("{}")
	const badlySignedResponse = await postWebhook("{}", "t=1,v1=00")

	// both are rejected, and each rejection is reported
	expect(unsignedResponse.status).toBe(400)
	expect(badlySignedResponse.status).toBe(400)
	expect(reportErrorSpy).toHaveBeenCalledTimes(2)
	expect(reportErrorSpy.mock.calls[0]?.[2]).toEqual({ outcome: "rejected" })
})

// an unset webhook secret responds 500 and is reported as failed, not rejected
test("a webhook with no secret configured responds 500 and is reported as failed", async () => {
	const reportErrorSpy = configureWebhook()
	delete Bun.env.STRIPE_WEBHOOK_SECRET
	const response = await postWebhook("{}", "t=1,v1=00")
	expect(response.status).toBe(500)
	expect(reportErrorSpy.mock.calls[0]?.[2]).toEqual({ outcome: "failed" })
})

// a verified event whose apply fails responds 500, and the failure is reported
test("a verified webhook whose apply fails responds 500 and is reported", async () => {
	const reportErrorSpy = configureWebhook()
	stubConnectionPool(() => {
		throw new Error("database unreachable")
	})

	// a subscription event for a user, signed with the secret
	const response = await postSignedPlusSubscriptionUpdate()
	expect(response.status).toBe(500)
	expect(await response.json()).toEqual({ error: "webhook failed" })
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
	expect(reportErrorSpy.mock.calls[0]?.[2]).toEqual({ outcome: "failed" })
})

// the plan the user was on before the event, whether the key's budget is stale, and whether a key reissue succeeds
type PostPlusSubscriptionEventOptions = { planBeforeEvent: Plan; isKeyBudgetStale?: boolean; isKeyReissued?: boolean }

// the webhook's response, and the spies on the key's budget check and the key reissue
type PostPlusSubscriptionEventResult = {
	response: Response
	reportErrorSpy: Mock<typeof monitoring.reportError>
	isUserLiteLLMKeyBudgetStaleSpy: Mock<typeof litellm.isUserLiteLLMKeyBudgetStale>
	replaceUserLiteLLMKeySpy: Mock<typeof litellm.replaceUserLiteLLMKey>
}

// post a signed active subscription event on the plus plan for a user who was on planBeforeEvent, and return the response
// and the spies
async function postPlusSubscriptionEvent({
	planBeforeEvent,
	isKeyBudgetStale = false,
	isKeyReissued = true,
}: PostPlusSubscriptionEventOptions): Promise<PostPlusSubscriptionEventResult> {
	// the user's plan before the event, and nothing for every other query
	const reportErrorSpy = configureWebhook()
	stubConnectionPool((sentQuery) =>
		sentQuery.text.startsWith('select "plan" from "users"') ? [[planBeforeEvent]] : [],
	)

	// the key's budget check, the key reissue, and a reissue backoff that waits no time
	const isUserLiteLLMKeyBudgetStaleSpy = spyOn(litellm, "isUserLiteLLMKeyBudgetStale").mockResolvedValue(
		isKeyBudgetStale,
	)
	const replaceUserLiteLLMKeySpy = spyOn(litellm, "replaceUserLiteLLMKey").mockResolvedValue(isKeyReissued)
	spyOn(globalThis, "setTimeout").mockImplementation(toEveryTimerInstantSetTimeout())

	// the signed event, and the response with the spies
	const response = await postSignedPlusSubscriptionUpdate()
	return { response, reportErrorSpy, isUserLiteLLMKeyBudgetStaleSpy, replaceUserLiteLLMKeySpy }
}

// a renewal on the same plan with a matching key keeps the LiteLLM key, so the key's spend keeps counting the whole month
test("a subscription event on the user's current plan with a matching key keeps the LiteLLM key", async () => {
	const { response, isUserLiteLLMKeyBudgetStaleSpy, replaceUserLiteLLMKeySpy } = await postPlusSubscriptionEvent({
		planBeforeEvent: "plus",
	})
	expect(response.status).toBe(200)
	expect(isUserLiteLLMKeyBudgetStaleSpy).toHaveBeenCalledWith("user-1")
	expect(replaceUserLiteLLMKeySpy).not.toHaveBeenCalled()
})

// a key left at an old budget by an earlier failed reissue is reissued on the next event, even on the same plan
test("a subscription event on the user's current plan with a stale key reissues the LiteLLM key", async () => {
	const { response, replaceUserLiteLLMKeySpy } = await postPlusSubscriptionEvent({
		planBeforeEvent: "plus",
		isKeyBudgetStale: true,
	})
	expect(response.status).toBe(200)
	expect(replaceUserLiteLLMKeySpy).toHaveBeenCalledWith("user-1")
})

// a plan change reissues the LiteLLM key at the new plan's budget without reading the key's budget
test("a subscription event that changes the plan reissues the LiteLLM key", async () => {
	const { response, isUserLiteLLMKeyBudgetStaleSpy, replaceUserLiteLLMKeySpy } = await postPlusSubscriptionEvent({
		planBeforeEvent: "free",
	})
	expect(response.status).toBe(200)
	expect(isUserLiteLLMKeyBudgetStaleSpy).not.toHaveBeenCalled()
	expect(replaceUserLiteLLMKeySpy).toHaveBeenCalledWith("user-1")
})

// a reissue that fails every attempt is reported, and the webhook responds 500 so the web billing provider sends the event again
test("a subscription event whose key reissue fails every attempt responds 500 and is reported", async () => {
	const { response, reportErrorSpy, replaceUserLiteLLMKeySpy } = await postPlusSubscriptionEvent({
		planBeforeEvent: "free",
		isKeyReissued: false,
	})

	// every attempt ran, and the failure was reported with the user, then as a failed webhook
	expect(response.status).toBe(500)
	expect(replaceUserLiteLLMKeySpy).toHaveBeenCalledTimes(3)
	expect(reportErrorSpy.mock.calls.map((reportErrorCall) => reportErrorCall[2])).toEqual([
		{ userId: "user-1" },
		{ outcome: "failed" },
	])
})

// another user's billing state is a private read, so a non-admin reads it as missing
test("a non-admin asking for another user's billing state gets a 404", async () => {
	stubConnectionPool(() => [FREE_USER_ACCESS_ROW])
	const response = await toSignedInApp(billingRoute, "user-1").request("/billing/state?userId=user-2")
	expect(response.status).toBe(404)
	expect(await response.json()).toEqual({ error: "not found" })
})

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

// the billing interval is saved at checkout, and it decides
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

// every subscription created before the billing interval column existed is monthly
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

// the four configured plan prices and the overage price these tests read
const PLAN_PRICE_IDS = {
	STRIPE_PRICE_PLUS_MONTHLY: "price_plus_monthly",
	STRIPE_PRICE_PLUS_YEARLY: "price_plus_yearly",
	STRIPE_PRICE_PREMIUM_MONTHLY: "price_premium_monthly",
	STRIPE_PRICE_ENTERPRISE_MONTHLY: "price_enterprise_monthly",
	STRIPE_PRICE_ENTERPRISE_YEARLY: "price_enterprise_yearly",
	STRIPE_PRICE_MANUAL_SCAN_OVERAGE: "price_overage",
}
const restorePriceSettings = saveEnvSettings(Object.keys(PLAN_PRICE_IDS))
beforeEach(configurePlanPrices)
afterEach(restorePriceSettings)

// configure the plan prices for one test
function configurePlanPrices(): void {
	Object.assign(Bun.env, PLAN_PRICE_IDS)
}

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

// a subscription's fields with the given price ids and the plan checkout saved
function toSubscriptionWithPrices(priceIds: string[], metadataPlan: string): Parameters<typeof toPaidSubscription>[0] {
	return {
		id: "sub_1",
		status: "active",
		customer: "cus_1",
		metadata: { userId: "user-1", plan: metadataPlan, interval: "monthly" },
		items: { data: priceIds.map((id) => ({ price: { id, recurring: { interval: "month" } } })) },
	}
}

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

// the webhook for a portal switch from the Premium price to the Enterprise price writes enterprise and reissues the key
test("a portal switch to the Enterprise price sets the plan and reissues the key at that plan's budget", async () => {
	configurePlanPrices()
	configureWebhook("price_enterprise_monthly")

	// the user was on premium, and every write is recorded
	const sentQueries: { text: string; values: unknown[] }[] = []
	stubConnectionPool((sentQuery) => {
		sentQueries.push({ text: sentQuery.text, values: sentQuery.values ?? [] })
		return sentQuery.text.startsWith('select "plan" from "users"') ? [["premium"]] : []
	})
	const replaceUserLiteLLMKeySpy = spyOn(litellm, "replaceUserLiteLLMKey").mockResolvedValue(true)

	// a delayed Premium event arrives after the portal switched the active plan to Enterprise
	const payload = JSON.stringify({
		id: "evt_2",
		object: "event",
		type: "customer.subscription.updated",
		data: { object: toSubscriptionWithPrices(["price_premium_monthly", "price_overage"], "premium") },
	})
	const response = await postWebhook(payload, toWebBillingSignature(payload, "whsec_test"))

	// the billing row and the user row both take enterprise, and the key is reissued at the Enterprise budget
	expect(response.status).toBe(200)
	const planWrites = sentQueries.filter(
		({ text }) =>
			(text.startsWith('insert into "billing_subscriptions"') || text.startsWith('update "users"')) &&
			text.includes('"plan"'),
	)
	expect(planWrites.length).toBe(2)
	expect(planWrites.every(({ values }) => values.includes("enterprise"))).toBe(true)
	expect(replaceUserLiteLLMKeySpy).toHaveBeenCalledWith("user-1")
	expect(userBudgetCents({ isAdmin: false, plan: "enterprise", budgetOverrideCents: null })).toBe(25000)
})

test("a canceled subscription cannot clear a newer web subscription", async () => {
	configureWebhook("price_plus_monthly", "canceled")
	const sent = stubConnectionPool(({ text }) => {
		if (text.startsWith('select "plan" from "users"')) {
			return [["enterprise"]]
		}
		if (text.startsWith('select "provider", "plan"')) {
			return [[WEB_BILLING_PROVIDER, "enterprise", "sub_new"]]
		}
		return []
	})
	expect((await postSignedPlusSubscriptionUpdate()).status).toBe(200)
	expect(sent.some(({ text }) => /^(delete|update|insert)/i.test(text))).toBe(false)
})

test("a blank overage setting disables monthly sales alone and preserves existing plans", async () => {
	Bun.env.STRIPE_PRICE_MANUAL_SCAN_OVERAGE = "  "
	const options = checkoutOptions()
	expect(options.some((option) => option.billingInterval === "monthly")).toBe(false)
	expect(options.some((option) => option.billingInterval === "yearly")).toBe(true)
	expect(await createCheckoutSession("user-1", "test@example.com", "plus", "monthly")).toBeNull()
	expect(toPaidSubscription(toSubscriptionWithPrices(["price_plus_monthly"], "plus"))?.plan).toBe("plus")
})
