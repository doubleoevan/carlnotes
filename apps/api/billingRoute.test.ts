// billing route tests: the webhook's 400 for a bad signature and 500 for a verified event that could not be applied,
// the LiteLLM key that a plan change or a stale key budget reissues, the plan a portal switch writes, the newer web
// subscription that a canceled one cannot clear, and the 404 a non-admin gets for another user's billing state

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
import { billingRoute } from "./billingRoute"
import { configurePlanPrices, PLAN_PRICE_IDS, toSubscriptionWithPrices } from "./billingTestFixtures"
import { toSignedInApp } from "./testSession"

// the webhook's secret and the web billing key, put back after each test with the connection pool and the spies
const restoreEnvSettings = saveEnvSettings(["STRIPE_WEBHOOK_SECRET", "STRIPE_SECRET_KEY"])
afterEach(() => {
	restoreEnvSettings()
	restoreConnectionPool()
	mock.restore()
})

// the configured plan prices, set before each test and put back after it
const restorePriceSettings = saveEnvSettings(Object.keys(PLAN_PRICE_IDS))
beforeEach(configurePlanPrices)
afterEach(restorePriceSettings)

// the web billing provider's signature header for a payload: the timestamp and the HMAC of "<timestamp>.<payload>" under the secret
function toWebBillingSignature(webhookPayload: string, webhookSecret: string): string {
	const signedAtSeconds = Math.floor(Date.now() / 1000)
	return `t=${signedAtSeconds},v1=${toHmacDigest({ value: `${signedAtSeconds}.${webhookPayload}`, secret: webhookSecret, encoding: "hex" })}`
}

// configure the webhook, stub the subscription read at the given price and status, quiet the console, and return the
// spy on the error report
function configureWebhook(
	currentPrice = "price_plus_monthly",
	subscriptionStatus = "active",
): Mock<typeof monitoring.reportError> {
	Bun.env.STRIPE_SECRET_KEY = "sk_test_key"
	Bun.env.STRIPE_WEBHOOK_SECRET = "whsec_test"
	// check the real event signature, and stub the later subscription read
	const stubbedWebBillingClient = webBillingClientModule.webBillingClient()
	spyOn(stubbedWebBillingClient.subscriptions, "retrieve").mockResolvedValue({
		...toSubscriptionWithPrices([currentPrice], "plus"),
		status: subscriptionStatus,
	} as never)
	spyOn(webBillingClientModule, "webBillingClient").mockReturnValue(stubbedWebBillingClient)
	return quietErrorReports()
}

// post one webhook body, with a signature header if one is given
async function postWebhook(webhookBody: string, signature?: string): Promise<Response> {
	return await billingRoute.request("/webhooks/stripe", {
		method: "POST",
		headers: { "content-type": "application/json", ...(signature ? { "stripe-signature": signature } : {}) },
		body: webhookBody,
	})
}

// post a signed active subscription event on the plus plan for user-1. a renewal and an upgrade both arrive as
// customer.subscription.updated
async function postSignedPlusSubscriptionUpdate(): Promise<Response> {
	// the event, signed with the webhook's secret
	const subscriptionUpdatePayload = JSON.stringify({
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
	return await postWebhook(subscriptionUpdatePayload, toWebBillingSignature(subscriptionUpdatePayload, "whsec_test"))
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
	const webhookResponse = await postWebhook("{}", "t=1,v1=00")
	expect(webhookResponse.status).toBe(500)
	expect(reportErrorSpy.mock.calls[0]?.[2]).toEqual({ outcome: "failed" })
})

// a verified event whose apply fails responds 500, and the failure is reported
test("a verified webhook whose apply fails responds 500 and is reported", async () => {
	const reportErrorSpy = configureWebhook()
	stubConnectionPool(() => {
		throw new Error("database unreachable")
	})

	// a subscription event for a user, signed with the secret
	const webhookResponse = await postSignedPlusSubscriptionUpdate()
	expect(webhookResponse.status).toBe(500)
	expect(await webhookResponse.json()).toEqual({ error: "webhook failed" })
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
	expect(reportErrorSpy.mock.calls[0]?.[2]).toEqual({ outcome: "failed" })
})

// the plan the user was on before the event, whether the key's budget is stale, and whether a key reissue succeeds
type PostPlusSubscriptionEventOptions = { planBeforeEvent: Plan; isKeyBudgetStale?: boolean; isKeyReissued?: boolean }

// the webhook's response, and the spies on the key's budget check and the key reissue
type PostPlusSubscriptionEventResult = {
	webhookResponse: Response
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
		sentQuery.text.startsWith('select "plan", "billing_revision"')
			? [[planBeforeEvent, 0]]
			: sentQuery.text.includes('left join "billing_subscriptions"')
				? [[0, null, null]]
				: [],
	)

	// the key's budget check, the key reissue, and a reissue backoff that waits no time
	const isUserLiteLLMKeyBudgetStaleSpy = spyOn(litellm, "isUserLiteLLMKeyBudgetStale").mockResolvedValue(
		isKeyBudgetStale,
	)
	const replaceUserLiteLLMKeySpy = spyOn(litellm, "replaceUserLiteLLMKey").mockResolvedValue(isKeyReissued)
	spyOn(globalThis, "setTimeout").mockImplementation(toEveryTimerInstantSetTimeout())

	// the signed event, and the response with the spies
	const webhookResponse = await postSignedPlusSubscriptionUpdate()
	return { webhookResponse, reportErrorSpy, isUserLiteLLMKeyBudgetStaleSpy, replaceUserLiteLLMKeySpy }
}

// a renewal on the same plan with a matching key keeps the LiteLLM key, so the key's spend keeps counting the whole month
test("a subscription event on the user's current plan with a matching key keeps the LiteLLM key", async () => {
	const { webhookResponse, isUserLiteLLMKeyBudgetStaleSpy, replaceUserLiteLLMKeySpy } = await postPlusSubscriptionEvent(
		{
			planBeforeEvent: "plus",
		},
	)
	expect(webhookResponse.status).toBe(200)
	expect(isUserLiteLLMKeyBudgetStaleSpy).toHaveBeenCalledWith("user-1")
	expect(replaceUserLiteLLMKeySpy).not.toHaveBeenCalled()
})

// a key left at an old budget by an earlier failed reissue is reissued on the next event, even on the same plan
test("a subscription event on the user's current plan with a stale key reissues the LiteLLM key", async () => {
	const { webhookResponse, replaceUserLiteLLMKeySpy } = await postPlusSubscriptionEvent({
		planBeforeEvent: "plus",
		isKeyBudgetStale: true,
	})
	expect(webhookResponse.status).toBe(200)
	expect(replaceUserLiteLLMKeySpy).toHaveBeenCalledWith("user-1")
})

// a plan change reissues the LiteLLM key at the new plan's budget without reading the key's budget
test("a subscription event that changes the plan reissues the LiteLLM key", async () => {
	const { webhookResponse, isUserLiteLLMKeyBudgetStaleSpy, replaceUserLiteLLMKeySpy } = await postPlusSubscriptionEvent(
		{
			planBeforeEvent: "free",
		},
	)
	expect(webhookResponse.status).toBe(200)
	expect(isUserLiteLLMKeyBudgetStaleSpy).not.toHaveBeenCalled()
	expect(replaceUserLiteLLMKeySpy).toHaveBeenCalledWith("user-1")
})

// a reissue that fails every attempt is reported, and the webhook responds 500 so the web billing provider sends the event again
test("a subscription event whose key reissue fails every attempt responds 500 and is reported", async () => {
	const { webhookResponse, reportErrorSpy, replaceUserLiteLLMKeySpy } = await postPlusSubscriptionEvent({
		planBeforeEvent: "free",
		isKeyReissued: false,
	})

	// every attempt ran, and the failure was reported with the user, then as a failed webhook
	expect(webhookResponse.status).toBe(500)
	expect(replaceUserLiteLLMKeySpy).toHaveBeenCalledTimes(3)
	expect(reportErrorSpy.mock.calls.map((reportErrorCall) => reportErrorCall[2])).toEqual([
		{ userId: "user-1" },
		{ outcome: "failed" },
	])
})

// another user's billing state is a private read, so a non-admin reads it as missing
test("a non-admin asking for another user's billing state gets a 404", async () => {
	stubConnectionPool(() => [FREE_USER_ACCESS_ROW])
	const billingStateResponse = await toSignedInApp(billingRoute, "user-1").request("/billing/state?userId=user-2")
	expect(billingStateResponse.status).toBe(404)
	expect(await billingStateResponse.json()).toEqual({ error: "not found" })
})

// the webhook for a portal switch from the Premium price to the Enterprise price writes enterprise and reissues the key
test("a portal switch to the Enterprise price sets the plan and reissues the key at that plan's budget", async () => {
	configurePlanPrices()
	configureWebhook("price_enterprise_monthly")

	// the user was on premium, and every write is recorded
	const sentQueries: { text: string; values: unknown[] }[] = []
	stubConnectionPool((sentQuery) => {
		sentQueries.push({ text: sentQuery.text, values: sentQuery.values ?? [] })
		// Match the initial snapshot with the owner lock.
		return sentQuery.text.startsWith('select "plan", "billing_revision"')
			? [["premium", 0]]
			: sentQuery.text.includes('left join "billing_subscriptions"')
				? [[0, null, null]]
				: []
	})
	const replaceUserLiteLLMKeySpy = spyOn(litellm, "replaceUserLiteLLMKey").mockResolvedValue(true)

	// a delayed Premium event arrives after the portal switched the active plan to Enterprise
	const enterpriseSwitchPayload = JSON.stringify({
		id: "evt_2",
		object: "event",
		type: "customer.subscription.updated",
		data: { object: toSubscriptionWithPrices(["price_premium_monthly", "price_overage"], "premium") },
	})
	const webhookResponse = await postWebhook(
		enterpriseSwitchPayload,
		toWebBillingSignature(enterpriseSwitchPayload, "whsec_test"),
	)

	// the billing row and the user row both take enterprise, and the key is reissued at the Enterprise budget
	expect(webhookResponse.status).toBe(200)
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

test("two intervening billing revisions fail the webhook without a stale write", async () => {
	// Change the revision before each lock. Neither attempt may apply its provider result.
	configureWebhook()
	let revision = 0
	const queries = stubConnectionPool(({ text }) => {
		if (text.includes('left join "billing_subscriptions"')) {
			return [[revision, null, null]]
		}
		// Have the lock observe a newer write.
		if (text.startsWith('select "plan", "billing_revision"')) {
			return [["plus", ++revision]]
		}
		return []
	})

	// Leave the failure to webhook redelivery after one local retry.
	expect((await postSignedPlusSubscriptionUpdate()).status).toBe(500)
	expect(revision).toBe(2)
	expect(queries.some(({ text }) => /^(delete|update|insert)/i.test(text))).toBe(false)
})

// a canceled event for an older subscription writes nothing over the user's newer web subscription
test("a canceled subscription cannot clear a newer web subscription", async () => {
	configureWebhook("price_plus_monthly", "canceled")
	const sentQueries = stubConnectionPool(({ text }) => {
		// the user is on enterprise through the newer web subscription sub_new
		if (text.includes('left join "billing_subscriptions"')) {
			return [[1, WEB_BILLING_PROVIDER, "sub_new"]]
		}
		if (text.startsWith('select "plan", "billing_revision"')) {
			return [["enterprise", 1]]
		}
		// Read the same stored identity under lock.
		if (text.startsWith('select "provider", "plan"')) {
			return [[WEB_BILLING_PROVIDER, "enterprise", "sub_new"]]
		}
		return []
	})

	// Only the revision advances. Neither the plan nor its subscription changes.
	expect((await postSignedPlusSubscriptionUpdate()).status).toBe(200)
	const writes = sentQueries.filter(({ text }) => /^(delete|update|insert)/i.test(text))
	expect(writes).toHaveLength(1)
	expect(writes[0]?.text).toStartWith('update "users" set "billing_revision"')
	expect(writes[0]?.text).not.toContain('"plan"')
})
