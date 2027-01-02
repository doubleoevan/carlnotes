// Web billing: Checkout, the Customer Portal, the webhook, metered overage, and the account page's billing state
// SETUP: create plus, premium, and Enterprise products with monthly and yearly prices, plus a metered manual-scan
// overage price. Each price id is set as STRIPE_PRICE_<PLAN>_<INTERVAL>, such as
// STRIPE_PRICE_ENTERPRISE_MONTHLY

import { WEB_BILLING_PROVIDER } from "@carlnotes/contracts/enums"
import type { InspectionPayer } from "@carlnotes/contracts/plans"
import { isOverageBillable, type PaidPlan, PLANS } from "@carlnotes/contracts/plans"
import type { BillingState } from "@carlnotes/contracts/profiles"
import { isBillingProvider, isStoreProvider } from "@carlnotes/contracts/storeBilling"
import { DAY_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { billingSubscriptions } from "@carlnotes/db/schema/billing"
import { users } from "@carlnotes/db/schema/users"
import { applyBillingProjection, type BillingProjection } from "@carlnotes/pipeline/billingProjection"
import { appUrl } from "@carlnotes/server/appUrl"
import { reportError } from "@carlnotes/server/monitoring"
import { webBillingClient } from "@carlnotes/server/webBillingClient"
import { and, eq } from "drizzle-orm"
import type WebBillingSdk from "stripe"
import { syncStoreSubscription } from "./storeBilling"
import { loadEditorImageRegenerationQuota } from "./topic/imageEdits"
import { scansToday } from "./topic/quotas"
import { checkoutPriceId, subscriptionPrice } from "./webBillingPrices"

// the error for a webhook with no signature, or a signature the web billing provider's library rejected
export class WebBillingWebhookSignatureError extends Error {}

// the fields toPaidSubscription reads from a web subscription. a narrow type, so tests can pass plain objects
type WebSubscriptionFields = {
	id: string
	status: string
	customer: string | { id: string }
	metadata?: Record<string, string> | null
	current_period_end?: number | null
	default_payment_method?: unknown
	// the prices the subscription actually includes, which is what a plan change in the portal rewrites
	items?: { data: { price?: { id?: string; recurring?: { interval?: string | null } | null } | null }[] }
}

// how long past its period end a store row waits for its expiration event before the account page re-reads it
const STALE_STORE_ROW_MS = DAY_MS
const STORE_RETRY_MS = 60_000
const storeRetryAt = new Map<string, number>()

// Bound failed refreshes to one minute of recent accounts in this API process.
function deferStoreRefresh(userId: string): void {
	const now = Date.now()
	for (const [accountId, retryAt] of storeRetryAt) {
		if (retryAt <= now) {
			storeRetryAt.delete(accountId)
		}
	}
	// Start the delay when the failed call settles.
	storeRetryAt.set(userId, now + STORE_RETRY_MS)
}

/**
 * Start a web checkout Session for the plan's price and return its URL. Checkout creates the customer from
 * customer_email. Only the user ID links a subscription back to its owner.
 */
export async function createCheckoutSession(
	userId: string,
	email: string,
	plan: PaidPlan,
	billingInterval: "monthly" | "yearly",
	payer: InspectionPayer = "platform",
	hasInspectionIntent = false,
): Promise<string | null> {
	const priceId = checkoutPriceId(plan, billingInterval, payer)
	if (!priceId) {
		return null
	}
	// the base plan price, plus the metered overage item on a monthly plan
	const overageItems = billingInterval === "monthly" ? [{ price: overagePriceId() }] : []
	const checkoutSession = await webBillingClient().checkout.sessions.create({
		mode: "subscription",
		customer_email: email,
		client_reference_id: userId,
		line_items: [{ price: priceId, quantity: 1 }, ...overageItems],
		subscription_data: { metadata: { userId } },
		success_url: hasInspectionIntent
			? `${appUrl()}/api/inspection-return?result=success`
			: `${appUrl()}/?billing=success`,
		cancel_url: hasInspectionIntent ? `${appUrl()}/api/inspection-return?result=cancel` : `${appUrl()}/?billing=cancel`,
	})
	// hosted checkout always returns a url, so a missing one is an error
	if (!checkoutSession.url) {
		throw new Error("web checkout session returned no url")
	}
	return checkoutSession.url
}

/**
 * Open the web billing portal for the user's active subscription, returning its url. Free users have no customer
 * row.
 */
export async function createPortalSession(userId: string): Promise<string | null> {
	// a user with no web subscription has no web billing customer to manage
	const webBillingSubscription = await loadWebBillingSubscription(userId)
	if (!webBillingSubscription) {
		return null
	}

	// open the portal for the customer and return its url. the portal sends the customer back to the home page
	const session = await webBillingClient().billingPortal.sessions.create({
		customer: webBillingSubscription.providerCustomerId,
		return_url: `${appUrl()}/`,
	})
	return session.url
}

/**
 * The account page's billing state: the current plan, who bills it and how often, subscription status for delinquent
 * payments, card-on-file, whether a scan past the limit bills as overage, daily scan usage, and the RevenueCat app user
 * id the app buys as. A store row more than a
 * day past its period end re-reads the RevenueCat customer first, so a missed expiration event does not keep the plan.
 * A failed re-read is reported, and the stored row is read instead.
 */
export async function loadBillingState(userId: string): Promise<BillingState> {
	// load the billing row, and whether it is a store row more than a day past its period end
	const storedBillingSubscription = await loadBillingSubscription(userId)
	const isStaleStoreRow =
		isStoreProvider(storedBillingSubscription?.provider) &&
		storedBillingSubscription?.currentPeriodEnd != null &&
		Date.now() - storedBillingSubscription.currentPeriodEnd.getTime() > STALE_STORE_ROW_MS

	// re-read a stale store row from RevenueCat. a failed re-read is reported, and the stored row is read instead
	const billingSubscription =
		isStaleStoreRow && Date.now() >= (storeRetryAt.get(userId) ?? 0)
			? await syncStoreSubscription(userId)
					.then(() => {
						storeRetryAt.delete(userId)
						return loadBillingSubscription(userId)
					})
					.catch((error: unknown) => {
						// Delay only the automatic account read. Purchases, restores and webhooks still sync immediately.
						deferStoreRefresh(userId)
						reportError(error, "billing", { outcome: "stale store row read failed" })
						return storedBillingSubscription
					})
			: storedBillingSubscription

	// the plan and the RevenueCat app user id from the user row, and today's scan count against the daily limit
	const [user] = await db
		.select({ plan: users.plan, revenueCatAppUserId: users.revenueCatAppUserId })
		.from(users)
		.where(eq(users.id, userId))

	// a user with no subscription is on the free plan, which bills on no frequency at all, so it defaults to monthly. an
	// admin plan change has no provider that bills it
	const plan = user?.plan ?? "free"
	const provider = isBillingProvider(billingSubscription?.provider) ? billingSubscription.provider : null
	const billingAccess = {
		provider,
		hasPaymentMethod: billingSubscription?.hasPaymentMethod ?? false,
		billingInterval: billingSubscription?.billingInterval ?? "monthly",
	}
	return {
		plan,
		...billingAccess,
		inspectionPayer: billingSubscription?.inspectionPayer ?? "platform",
		status: billingSubscription?.status ?? null,
		dailyScansUsed: await scansToday(userId),
		dailyScanLimit: PLANS[plan].dailyScanLimit[billingAccess.billingInterval],
		isOverageBillable: isOverageBillable(billingAccess),
		revenueCatAppUserId: user?.revenueCatAppUserId ?? null,
		imageRegenerationQuota: await loadEditorImageRegenerationQuota(userId),
	}
}

/**
 * Whether the user's plan is billed through a store, which only the store can change.
 */
export async function hasStoreSubscription(userId: string): Promise<boolean> {
	return isStoreProvider((await loadBillingSubscription(userId))?.provider)
}

// the fields of a user's billing row that this file reads
type BillingSubscriptionRow = Pick<
	typeof billingSubscriptions.$inferSelect,
	"provider" | "status" | "currentPeriodEnd" | "hasPaymentMethod" | "billingInterval" | "inspectionPayer"
>

// the user's billing row, or undefined for a free user
async function loadBillingSubscription(userId: string): Promise<BillingSubscriptionRow | undefined> {
	const [billingSubscription] = await db
		.select({
			provider: billingSubscriptions.provider,
			status: billingSubscriptions.status,
			currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
			hasPaymentMethod: billingSubscriptions.hasPaymentMethod,
			billingInterval: billingSubscriptions.billingInterval,
			inspectionPayer: billingSubscriptions.inspectionPayer,
		})
		.from(billingSubscriptions)
		.where(eq(billingSubscriptions.userId, userId))
	return billingSubscription
}

/**
 * Verifies and applies a web billing webhook's subscription event to billing_subscriptions and users.plan.
 */
export async function handleWebBillingWebhook(rawBody: string, signature: string | undefined): Promise<void> {
	// verify the signature before trusting any event payload. an unset secret throws a plain error, and a missing
	// signature a signature error
	const secret = Bun.env.STRIPE_WEBHOOK_SECRET
	if (!secret) {
		throw new Error("STRIPE_WEBHOOK_SECRET is not set")
	}
	if (!signature) {
		throw new WebBillingWebhookSignatureError("missing web billing signature")
	}

	// reject a signature the library rejects the same way as a missing one
	const event = await webBillingClient()
		.webhooks.constructEventAsync(rawBody, signature, secret)
		.catch((error: unknown) => {
			throw new WebBillingWebhookSignatureError(error instanceof Error ? error.message : String(error))
		})

	// every subscription lifecycle event includes the full subscription, so one handler covers create/update/delete
	if (event.type.startsWith("customer.subscription.")) {
		await applySubscriptionState(event.data.object as WebBillingSdk.Subscription)
	}
}

// the web subscription statuses that earn paid entitlements
const ENTITLED_WEB_BILLING_STATUSES = new Set(["active", "trialing", "past_due"])

/**
 * The billing_subscriptions values a web subscription maps to, or null to clear the row and revert the user to free.
 * Only a paid-up status can update. A subscription without our plan metadata also gets cleared.
 */
export function toPaidSubscription(subscription: WebSubscriptionFields): BillingProjection | null {
	// anything not paid up clears the row, reverting the user to free
	if (!ENTITLED_WEB_BILLING_STATUSES.has(subscription.status)) {
		return null
	}

	// A portal update can change all three of these fields independently of metadata.
	const price = subscriptionPrice(subscription.items?.data.map((item) => item.price?.id) ?? [])
	if (!price) {
		return null
	}

	const providerCustomerId =
		typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id
	return {
		provider: WEB_BILLING_PROVIDER,
		plan: price.plan,
		inspectionPayer: price.payer,
		status: subscription.status,
		providerCustomerId,
		providerSubscriptionId: subscription.id,
		currentPeriodEnd: subscription.current_period_end ? new Date(subscription.current_period_end * 1000) : null,
		hasPaymentMethod: Boolean(subscription.default_payment_method),
		billingInterval: price.billingInterval,
	}
}

// how long a revenue total stays fresh after its read settles
const REVENUE_FRESH_MS = 60_000

// the current reporting window's revenue: its last settled total, when that total goes stale, and the read in progress
type RevenueRead = { since: number; totalCents?: number; expiresAt: number; refresh?: Promise<number | null> }

// Keep only the current reporting window and share in-flight pagination across console requests.
let revenueRead: RevenueRead | undefined

/**
 * Total web billing revenue in cents since the given time, from balance transactions that already net fees and refunds.
 * A stale total returns at once while one shared read refreshes it in the background, so only a reporting window's
 * first read waits on the pages. Returns null if that first read finds the web billing provider unreachable.
 */
export function readWebBillingTotalRevenueCents(sinceUnixSeconds: number): Promise<number | null> {
	// a new reporting window starts with no total
	if (revenueRead?.since !== sinceUnixSeconds) {
		revenueRead = { since: sinceUnixSeconds, expiresAt: 0 }
	}
	const currentRevenueRead = revenueRead
	if (currentRevenueRead.totalCents !== undefined && currentRevenueRead.expiresAt > Date.now()) {
		return Promise.resolve(currentRevenueRead.totalCents)
	}

	// start one shared read, which keeps a total for a minute from when it settles and never keeps a failure
	currentRevenueRead.refresh ??= loadNetRevenue(sinceUnixSeconds).then((totalCents) => {
		currentRevenueRead.refresh = undefined
		if (totalCents !== null) {
			currentRevenueRead.totalCents = totalCents
			currentRevenueRead.expiresAt = Date.now() + REVENUE_FRESH_MS
		}
		return totalCents
	})

	// a stale total returns at once, and a first read waits on the shared one
	return currentRevenueRead.totalCents === undefined
		? currentRevenueRead.refresh
		: Promise.resolve(currentRevenueRead.totalCents)
}

async function loadNetRevenue(sinceUnixSeconds: number): Promise<number | null> {
	try {
		// Split elapsed seconds into disjoint ranges. The last also includes newly arrived transactions.
		const elapsed = Math.max(0, Math.floor(Date.now() / 1000) - sinceUnixSeconds)
		const client = webBillingClient()
		const windows = Array.from({ length: 4 }, (_, index) => {
			const gte = sinceUnixSeconds + Math.floor((elapsed * index) / 4)
			const lt = index === 3 ? undefined : sinceUnixSeconds + Math.floor((elapsed * (index + 1)) / 4)
			return { gte, lt }
		})

		// Keep dependent pages in order and drain sibling ranges before allowing another refresh.
		const results = await Promise.allSettled(
			windows
				.filter(({ gte, lt }) => lt === undefined || gte < lt)
				.map(async (created) => {
					// Sum a single iterator in provider order.
					let cents = 0
					for await (const transaction of client.balanceTransactions.list({ created, limit: 100 })) {
						cents += transaction.net
					}
					return cents
				}),
		)

		// Never publish a partial total.
		return results.reduce((total, result) => {
			if (result.status === "rejected") {
				throw result.reason
			}
			return total + result.value
		}, 0)
	} catch (error) {
		// a web billing read failure is not fatal to the admin view. treat failed revenue as unavailable
		console.error("web billing net revenue read failed", error)
		return null
	}
}

// apply a web subscription event to the user's billing row, and ignore a subscription without our user id
async function applySubscriptionState(subscription: WebBillingSdk.Subscription): Promise<void> {
	const userId = subscription.metadata?.userId
	if (!userId) {
		return
	}
	// The signature authenticates delivery, not ordering. Re-read the subscription while holding the owner's lock.
	await applyBillingProjection({
		userId,
		providers: [WEB_BILLING_PROVIDER],
		projection: null,
		reconcileWebSubscription: (storedSubscriptionId) =>
			reconcileWebSubscription(userId, subscription.id, storedSubscriptionId),
	})
}

// Read before taking the account lock. The projection rechecks the revision and ownership under lock.
async function reconcileWebSubscription(
	userId: string,
	subscriptionId: string,
	storedSubscriptionId?: string,
): Promise<BillingProjection | null | undefined> {
	// read the subscription as the provider holds it now, and reject one that belongs to another user
	const client = webBillingClient()
	const options = { timeout: 4000, maxNetworkRetries: 0 }
	const current = await client.subscriptions.retrieve(subscriptionId, {}, options)
	if (current.metadata.userId !== userId || current.id !== subscriptionId) {
		throw new Error("Subscription ownership mismatch")
	}

	// a paid subscription needs one configured price, and an unpaid one clears only the subscription the row stores
	const projection = toPaidSubscription(current)
	if (!projection && ENTITLED_WEB_BILLING_STATUSES.has(current.status)) {
		throw new Error("Web subscription has no unique configured price")
	}
	if (!projection) {
		return storedSubscriptionId === current.id ? null : undefined
	}

	// A new purchase can replace a canceled plan even when its cancellation event is still in transit.
	if (storedSubscriptionId && storedSubscriptionId !== current.id) {
		const previous = await client.subscriptions.retrieve(storedSubscriptionId, {}, options)
		if (ENTITLED_WEB_BILLING_STATUSES.has(previous.status)) {
			return undefined
		}
	}
	return projection
}

/**
 * Cancel a user's web subscription right away, so a closed account stops being charged.
 * Does nothing for a free user, and nothing for a store subscription, which only the store can cancel.
 */
export async function cancelUserSubscription(userId: string): Promise<void> {
	// a free user and a store subscriber have no web subscription to cancel
	const webBillingSubscription = await loadWebBillingSubscription(userId)
	if (!webBillingSubscription) {
		return
	}
	// cancel immediately instead of at the period end, because the account it belongs to is going away. a subscription
	// that an earlier close canceled is left
	const providerSubscriptions = webBillingClient().subscriptions
	const providerSubscription = await providerSubscriptions.retrieve(webBillingSubscription.providerSubscriptionId)
	if (providerSubscription.status !== "canceled") {
		await providerSubscriptions.cancel(webBillingSubscription.providerSubscriptionId)
	}
}

// a web subscriber's customer and subscription ids
type WebBillingSubscriptionRow = Pick<
	typeof billingSubscriptions.$inferSelect,
	"providerCustomerId" | "providerSubscriptionId"
>

// the user's web billing customer and subscription ids, or undefined without a web subscription
async function loadWebBillingSubscription(userId: string): Promise<WebBillingSubscriptionRow | undefined> {
	const [webBillingSubscription] = await db
		.select({
			providerCustomerId: billingSubscriptions.providerCustomerId,
			providerSubscriptionId: billingSubscriptions.providerSubscriptionId,
		})
		.from(billingSubscriptions)
		.where(and(eq(billingSubscriptions.userId, userId), eq(billingSubscriptions.provider, WEB_BILLING_PROVIDER)))
	return webBillingSubscription
}

// the metered manual-scan overage price id, added to every subscription so that overage can bill on the same invoice
function overagePriceId(): string {
	const priceId = Bun.env.STRIPE_PRICE_MANUAL_SCAN_OVERAGE?.trim()
	if (!priceId) {
		throw new Error("STRIPE_PRICE_MANUAL_SCAN_OVERAGE must be set for metered manual-scan overage")
	}
	return priceId
}
