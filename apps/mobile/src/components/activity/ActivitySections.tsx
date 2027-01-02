import {
	type ActivitySectionsElements,
	type ActivitySectionsPayload,
	ActivitySections as SharedActivitySections,
} from "@carlnotes/core/components/ActivitySections"
import { cn } from "@carlnotes/nightshift/classNames"
import type { Href } from "expo-router"
import { View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { LoadFailedNotice } from "@/components/common/LoadFailedNotice"
import { Text } from "@/components/primitives/text"
import { EmptyListCard, TableCard } from "@/components/table/TableCard"
import { TopicInvitesTable } from "@/components/table/TopicInvitesTable"
import { TopicSubscriptionsTable } from "@/components/table/TopicSubscriptionsTable"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"

/**
 * Renders the web's Activity sections: the offers of an inspection, the topics the user follows and the topic invites
 * they sent.
 */
export function ActivitySections({ activity, onReload }: { activity: ActivitySectionsPayload; onReload: () => void }) {
	return (
		<SharedActivitySections
			activity={activity}
			isOwnView
			renderSubscriptionsTable={(subscriptions) => (
				<TopicSubscriptionsTable subscriptions={subscriptions} onReloadPage={onReload} />
			)}
			renderInvitesTable={(invites) => <TopicInvitesTable invites={invites} onReload={onReload} />}
			elements={ACTIVITY_SECTIONS_ELEMENTS}
		/>
	)
}

// open collapsible sections, and the empty card's sentence with its link at the start
const ACTIVITY_SECTIONS_ELEMENTS: ActivitySectionsElements = {
	Sections: ({ children }) => <>{children}</>,
	Section: ({ title, countLabel, children }) => (
		<CollapsibleSection title={title} countLabel={countLabel}>
			{children}
		</CollapsibleSection>
	),
	EmptyCard: ({ children }) => (
		<EmptyListCard>
			<View className="flex-row flex-wrap items-center">{children}</View>
		</EmptyListCard>
	),
	EmptyText: ({ children }) => <Text className="text-sm text-muted-foreground">{children}</Text>,
	EmptyLink: ({ href, children }) => (
		<AnchorLink href={href} accessibilityLabel={children}>
			<Text className="text-sm text-link">{children}</Text>
		</AnchorLink>
	),
	TransferNoticesCard: ({ children }) => <TableCard>{children}</TableCard>,
	TransferNoticeRow: ({ href, updateLine, openUntilLine, isLast }) => (
		<AnchorLink
			href={href as Href}
			accessibilityLabel={[updateLine.parts.map(({ text }) => text).join(""), openUntilLine].filter(Boolean).join(". ")}
			className={cn("min-h-12 px-4 py-3", !isLast && "border-b border-separator")}
		>
			<Text className="text-sm text-link">
				{updateLine.parts.map(({ key, text, isLabel }) => (
					<Text key={key} className={cn("text-sm text-link", isLabel && "font-semibold")}>
						{text}
					</Text>
				))}
			</Text>
			{openUntilLine ? <Text className="text-sm text-muted-foreground">{openUntilLine}</Text> : null}
		</AnchorLink>
	),
	LoadFailed: LoadFailedNotice,
}
