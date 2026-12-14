// the billing test fixtures that the billing and billing route tests share: the configured plan prices and a
// subscription with the given prices
import type { toPaidSubscription } from "./billing"

// the configured plan prices and the overage price these tests read
export const PLAN_PRICE_IDS = {
	STRIPE_PRICE_PLUS_MONTHLY: "price_plus_monthly",
	STRIPE_PRICE_PLUS_YEARLY: "price_plus_yearly",
	STRIPE_PRICE_PREMIUM_MONTHLY: "price_premium_monthly",
	STRIPE_PRICE_ENTERPRISE_MONTHLY: "price_enterprise_monthly",
	STRIPE_PRICE_ENTERPRISE_YEARLY: "price_enterprise_yearly",
	STRIPE_PRICE_MANUAL_SCAN_OVERAGE: "price_overage",
}

/**
 * Configures the plan prices for one test.
 */
export function configurePlanPrices(): void {
	Object.assign(Bun.env, PLAN_PRICE_IDS)
}

/**
 * Returns a subscription's fields with the given price ids and the plan that checkout saved.
 */
export function toSubscriptionWithPrices(
	priceIds: string[],
	metadataPlan: string,
): Parameters<typeof toPaidSubscription>[0] {
	return {
		id: "sub_1",
		status: "active",
		customer: "cus_1",
		metadata: { userId: "user-1", plan: metadataPlan, interval: "monthly" },
		items: { data: priceIds.map((priceId) => ({ price: { id: priceId, recurring: { interval: "month" } } })) },
	}
}
