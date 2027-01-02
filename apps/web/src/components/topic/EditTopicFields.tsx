import {
	DAY_OF_WEEK_OPTIONS,
	FREQUENCY_OPTIONS,
	isPlanLimitedFrequency,
	SCHEDULED_DAY_LABEL,
	SCHEDULED_WEEK_LABEL,
	type SchedulePauseProps,
	type ScheduleTimeZoneLineProps,
	toDailyTopicQuotaDescription,
	toDailyTopicQuotaLabel,
	toScheduledDayFields,
	toScheduleTimeZoneLine,
	WEEK_OF_MONTH_OPTIONS,
} from "@carlnotes/core/lib/topicSchedule"

export { hasDailySlotLeft } from "@carlnotes/core/lib/topicSchedule"

import type { DayOfWeek, Frequency, WeekOfMonth } from "@carlnotes/contracts/enums"
import { skillLanguageOptions } from "@carlnotes/contracts/packageSkills"
import { ADMIN_QUOTA } from "@carlnotes/contracts/plans"
import { toFrequencyLabel } from "@carlnotes/contracts/scheduleLabels"
import { MAX_TOPIC_SOURCES } from "@carlnotes/contracts/topics"
import type { TopicFields } from "@carlnotes/core/hooks/useTopicFields"
import type { TopicTeamField } from "@carlnotes/core/hooks/useTopicTeamChoice"
import { MISSING_FIELD_NOTES } from "@carlnotes/core/lib/saveTopic"
import { cn } from "@carlnotes/nightshift/classNames"
import { useNavigate } from "@tanstack/react-router"
import { Coffee, X } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { FieldLabel } from "@/components/common/FieldLabel"
import { InviteEditor } from "@/components/invite/InviteEditor"
import { Button } from "@/components/primitives/button"
import { Input } from "@/components/primitives/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"
import { FULL_SOURCES_NOTE } from "./AddSourceButtons"
import { ScanQuotaLink } from "./ScanQuotaLink"
import { TimePicker } from "./TimePicker"
import { TopicTeamSelect } from "./TopicTeamSelect"

// the frequency select unless code sets the frequency, the scheduled-time picker, the week select for a monthly scan,
// the day select for a weekly, biweekly or monthly scan, and the time zone line if the schedule's time zone is not the
// device's
export function ScheduleFields({
	frequency,
	isFrequencyFixed = false,
	onFrequencyChange,
	hasDailySlot,
	dailyTopicsRemaining,
	dailyTopicLimit,
	scheduledTime,
	onScheduledTimeChange,
	scheduledDayOfWeek,
	onScheduledDayOfWeekChange,
	scheduledWeekOfMonth,
	onScheduledWeekOfMonthChange,
	timeZoneLine,
	shouldShowQuota = true,
	isPaused,
	pauseSwitch,
}: SchedulePauseProps & {
	frequency: Frequency
	isFrequencyFixed?: boolean
	onFrequencyChange: (frequency: Frequency) => void
	hasDailySlot: boolean
	dailyTopicsRemaining: number | undefined
	dailyTopicLimit: number | undefined
	scheduledTime: string
	onScheduledTimeChange: (scheduledTime: string) => void
	scheduledDayOfWeek: DayOfWeek
	onScheduledDayOfWeekChange: (dayOfWeek: DayOfWeek) => void
	scheduledWeekOfMonth: WeekOfMonth
	onScheduledWeekOfMonthChange: (weekOfMonth: WeekOfMonth) => void
	timeZoneLine?: ScheduleTimeZoneLineProps
	shouldShowQuota?: boolean
}) {
	// the navigate that opens the plans page on a pick of a plan-limited frequency, the id that ties the label to the
	// select, and whether the frequency list is open
	const navigate = useNavigate()
	const frequencySelectId = useId()
	const [isFrequencyListOpen, setIsFrequencyListOpen] = useState(false)

	// a plan-limited frequency picked from the open list opens the plans page instead of being picked. a typeahead on
	// the closed trigger also reports a plan-limited frequency, and that keeps the current frequency
	const handleFrequencyChange = (value: string): void => {
		const pickedFrequency = value as Frequency
		if (!isPlanLimitedFrequency({ frequency: pickedFrequency, hasDailySlot })) {
			onFrequencyChange(pickedFrequency)
			return
		}
		if (isFrequencyListOpen) {
			void navigate({ to: "/plans" })
		}
	}

	// the day fields the frequency shows, and the day select, which a weekly and a monthly scan both show
	const scheduledDayFields = toScheduledDayFields(frequency)
	const dayOfWeekSelect = (
		<Select value={scheduledDayOfWeek} onValueChange={(day) => onScheduledDayOfWeekChange(day as DayOfWeek)}>
			<SelectTrigger className="w-32" aria-label={SCHEDULED_DAY_LABEL}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{DAY_OF_WEEK_OPTIONS.map((dayOption) => (
					<SelectItem key={dayOption.value} value={dayOption.value}>
						{dayOption.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	)

	return (
		<div>
			{/* how many daily slots the plan has left, so the user sees their limit before they select a frequency */}
			<div className="flex items-baseline gap-2">
				{isFrequencyFixed ? (
					<FieldLabel>Schedule</FieldLabel>
				) : (
					<FieldLabel htmlFor={frequencySelectId}>Frequency</FieldLabel>
				)}
				{shouldShowQuota && !isFrequencyFixed && (
					<DailyTopicQuotaLink dailyTopicsRemaining={dailyTopicsRemaining} dailyTopicLimit={dailyTopicLimit} />
				)}
			</div>
			<ScheduleSelectsRow isPaused={isPaused} pauseSwitch={pauseSwitch}>
				{!isFrequencyFixed && (
					<Select
						value={frequency}
						onValueChange={handleFrequencyChange}
						open={isFrequencyListOpen}
						onOpenChange={setIsFrequencyListOpen}
					>
						{/* wide enough for "Every 2 weeks" */}
						<SelectTrigger id={frequencySelectId} className="w-36">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{FREQUENCY_OPTIONS.map((frequencyOption) => (
								<FrequencyOption key={frequencyOption} frequency={frequencyOption} hasDailySlot={hasDailySlot} />
							))}
						</SelectContent>
					</Select>
				)}
				<TimePicker scheduledTime={scheduledTime} onChange={onScheduledTimeChange} />
				{/* a weekly or biweekly scan's day sits beside the time, and a monthly scan's week and day take their own line,
				    so they read together as "Second Wednesday" */}
				{scheduledDayFields === "dayOfWeek" && dayOfWeekSelect}
				{scheduledDayFields === "weekOfMonthAndDayOfWeek" && (
					<div className="flex basis-full gap-2">
						<Select
							value={scheduledWeekOfMonth}
							onValueChange={(week) => onScheduledWeekOfMonthChange(week as WeekOfMonth)}
						>
							<SelectTrigger className="w-32" aria-label={SCHEDULED_WEEK_LABEL}>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{WEEK_OF_MONTH_OPTIONS.map((weekOption) => (
									<SelectItem key={weekOption.value} value={weekOption.value}>
										{weekOption.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						{dayOfWeekSelect}
					</div>
				)}
			</ScheduleSelectsRow>
			{timeZoneLine && <ScheduleTimeZoneLine {...timeZoneLine} />}
		</div>
	)
}

/**
 * Shows a schedule's selects in a wrapping row, faded while the schedule is paused, with the pause switch at the row's
 * right end if it fits and on its own line at the left if not.
 */
export function ScheduleSelectsRow({ isPaused, pauseSwitch, children }: SchedulePauseProps & { children: ReactNode }) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
			<div className={cn("flex flex-wrap gap-2", isPaused && "opacity-60")}>{children}</div>
			{pauseSwitch}
		</div>
	)
}

/**
 * Names the schedule's time zone if it is not the device's, with the button that moves the schedule to the device's
 * time zone at the same clock time.
 */
export function ScheduleTimeZoneLine({
	scheduledTimeZone,
	deviceTimeZone,
	onUseDeviceTimeZone,
}: ScheduleTimeZoneLineProps) {
	const timeZoneLine = toScheduleTimeZoneLine({ scheduledTimeZone, deviceTimeZone })
	if (!timeZoneLine) {
		return null
	}
	return (
		<p className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-2 text-xs">
			{timeZoneLine.text}
			<Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onUseDeviceTimeZone}>
				{timeZoneLine.buttonLabel}
			</Button>
		</p>
	)
}

// how many Sources a topic may hold
export function SourceLimitNote() {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span className="text-link mr-2.5 text-xs">{`up to ${MAX_TOPIC_SOURCES}`}</span>
			</TooltipTrigger>
			<TooltipContent>{FULL_SOURCES_NOTE}</TooltipContent>
		</Tooltip>
	)
}

// how many Topics the plan can run on a daily schedule, linked to the plans page
function DailyTopicQuotaLink({
	dailyTopicsRemaining,
	dailyTopicLimit,
}: {
	dailyTopicsRemaining: number | undefined
	dailyTopicLimit: number | undefined
}) {
	const remainingDailyTopics = dailyTopicsRemaining ?? 0
	return (
		<ScanQuotaLink
			isLoading={dailyTopicsRemaining === undefined}
			isUnlimited={remainingDailyTopics >= ADMIN_QUOTA}
			label={toDailyTopicQuotaLabel(dailyTopicsRemaining)}
			href="/plans"
			tooltip={toDailyTopicQuotaDescription(dailyTopicLimit)}
		/>
	)
}

/**
 * Renders one select frequency option. A plan-limited one stays an option, so the listbox holds only options, and the
 * select opens the plans page when it is picked.
 */
export function FrequencyOption({ frequency, hasDailySlot }: { frequency: Frequency; hasDailySlot: boolean }) {
	if (!isPlanLimitedFrequency({ frequency, hasDailySlot })) {
		return <SelectItem value={frequency}>{toFrequencyLabel(frequency)}</SelectItem>
	}
	return (
		<Tooltip>
			{/* dimmed and marked unavailable, but not disabled, so a hover or focus shows the tooltip and a pick still
			    reaches the select */}
			<TooltipTrigger asChild>
				<SelectItem value={frequency} aria-disabled="true" className="cursor-pointer opacity-50">
					{toFrequencyLabel(frequency)}
					{/* a coffee cup where the check mark sits, marking a frequency the plan has to buy */}
					<span className="absolute right-2 flex size-3.5 items-center justify-center">
						<Coffee className="size-4" />
					</span>
				</SelectItem>
			</TooltipTrigger>
			{/* beside the list instead of above it, so the tooltip doesn't cover the select option which is the call-to-action */}
			<TooltipContent side="right">Pick up some coffee for more daily scans.</TooltipContent>
		</Tooltip>
	)
}

/**
 * The urls written in the prompt, each saved as a Source unless its ✕ takes it off the list.
 */
export function PromptSourceUrls({ urls, onDismiss }: { urls: string[]; onDismiss: (url: string) => void }) {
	if (urls.length === 0) {
		return null
	}
	return (
		<div className="mt-1.5 flex flex-wrap items-center gap-1.5">
			<span className="text-muted-foreground text-xs">Reading as a source:</span>
			{urls.map((url) => (
				<span
					key={url}
					className="border-separator flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
				>
					<span className="truncate">{url}</span>
					<Tooltip>
						<TooltipTrigger asChild>
							<button
								type="button"
								aria-label={`Don't read ${url}`}
								onClick={() => onDismiss(url)}
								className="text-muted-foreground hover:text-foreground shrink-0"
							>
								<X className="size-3" />
							</button>
						</TooltipTrigger>
						<TooltipContent>{`Don't read ${url}`}</TooltipContent>
					</Tooltip>
				</span>
			))}
		</div>
	)
}

/**
 * A Skill's language and package. A package that Make a Skill could not confirm takes the focus and gets a note.
 */
export function SkillPackageFields({ packageField }: { packageField: NonNullable<TopicFields<File>["packageField"]> }) {
	// the ids that tie each field label to its field
	const languageSelectId = useId()
	const packageInputId = useId()
	return (
		<div className="flex flex-wrap gap-3">
			<div className="min-w-36 flex-1">
				<FieldLabel htmlFor={languageSelectId}>Language</FieldLabel>
				<Select value={packageField.registry} onValueChange={packageField.setRegistry}>
					<SelectTrigger className="w-full" id={languageSelectId}>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{skillLanguageOptions.map((languageOption) => (
							<SelectItem key={languageOption.value} value={languageOption.value}>
								{languageOption.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			<div className="min-w-40 flex-1">
				<FieldLabel htmlFor={packageInputId} isRequired={packageField.isRequired}>
					Package
				</FieldLabel>
				<Input
					id={packageInputId}
					value={packageField.packageName}
					// the form opened because of this field
					autoFocus={packageField.isPackageUnconfirmed}
					aria-invalid={packageField.isPackageUnconfirmed}
					aria-required={packageField.isRequired}
					autoCapitalize="none"
					autoCorrect="off"
					maxLength={240}
					onChange={(event) => packageField.setPackageName(event.target.value)}
				/>
				{packageField.isPackageUnconfirmed && (
					<p role="alert" className="text-destructive mt-1 text-xs">
						{MISSING_FIELD_NOTES.package}
					</p>
				)}
			</div>
		</div>
	)
}

/**
 * A Topic's Teams and invites between a line above and below: the Teams it joins, then the addresses and usernames it
 * invites, with the invite links of a saved Topic.
 */
export function TopicSharingFields({
	teamField,
	emailInvites,
	usernameInvites,
	onEmailInvitesChange,
	onUsernameInvitesChange,
	topic,
}: {
	teamField: TopicTeamField
	emailInvites: string[]
	usernameInvites: string[]
	onEmailInvitesChange: (emailInvites: string[]) => void
	onUsernameInvitesChange: (usernameInvites: string[]) => void
	// a topic that was never saved has no id, so it gets the invites without the link
	topic?: { id: string; name: string }
}) {
	return (
		<div className="border-y py-4">
			<TopicTeamSelect teamField={teamField} />
			<div className="bg-border my-4 h-px" />
			<InviteEditor
				emailInvites={emailInvites}
				onEmailInvitesChange={onEmailInvitesChange}
				usernameInvites={usernameInvites}
				onUsernameInvitesChange={onUsernameInvitesChange}
				topic={topic}
			/>
		</div>
	)
}
