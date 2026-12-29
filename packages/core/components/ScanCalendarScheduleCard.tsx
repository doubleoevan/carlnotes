// the Scan Calendar's schedule card beside the month: its heading with the counts of Scans and Inspections left and
// the month's estimate across from them, and the Topic a press loaded: its search result row, its schedule with the
// pause, and its next slot with the skip
import type { ProfileIdentity } from "@carlnotes/contracts/profiles"
import {
	type ScanCalendarResponse,
	type ScanCalendarTopic,
	toScanCalendarEntryKind,
} from "@carlnotes/contracts/scanCalendar"
import { toScanCalendarScheduleSentence } from "@carlnotes/contracts/scheduleLabels"
import { toDeviceTimeZoneSchedule } from "@carlnotes/contracts/scheduleSaves"
import { cn } from "@carlnotes/nightshift/classNames"
import { typeRoles } from "@carlnotes/nightshift/typography"
import type { ComponentType, ReactNode } from "react"
import type { ScanCalendarActions } from "../hooks/useScanCalendarActions"
import {
	SCAN_CALENDAR_OPEN_SCAN_NOTE_LABEL,
	SCAN_CALENDAR_SCHEDULE_CARD_HEADING,
	SCAN_CALENDAR_SCHEDULE_CARD_HINT,
	toMonthEstimateLabel,
	toPausedText,
	toRemainingCountTexts,
} from "../lib/scanCalendarCopy"
import type { ScanCalendarScheduleDraft } from "../lib/scanCalendarScheduleDraft"
import type { SchedulePauseProps, ScheduleTimeZoneLineProps } from "../lib/topicSchedule"
import type { ScanCalendarElements } from "./ScanCalendar"
import { ScanCalendarEstimate } from "./ScanCalendarEstimate"
import { ScanCalendarScheduledSlotFields } from "./ScanCalendarScheduledSlotFields"
import { ScanCalendarScheduleForm } from "./ScanCalendarScheduleForm"

// each app's elements: a group, a line of text, a button, the Topic's search result row with its note button, a line's
// trailing text and the row's trailing action, the Topic edit's schedule fields or an inspection Topic's schedule
// field, a labeled select and switch, and a user's avatar and username linked to their profile
export type ScanCalendarScheduleElements = {
	Group: ComponentType<{ className?: string; children: ReactNode }>
	Text: ComponentType<{ className?: string; children: ReactNode }>
	Button: ComponentType<{
		children: string
		variant: "default" | "outline" | "ghost"
		onPress: () => void
		isDisabled?: boolean
	}>
	TopicRow: ComponentType<{ topic: ScanCalendarTopic; titleAside?: ReactNode; action?: ReactNode }>
	ScheduleFields: ComponentType<
		SchedulePauseProps & {
			topic: ScanCalendarTopic
			draft: ScanCalendarScheduleDraft
			onDraftChange: (draft: ScanCalendarScheduleDraft) => void
			timeZoneLine: ScheduleTimeZoneLineProps
		}
	>
	Select: ComponentType<{
		label: string
		value: string
		options: { value: string; label: string }[]
		isDisabled?: boolean
		onChange: (value: string) => void
	}>
	Switch: ComponentType<{ label: string; isChecked: boolean; onChange: (isChecked: boolean) => void }>
	UserLink: ComponentType<{ user: ProfileIdentity }>
}

// the card, which fills the row beside the month and drops under it once the row is too narrow for both
const SCHEDULE_CARD_CLASS =
	"border-border bg-card flex min-w-64 flex-1 basis-64 flex-col gap-2 rounded-lg border p-3 shadow-raised"

/**
 * Shows the schedule card's heading with the counts and the estimate once the calendar is read, and the Topic a press
 * loaded: its row, then its form and its next slot for a user who may edit it, or its schedule's sentence. With no
 * Topic loaded, the card beside the month says what a press does, and the short card on a phone shows no hint.
 */
export function ScanCalendarScheduleCard({
	scanCalendar,
	actions,
	isPhone,
	now = new Date(),
	elements,
}: {
	scanCalendar: ScanCalendarResponse | null
	actions: ScanCalendarActions
	isPhone: boolean
	now?: Date
	elements: ScanCalendarElements
}) {
	const { Group, Text } = elements
	const { TopicRow, Button } = elements.Schedule
	const { scheduleTopic, pressedEntry, scheduledSlotEntry } = actions

	// the title's end: the Topic's estimate for its payer
	const topicEstimate = scanCalendar?.estimate?.topics.find(({ topicId }) => topicId === scheduleTopic?.id)
	const titleAside = topicEstimate && (
		<Text className="text-muted-foreground text-sm">{toMonthEstimateLabel(topicEstimate.monthEstimateCents)}</Text>
	)

	// the row's end: a past Scan's note
	const isPastEntry = pressedEntry?.state === "succeeded" || pressedEntry?.state === "failed"
	const rowAction =
		scheduleTopic && pressedEntry?.scanId && isPastEntry ? (
			<Button variant="outline" onPress={() => actions.openScanNote({ entry: pressedEntry, topic: scheduleTopic })}>
				{SCAN_CALENDAR_OPEN_SCAN_NOTE_LABEL}
			</Button>
		) : null

	// the hint waits for an entry to press
	const isScheduleCardHintShown = !isPhone && !scheduleTopic && scanCalendar !== null && scanCalendar.entries.length > 0
	return (
		<Group className={SCHEDULE_CARD_CLASS}>
			{/* the heading and the counts, with the estimate across from them and a dashed line under them once a Topic is loaded */}
			<Group
				className={cn(
					"flex flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1",
					scheduleTopic && "border-separator-strong border-b border-dashed pb-2",
				)}
			>
				<Group className="flex flex-row flex-wrap items-baseline gap-x-2">
					<Text className={`text-foreground ${typeRoles.sectionHeading.className}`}>
						{SCAN_CALENDAR_SCHEDULE_CARD_HEADING}
					</Text>
					{scanCalendar &&
						toRemainingCountTexts(
							scanCalendar.scansLeftCount,
							scanCalendar.inspectionsLeftCount,
							scanCalendar.skillsLeftCount,
						).map((countText) => (
							<Text key={countText} className="text-muted-foreground text-sm">
								{`· ${countText}`}
							</Text>
						))}
				</Group>
				{scanCalendar && (
					<ScanCalendarEstimate
						estimate={scanCalendar.estimate}
						topics={scanCalendar.topics}
						elements={elements.Estimate}
					/>
				)}
			</Group>

			{/* what a press on the calendar does */}
			{isScheduleCardHintShown && (
				<Text className="text-muted-foreground text-sm">{SCAN_CALENDAR_SCHEDULE_CARD_HINT}</Text>
			)}

			{/* the loaded Topic's row, then what its user may change or read */}
			{scheduleTopic && (
				<>
					<TopicRow topic={scheduleTopic} titleAside={titleAside} action={rowAction} />
					<LoadedTopicSchedule
						topic={scheduleTopic}
						scanCalendar={scanCalendar}
						scheduledSlotEntry={scheduledSlotEntry}
						actions={actions}
						now={now}
						elements={elements}
					/>
				</>
			)}
		</Group>
	)
}

// an editor's form, the pause's line, and the next slot's section, fresh for each saved version, or the sentence alone
// for a follower and a Topic with no slots
function LoadedTopicSchedule({
	topic,
	scanCalendar,
	scheduledSlotEntry,
	actions,
	now,
	elements,
}: {
	topic: ScanCalendarTopic
	scanCalendar: ScanCalendarResponse | null
	scheduledSlotEntry: ScanCalendarActions["scheduledSlotEntry"]
	actions: ScanCalendarActions
	now: Date
	elements: ScanCalendarElements
}) {
	const { Text } = elements
	const kind = toScanCalendarEntryKind(topic)

	// a follower reads the sentence
	if (!topic.canEdit) {
		const schedule = { schedule: topic, frequency: topic.slotFrequency, deviceTimeZone: actions.deviceTimeZone, now }
		return (
			<Text className="text-muted-foreground text-sm">
				{toScanCalendarScheduleSentence(toDeviceTimeZoneSchedule(schedule))}
			</Text>
		)
	}
	const scheduledSlotEntryAndTopic = scheduledSlotEntry && { entry: scheduledSlotEntry, topic }
	return (
		<>
			<ScanCalendarScheduleForm
				key={`${topic.id}:${topic.scheduleVersion}`}
				topic={topic}
				deviceTimeZone={actions.deviceTimeZone}
				now={now}
				onSave={(draft) => actions.saveScheduleCardFields(topic, draft)}
				elements={elements.Schedule}
			/>

			{/* a paused schedule has no slot, and a running one shows its next */}
			{topic.isSchedulePaused && <Text className="text-muted-foreground text-sm">{toPausedText(kind)}</Text>}
			{scheduledSlotEntryAndTopic && !topic.isSchedulePaused && (
				<ScanCalendarScheduledSlotFields
					key={`${scheduledSlotEntry.id}:${scheduledSlotEntry.startsAt}:${scheduledSlotEntry.state}`}
					{...scheduledSlotEntryAndTopic}
					entries={scanCalendar?.entries ?? []}
					now={now}
					onMove={(movedTo) => void actions.moveOne(scheduledSlotEntryAndTopic, movedTo)}
					onSkip={() => actions.skipEntry(scheduledSlotEntryAndTopic)}
					onPutBack={() => actions.putBackEntry(scheduledSlotEntryAndTopic)}
					elements={elements.Schedule}
				/>
			)}
		</>
	)
}
