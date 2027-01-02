import {
	type ActivitySectionsElements,
	type ActivitySectionsPayload,
	ActivitySections as SharedActivitySections,
} from "@carlnotes/core/components/ActivitySections"
import { cn } from "@carlnotes/nightshift/classNames"
import { AccordionSection } from "@/components/common/AccordionSection"
import { AnchorLink } from "@/components/common/AnchorLink"
import { toTooltipLine } from "@/components/common/UpdateCountBadge"
import { Accordion } from "@/components/primitives/accordion"
import { EmptyListCard, TableCard } from "@/components/table/TableCard"
import { TablePageFailedNotice } from "@/components/table/TablePageFailedNotice"
import { TopicInvitesTable } from "@/components/table/TopicInvitesTable"
import { TopicSubscriptionsTable } from "@/components/table/TopicSubscriptionsTable"
import { SECTIONS_UNDER_AVATAR_HEADER_CLASS } from "@/lib/styleClasses"

/**
 * The Activity page's loaded sections: the offers of an inspection, the topics the user follows and the topic invites
 * they sent.
 */
export function ActivitySections({
	activity,
	viewedUserId,
	isOwnView,
	onReload,
}: {
	activity: ActivitySectionsPayload
	// the user an admin reads, or undefined on the user's own page
	viewedUserId?: string
	// false for an admin reading another user's page, who sees disabled controls
	isOwnView: boolean
	onReload: () => void
}) {
	return (
		<SharedActivitySections
			activity={activity}
			viewedUserId={viewedUserId}
			isOwnView={isOwnView}
			renderSubscriptionsTable={(subscriptions) => (
				<TopicSubscriptionsTable subscriptions={subscriptions} onReloadPage={onReload} isReadOnly={!isOwnView} />
			)}
			renderInvitesTable={(invites) => (
				<TopicInvitesTable invites={invites} onReload={onReload} isReadOnly={!isOwnView} />
			)}
			elements={ACTIVITY_SECTIONS_ELEMENTS}
		/>
	)
}

// the page's accordion under the avatar header, its sections, and the empty card's sentence link
export const ACTIVITY_SECTIONS_ELEMENTS: ActivitySectionsElements = {
	Sections: ({ children }) => (
		<div className={SECTIONS_UNDER_AVATAR_HEADER_CLASS}>
			<Accordion type="multiple" defaultValue={["transfers", "subscriptions", "invites"]}>
				{children}
			</Accordion>
		</div>
	),
	Section: ({ value, title, countLabel, children }) => (
		<AccordionSection value={value} title={title} countLabel={countLabel}>
			{children}
		</AccordionSection>
	),
	EmptyCard: ({ children }) => <EmptyListCard>{children}</EmptyListCard>,
	EmptyText: ({ children }) => <>{children}</>,
	EmptyLink: ({ href, children }) => (
		<AnchorLink href={href} className="sentence-link">
			{children}
		</AnchorLink>
	),
	TransferNoticesCard: ({ children }) => <TableCard className="mb-2 py-1">{children}</TableCard>,
	TransferNoticeRow: ({ href, updateLine, openUntilLine, isLast }) => (
		<AnchorLink href={href} className={cn("group block py-3 text-sm", !isLast && "border-b")}>
			<span className="text-link group-hover:underline">{toTooltipLine(updateLine).line}</span>
			{openUntilLine && <span className="text-muted-foreground block">{openUntilLine}</span>}
		</AnchorLink>
	),
	LoadFailed: TablePageFailedNotice,
}
