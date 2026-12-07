import { SUPPORT_MAILTO_HREF } from "@carlnotes/contracts/contact"
import { isPaidPlan } from "@carlnotes/contracts/enums"
import { type BillingInterval, PLAN_NAMES, PLANS, type Plan, PURCHASE_COPY } from "@carlnotes/contracts/plans"
import type { ComponentType, ReactNode } from "react"
import { toWholeDollarLabel } from "../lib/labels"
import { isUsersPlan, toPlanBadge, toPlanCardLines } from "../lib/planCards"

type Container = ComponentType<{ children: ReactNode }>
export type PlanCardElements = {
	Card: ComponentType<{ children: ReactNode; isHighlighted: boolean }>
	Badge: Container
	Title: Container
	Tagline: Container
	Price: ComponentType<{ price: string; billingNote: string }>
	Quotas: Container
	Quota: ComponentType<{ label: string; isRaised?: boolean }>
	Action: ComponentType<{ label: string; isDisabled: boolean; isOutlined: boolean; onPress: () => void }>
	// a line above the action that links an email to us, which only a plan with repositories shows
	Note?: ComponentType<{ label: string; href: string }>
}

// a plan card's price per month and the line under it that says how it bills
export type PlanPrice = { price: string; billingNote: string }

// where a paid plan is managed: the action's label and what it opens
type PlanManagementAction = { label: string; onPress: () => void }

export type PlanCardProps = {
	plan: Plan
	isYearly: boolean
	isHighlighted: boolean
	freeTopicLimit?: number | null
	signedInPlan: Plan | null
	subscribedInterval: BillingInterval | null
	isRedirecting?: boolean
	// the store's price for this plan and interval, in place of the catalog's dollars
	storePrice?: PlanPrice
	// the purchase actions. an app that offers no purchase passes neither, and a signed-in user's other plans then show
	// no action. a paid user's checkout switches the plan, and the plan management action opens where the plan is managed
	onCheckout?: (plan: Plan) => void
	planManagementAction?: PlanManagementAction
	onSignup?: () => void
}

// keep marketing copy beside the shared card instead of a second mobile price catalog
const PLAN_TAGLINES: Record<Plan, string> = {
	free: "Carl reads a little.",
	plus: "Carl reads plenty.",
	premium: "Carl reads everything. Twice.",
	enterprise: "Carl reads your code.",
}

// the note above a plan's action if the plan includes repositories, for a team that needs more of them
const MORE_REPOSITORIES_NOTE = "More repos? Let's talk."

/**
 * Composes each plan's price, quotas, badge, and available action for both apps.
 */
export function PlanCard({
	plan,
	isYearly,
	isHighlighted,
	signedInPlan,
	freeTopicLimit,
	subscribedInterval,
	isRedirecting = false,
	storePrice,
	onCheckout,
	planManagementAction,
	onSignup,
	elements: { Card, Badge, Title, Tagline, Price, Quotas, Quota, Action, Note },
}: PlanCardProps & { elements: PlanCardElements }) {
	// read the price and the lines from the existing plan catalog
	const config = PLANS[plan]
	const interval = isYearly ? "yearly" : "monthly"
	const monthlyCents = isYearly ? config.priceYearlyCents / 12 : config.priceMonthlyCents
	const isCurrentPlan = isUsersPlan(plan, signedInPlan, interval, subscribedInterval)
	const badge = toPlanBadge(isCurrentPlan, signedInPlan, isHighlighted)
	const billingNote = !isPaidPlan(plan)
		? "Free forever"
		: isYearly
			? `Billed ${toWholeDollarLabel(config.priceYearlyCents)} yearly`
			: "Billed monthly"
	const planPrice = storePrice ?? { price: toWholeDollarLabel(monthlyCents), billingNote }
	const action = toPlanAction({
		isCurrentPlan,
		signedInPlan,
		onSignup,
		planManagementAction,
		onCheckout: onCheckout && (() => onCheckout(plan)),
	})
	return (
		<Card isHighlighted={isHighlighted}>
			{badge && <Badge>{badge}</Badge>}
			<Title>{PLAN_NAMES[plan]}</Title>
			<Tagline>{PLAN_TAGLINES[plan]}</Tagline>
			<Price {...planPrice} />
			{/* the plan's own lines, in the same order and with the same yearly markers on both platforms */}
			<Quotas>
				{toPlanCardLines({ plan, isYearly, freeTopicLimit }).map(({ label, isRaised }) => (
					<Quota key={label} label={label} isRaised={isRaised} />
				))}
			</Quotas>
			{Note && config.repositoryLimit > 0 && <Note label={MORE_REPOSITORIES_NOTE} href={SUPPORT_MAILTO_HREF} />}
			{action && <Action {...action} isDisabled={isCurrentPlan || isRedirecting} />}
		</Card>
	)
}

// the card's action: sign-up for a visitor, the current plan marked, and a purchase action where the app offers one
function toPlanAction({
	isCurrentPlan,
	signedInPlan,
	onSignup,
	planManagementAction,
	onCheckout,
}: {
	isCurrentPlan: boolean
	signedInPlan: Plan | null
	onSignup?: () => void
	planManagementAction?: PlanManagementAction
	onCheckout?: () => void
}): { label: string; isOutlined: boolean; onPress: () => void } | null {
	if (!signedInPlan) {
		return { label: "Get started", isOutlined: false, onPress: () => onSignup?.() }
	}
	if (isCurrentPlan) {
		return { label: "Current plan", isOutlined: true, onPress: () => {} }
	}

	// a paying user manages billing where the plan is billed or switches it in the store, and a free user upgrades
	if (isPaidPlan(signedInPlan)) {
		if (planManagementAction) {
			return { ...planManagementAction, isOutlined: true }
		}
		return onCheckout ? { label: PURCHASE_COPY.switchPlan, isOutlined: true, onPress: onCheckout } : null
	}
	return onCheckout ? { label: PURCHASE_COPY.upgrade, isOutlined: false, onPress: onCheckout } : null
}
