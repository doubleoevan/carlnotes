import { DAILY_TOPICS_USED_LABEL } from "@carlnotes/contracts/scanFailure"
import { isInspectionTopic, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { INSPECTION_CLIPBOARD_COPY, toClipboardWorkspaces } from "@carlnotes/core/lib/inspectionRepositoryLine"
import { toTopicInspectionScheduleLabel } from "@carlnotes/core/lib/inspectionScheduleField"
import { toAgeLabel, toDollarLabel, toDurationLabel } from "@carlnotes/core/lib/labels"
import { toDeviceScheduleLabel } from "@carlnotes/core/lib/topicSchedule"
import type { ReactNode } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"
import {
	INFO_CARD_CLASS,
	INFO_CARD_SECTIONS_CLASS,
	INFO_SECTION_PAIR_CLASS,
	INFO_SECTION_PAIR_END_CLASS,
} from "@/lib/styleClasses"
import { CollapsibleSection } from "./CollapsibleSection"
import { TopicInfo, TopicVisibility, TopicVisibilityCostRow } from "./TopicInfo"
import { TopicInfoSection as InfoSection } from "./TopicInfoSection"
import { TopicSourcesSection } from "./TopicSourcesSection"

/**
 * The topic page's settings card, with the frequency, max findings, visibility, sources, monthly cost, and podcast. An
 * inspection Topic's page shows its Clipboard card instead, which holds the Topic roast card's owner and counts too.
 */
export function TopicSettingsCard({
	topic,
	personalSources,
	onMakeTopicPublic,
}: {
	topic: TopicResponse
	personalSources?: ReactNode
	onMakeTopicPublic?: () => void
}) {
	if (isInspectionTopic(topic)) {
		return (
			<InspectionClipboardCard
				topic={topic}
				inspectionKind={topic.inspectionKind}
				onMakeTopicPublic={onMakeTopicPublic}
			/>
		)
	}

	// how long the last scan took, shown under the last scan age
	const lastScanDuration = toDurationLabel(topic.lastScanDurationMs)
	return (
		<CollapsibleSection value="blend" title={toTopicKindDefinition(topic).settingsTitle} hasStackedClosedDivider>
			<div className={INFO_CARD_CLASS}>
				<div className={INFO_CARD_SECTIONS_CLASS}>
					{/* the frequency, its time and (weekly only) day, the last scan age, and how long that scan took */}
					<InfoSection label="Frequency">
						{/* the schedule in the browser's time zone, which the server's markup can't know */}
						<span suppressHydrationWarning>{toDeviceScheduleLabel(topic)}</span>
						{topic.isDailyFrequencyPaused && <PausedFrequencyNote />}
						{/* the age is relative to now, so the server's markup can differ */}
						<div className="text-muted-foreground mt-0.5 text-xs" suppressHydrationWarning>
							last scan {topic.lastScanAt ? toAgeLabel(topic.lastScanAt) : "never"}
						</div>
						{lastScanDuration && <div className="text-muted-foreground text-xs">{lastScanDuration} taken</div>}
					</InfoSection>

					{/* the max findings on the left and the visibility on the right, in one row */}
					<div className={INFO_SECTION_PAIR_CLASS}>
						<InfoSection label="Max findings" className="py-0">{`Carl's top ${topic.maxTopicFindings}`}</InfoSection>
						<InfoSection label="Visibility" className={INFO_SECTION_PAIR_END_CLASS}>
							<TopicVisibility visibility={topic.visibility} />
						</InfoSection>
					</div>

					{/* where Carl looks */}
					<TopicSourcesSection sources={topic.sources} topic={topic} personalSources={personalSources} isCard />

					{/* the month's cost on the left for the owner or an admin,
					    and whether the podcast is on at the right, in one row */}
					{(topic.monthCostDollars !== null || topic.podcast) && (
						<div className={INFO_SECTION_PAIR_CLASS}>
							{topic.monthCostDollars !== null && (
								<InfoSection label="Cost this month" className="py-0">
									{toDollarLabel(topic.monthCostDollars)}
								</InfoSection>
							)}
							{topic.podcast && (
								<InfoSection label="Podcast" className={INFO_SECTION_PAIR_END_CLASS}>
									{topic.podcast.isEnabled ? "On" : "Off"}
								</InfoSection>
							)}
						</div>
					)}
				</div>
			</div>
		</CollapsibleSection>
	)
}

// an inspection Topic's Clipboard card, in place of the Topic roast and Artisanal Blend cards, with dashed lines between
// its sections: the owner with the share button, how often an Inspection starts on its own, the workspaces each one
// reads out of the repository's, then the visibility and the month's cost for the owner or an admin. it has no max
// findings, no Sources, no podcast switch, because its podcast is always on, and no team or follower counts
function InspectionClipboardCard({
	topic,
	inspectionKind,
	onMakeTopicPublic,
}: {
	topic: TopicResponse
	inspectionKind: NonNullable<TopicResponse["inspectionKind"]>
	onMakeTopicPublic?: () => void
}) {
	// the schedule's line, and the workspaces section, which an api older than the field leaves out
	const scheduleLabel = toTopicInspectionScheduleLabel(topic, inspectionKind)
	const workspaces = toClipboardWorkspaces(topic.inspectionRepository)
	const clipboard = (
		<>
			{/* the schedule in the browser's time zone, which the server's markup can't know */}
			{scheduleLabel && (
				<InfoSection label="Schedule">
					<span suppressHydrationWarning>{scheduleLabel}</span>
				</InfoSection>
			)}
			{workspaces && (
				<InfoSection label={workspaces.label}>
					{workspaces.paths.length > 0 ? (
						<ul className="flex flex-col gap-1">
							{workspaces.paths.map((path) => (
								<li key={path} className="font-mono break-all">
									{path}
								</li>
							))}
						</ul>
					) : (
						INSPECTION_CLIPBOARD_COPY.wholeRepositoryLine
					)}
				</InfoSection>
			)}
			<TopicVisibilityCostRow topic={topic} />
		</>
	)
	return (
		<CollapsibleSection
			value="clipboard"
			title={INSPECTION_CLIPBOARD_COPY.title}
			className="min-w-0"
			hasStackedClosedDivider
		>
			<div className={INFO_CARD_CLASS}>
				<TopicInfo topic={topic} isCard onMakeTopicPublic={onMakeTopicPublic} clipboard={clipboard} />
			</div>
		</CollapsibleSection>
	)
}

// shows that the frequency beside it is paused because the plan is past its limit, with a call to action to upgrade
function PausedFrequencyNote() {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<AnchorLink href="/plans" className="sentence-link ml-1.5 text-xs">
					not brewing
				</AnchorLink>
			</TooltipTrigger>
			<TooltipContent side="bottom">{DAILY_TOPICS_USED_LABEL}</TooltipContent>
		</Tooltip>
	)
}
