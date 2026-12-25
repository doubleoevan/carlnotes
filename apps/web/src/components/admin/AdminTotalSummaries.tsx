import type { AdminTotals } from "@carlnotes/contracts/admin"
import { plans } from "@carlnotes/contracts/enums"
import { PLAN_NAMES } from "@carlnotes/contracts/plans"
import { toBytesLabel, toCentsLabel } from "@carlnotes/core/lib/labels"
import { cn } from "@carlnotes/nightshift/classNames"
import { HIGHLIGHTED_CARD_CLASS } from "@/lib/styleClasses"

/**
 * Renders the platform totals: user counts per plan, the team count, storage, this month's cost, net revenue,
 * contribution, and the blocked users.
 */
export function AdminTotalSummaries({
	totals,
	planCounts,
	teamCount,
	adminBlockedUserCount,
	isShowingAdminBlockedUsers,
	onToggleAdminBlockedUsers,
}: {
	totals: AdminTotals
	planCounts: number[]
	teamCount: number
	adminBlockedUserCount: number
	isShowingAdminBlockedUsers: boolean
	onToggleAdminBlockedUsers: () => void
}) {
	return (
		<div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-7">
			<PlanCountCard label="Users" planCounts={planCounts} />
			<TotalCard label="Teams" total={String(teamCount)} />
			<TotalCard label="Storage" total={toBytesLabel(totals.attributedBytes)} />
			<TotalCard label="Cost this month" total={toCentsLabel(totals.monthVariableCostCents)} />
			{/* the web billing provider's revenue alone. a store's revenue is read in RevenueCat's dashboard */}
			<TotalCard label="Net web revenue" total={toCentsLabel(totals.netRevenueCents)} />
			<TotalCard label="Contribution" total={toCentsLabel(totals.contributionCents)} />
			<AdminBlockedUsersCard
				adminBlockedUserCount={adminBlockedUserCount}
				isPressed={isShowingAdminBlockedUsers}
				onToggle={onToggleAdminBlockedUsers}
			/>
		</div>
	)
}

// a card counting something per plan, one row per plan in order
function PlanCountCard({ label, planCounts }: { label: string; planCounts: number[] }) {
	return (
		<div className="bg-card rounded-lg border p-3 shadow-raised">
			<div className="text-muted-foreground text-xs">{label}</div>
			<div className="mt-1 space-y-0.5 text-sm">
				{plans.map((plan, index) => (
					<div key={plan} className="flex justify-between gap-2">
						<span>{PLAN_NAMES[plan]}</span>
						<span className="font-semibold">{planCounts[index] ?? 0}</span>
					</div>
				))}
			</div>
		</div>
	)
}

// the count of users under an admin block, a toggle that filters the users table to them
function AdminBlockedUsersCard({
	adminBlockedUserCount,
	isPressed,
	onToggle,
}: {
	adminBlockedUserCount: number
	isPressed: boolean
	onToggle: () => void
}) {
	return (
		<button
			type="button"
			onClick={onToggle}
			aria-pressed={isPressed}
			className={cn(
				"bg-card flex flex-col rounded-lg border p-3 text-left shadow-raised",
				isPressed ? HIGHLIGHTED_CARD_CLASS : "hover:border-primary/50",
			)}
		>
			<div className="text-muted-foreground text-xs">Blocks</div>
			<div className="mt-1 font-semibold">{adminBlockedUserCount}</div>
		</button>
	)
}

// a card with one total and its label
function TotalCard({ label, total }: { label: string; total: string }) {
	return (
		<div className="bg-card rounded-lg border p-3 shadow-raised">
			<div className="text-muted-foreground text-xs">{label}</div>
			<div className="mt-1 font-semibold">{total}</div>
		</div>
	)
}
