import { matchesCheckoutOption } from "@carlnotes/contracts/plans"

// Price IDs stay on the server. Only these Doppler settings identify a plan, interval and payer.
const priceSettings = [
	{
		plan: "plus",
		payer: "platform",
		billingInterval: "monthly",
		name: "STRIPE_PRICE_PLUS_MONTHLY",
	},
	{
		plan: "plus",
		payer: "platform",
		billingInterval: "yearly",
		name: "STRIPE_PRICE_PLUS_YEARLY",
	},
	{
		plan: "premium",
		payer: "platform",
		billingInterval: "monthly",
		name: "STRIPE_PRICE_PREMIUM_MONTHLY",
	},
	{
		plan: "premium",
		payer: "platform",
		billingInterval: "yearly",
		name: "STRIPE_PRICE_PREMIUM_YEARLY",
	},
	{
		plan: "enterprise",
		payer: "platform",
		billingInterval: "monthly",
		name: "STRIPE_PRICE_ENTERPRISE_MONTHLY",
	},
	{
		plan: "enterprise",
		payer: "platform",
		billingInterval: "yearly",
		name: "STRIPE_PRICE_ENTERPRISE_YEARLY",
	},
	{
		plan: "enterprise",
		payer: "customer",
		billingInterval: "monthly",
		name: "STRIPE_PRICE_ENTERPRISE_OWN_KEY_MONTHLY",
	},
	{
		plan: "enterprise",
		payer: "customer",
		billingInterval: "yearly",
		name: "STRIPE_PRICE_ENTERPRISE_OWN_KEY_YEARLY",
	},
	{
		plan: "enterpriseGrowth",
		payer: "platform",
		billingInterval: "monthly",
		name: "STRIPE_PRICE_ENTERPRISE_GROWTH_MONTHLY",
	},
	{
		plan: "enterpriseGrowth",
		payer: "platform",
		billingInterval: "yearly",
		name: "STRIPE_PRICE_ENTERPRISE_GROWTH_YEARLY",
	},
	{
		plan: "enterpriseGrowth",
		payer: "customer",
		billingInterval: "monthly",
		name: "STRIPE_PRICE_ENTERPRISE_GROWTH_OWN_KEY_MONTHLY",
	},
	{
		plan: "enterpriseGrowth",
		payer: "customer",
		billingInterval: "yearly",
		name: "STRIPE_PRICE_ENTERPRISE_GROWTH_OWN_KEY_YEARLY",
	},
	{
		plan: "enterpriseScale",
		payer: "platform",
		billingInterval: "monthly",
		name: "STRIPE_PRICE_ENTERPRISE_SCALE_MONTHLY",
	},
	{
		plan: "enterpriseScale",
		payer: "platform",
		billingInterval: "yearly",
		name: "STRIPE_PRICE_ENTERPRISE_SCALE_YEARLY",
	},
	{
		plan: "enterpriseScale",
		payer: "customer",
		billingInterval: "monthly",
		name: "STRIPE_PRICE_ENTERPRISE_SCALE_OWN_KEY_MONTHLY",
	},
	{
		plan: "enterpriseScale",
		payer: "customer",
		billingInterval: "yearly",
		name: "STRIPE_PRICE_ENTERPRISE_SCALE_OWN_KEY_YEARLY",
	},
] as const

type PriceSetting = (typeof priceSettings)[number]
type PriceOptions = Pick<PriceSetting, "plan" | "billingInterval" | "payer">
type PriceEntry = PriceOptions & { priceId: string }
const warnedPriceSettingNames = new Set<string>()

// A missing or duplicate ID disables its option but never prevents plans from rendering.
function configuredWebBillingPrices(): PriceEntry[] {
	// resolve the configured price settings
	const rows = priceSettings.map((setting) => ({ ...setting, priceId: Bun.env[setting.name]?.trim() }))
	return rows.flatMap(({ priceId, name, plan, payer, billingInterval }) => {
		// filter out missing or conflicting prices
		if (
			!priceId ||
			priceId === Bun.env.STRIPE_PRICE_MANUAL_SCAN_OVERAGE?.trim() ||
			rows.some((row) => row.name !== name && row.priceId === priceId)
		) {
			// warn once for each invalid setting
			if (!warnedPriceSettingNames.has(name)) {
				warnedPriceSettingNames.add(name)
				console.warn(`Checkout disabled for missing or ambiguous web billing setting ${name}`)
			}
			return []
		}
		// return the usable price mapping
		return [{ priceId, plan, payer, billingInterval }]
	})
}

/** Return configured purchase options only. Price IDs stay on the server. */
export function checkoutOptions(): PriceOptions[] {
	return configuredWebBillingPrices()
		.filter(({ billingInterval }) => isCheckoutConfigured(billingInterval))
		.map(({ plan, payer, billingInterval }) => ({ plan, payer, billingInterval }))
}

/** Resolve the configured base price for checkout. An unset option is unavailable. */
export function checkoutPriceId(
	plan: PriceOptions["plan"],
	billingInterval: PriceOptions["billingInterval"],
	payer: PriceOptions["payer"],
): string | undefined {
	if (!isCheckoutConfigured(billingInterval)) {
		return undefined
	}
	return configuredWebBillingPrices().find((row) => matchesCheckoutOption(row, plan, payer, billingInterval))?.priceId
}

/** Resolve one recognized recurring price, ignoring the metered overage item. */
export function subscriptionPrice(ids: (string | undefined)[]): PriceOptions | null {
	const matches = configuredWebBillingPrices().filter((row) => ids.includes(row.priceId))
	const [match] = matches
	return matches.length === 1 && match
		? { plan: match.plan, billingInterval: match.billingInterval, payer: match.payer }
		: null
}

// Keep existing subscriptions readable even when new monthly sales are unavailable.
function isCheckoutConfigured(interval: PriceOptions["billingInterval"]): boolean {
	if (interval === "yearly" || Bun.env.STRIPE_PRICE_MANUAL_SCAN_OVERAGE?.trim()) {
		return true
	}
	// warn once about unavailable monthly checkout
	const setting = "STRIPE_PRICE_MANUAL_SCAN_OVERAGE"
	if (!warnedPriceSettingNames.has(setting)) {
		warnedPriceSettingNames.add(setting)
		console.warn("Monthly checkout disabled until the overage price is configured")
	}
	return false
}
