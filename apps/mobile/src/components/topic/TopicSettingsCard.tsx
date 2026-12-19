import { DAILY_TOPICS_USED_LABEL } from "@carlnotes/contracts/scanFailure"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { MAX_TOPIC_SOURCES } from "@carlnotes/contracts/topics"
import { INSPECTION_CLIPBOARD_COPY, toClipboardWorkspaces } from "@carlnotes/core/lib/inspectionRepositoryLine"
import { toInspectionScheduleLabel } from "@carlnotes/core/lib/inspectionScheduleField"
import { isInspectionTopic } from "@carlnotes/core/lib/inspectionTopicPage"
import { toAgeLabel, toDollarLabel, toDurationLabel, toScheduleLabel } from "@carlnotes/core/lib/labels"
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
import type { ReactNode } from "react"
import { View } from "react-native"
import { PlansLink } from "@/components/account/PlansLink"
import { Text } from "@/components/primitives/text"
import { INFO_CARD_CLASS } from "@/sectionClasses"
import { CollapsibleSection } from "./CollapsibleSection"
import { TopicInfoContent, TopicVisibility, TopicVisibilityCostRow } from "./TopicInfo"
import { TopicInfoSection as InfoSection } from "./TopicInfoSection"
import { TopicPersonalSourcesSection } from "./TopicPersonalSourcesSection"
import { TopicSources } from "./TopicSources"

/**
 * Matches the web's Artisanal Blend card using the delivered settings. An inspection Topic's page shows its Clipboard
 * card instead, which holds the Topic roast card's owner too.
 */
export function TopicSettingsCard({ topic, personalSources }: { topic: TopicResponse; personalSources?: ReactNode }) {
	// the paused frequency's plans link where the store sells the user a plan
	const { canPurchase } = usePurchaseOffers()
	if (isInspectionTopic(topic)) {
		return <InspectionClipboardCard topic={topic} inspectionKind={topic.inspectionKind} />
	}
	const hasFooter = topic.monthCostDollars !== null || Boolean(topic.podcast)
	const personalSourcesClassName = hasFooter ? undefined : "border-b border-dashed border-separator-strong"
	return (
		<CollapsibleSection title="Artisanal Blend" hasClosedDivider>
			<View className={INFO_CARD_CLASS}>
				<InfoSection label="Frequency" isFirst>
					<Text className="text-sm">
						{toScheduleLabel(topic.frequency, topic.scheduledTime, topic.scheduledDayOfWeek)}
					</Text>
					{/* paused daily frequency */}
					{topic.isDailyFrequencyPaused ? (
						<Text className="text-xs text-muted-foreground">
							{canPurchase ? <PlansLink label="not brewing" className="text-xs" /> : "not brewing"}
							{`. ${DAILY_TOPICS_USED_LABEL}`}
						</Text>
					) : null}
					<Text className="text-xs text-muted-foreground">
						last scan {topic.lastScanAt ? toAgeLabel(topic.lastScanAt) : "never"}
					</Text>
					{toDurationLabel(topic.lastScanDurationMs) ? (
						<Text className="text-xs text-muted-foreground">{toDurationLabel(topic.lastScanDurationMs)} taken</Text>
					) : null}
				</InfoSection>
				<View className="flex-row justify-between gap-3 border-t border-dashed border-separator-strong">
					<InfoSection label="Max findings">
						<Text className="text-sm">{`Carl's top ${topic.maxTopicFindings}`}</Text>
					</InfoSection>
					<InfoSection label="Visibility">
						<TopicVisibility visibility={topic.visibility} />
					</InfoSection>
				</View>
				<View className="border-t border-dashed border-separator-strong">
					<InfoSection label={`Sources · ${topic.sources.length} of ${MAX_TOPIC_SOURCES}`}>
						<TopicSources sources={topic.sources} />
					</InfoSection>
				</View>
				{personalSources ?? <TopicPersonalSourcesSection topic={topic} className={personalSourcesClassName} />}
				{hasFooter && <TopicSettingsFooter topic={topic} />}
			</View>
		</CollapsibleSection>
	)
}

// an inspection Topic's Clipboard card, as on the web, in place of the Topic roast and Artisanal Blend cards, with
// dashed lines between its sections: the owner with the share button, how often an Inspection starts on its own, the
// workspaces each one reads out of the repository's, then the visibility and the month's cost for the owner or an
// admin. it has no max findings, no Sources, no podcast switch, because its podcast is always on, and no team or
// follower counts
function InspectionClipboardCard({
	topic,
	inspectionKind,
}: {
	topic: TopicResponse
	inspectionKind: NonNullable<TopicResponse["inspectionKind"]>
}) {
	// the schedule's line, and the workspaces section, which an api older than the field leaves out
	const scheduleLabel = toInspectionScheduleLabel({
		frequency: topic.inspectionRepository?.frequency,
		inspectionKind,
		scheduledTime: topic.scheduledTime,
		scheduledDayOfWeek: topic.scheduledDayOfWeek,
		scheduledWeekOfMonth: topic.inspectionRepository?.scheduledWeekOfMonth,
	})
	const workspaces = toClipboardWorkspaces(topic.inspectionRepository)
	// the sections as a keyed list, because the dashed lines go between the items of a list and not a fragment's
	const clipboard = [
		scheduleLabel && (
			<InfoSection key="schedule" label="Schedule">
				<Text className="text-sm">{scheduleLabel}</Text>
			</InfoSection>
		),
		workspaces && (
			<InfoSection key="workspaces" label={workspaces.label}>
				{workspaces.paths.length > 0 ? (
					workspaces.paths.map((path) => (
						<Text key={path} className="font-mono text-sm">
							{path}
						</Text>
					))
				) : (
					<Text className="text-sm">{INSPECTION_CLIPBOARD_COPY.wholeRepositoryLine}</Text>
				)}
			</InfoSection>
		),
		<TopicVisibilityCostRow key="visibility" topic={topic} />,
	]
	return (
		<CollapsibleSection title={INSPECTION_CLIPBOARD_COPY.title} hasClosedDivider>
			<View className={INFO_CARD_CLASS}>
				<TopicInfoContent topic={topic} isCard clipboard={clipboard} />
			</View>
		</CollapsibleSection>
	)
}

// keep the existing cost and podcast footer independent of Personal sources visibility
function TopicSettingsFooter({ topic }: { topic: TopicResponse }) {
	return (
		<View className="flex-row justify-between gap-3 border-t border-dashed border-separator-strong">
			{topic.monthCostDollars !== null ? (
				<InfoSection label="Cost this month">
					<Text className="text-sm">{toDollarLabel(topic.monthCostDollars)}</Text>
				</InfoSection>
			) : null}
			{topic.podcast ? (
				<InfoSection label="Podcast">
					<Text className="text-right text-sm">{topic.podcast.isEnabled ? "On" : "Off"}</Text>
				</InfoSection>
			) : null}
		</View>
	)
}
