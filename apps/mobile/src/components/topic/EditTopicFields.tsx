import type { WeekOfMonth } from "@carlnotes/contracts/enums"
import { skillLanguageOptions } from "@carlnotes/contracts/packageSkills"
import { PLANS_PATH, PURCHASE_COPY } from "@carlnotes/contracts/plans"
import { toFrequencyLabel } from "@carlnotes/contracts/scheduleLabels"
import { toClockTime, toClockTimeParts } from "@carlnotes/contracts/time"
import type { TopicFields } from "@carlnotes/core/hooks/useTopicFields"
import type { TopicTeamField } from "@carlnotes/core/hooks/useTopicTeamChoice"
import { MISSING_FIELD_NOTES } from "@carlnotes/core/lib/saveTopic"
import {
	DAY_OF_WEEK_OPTIONS,
	FREQUENCY_OPTIONS,
	hasDailySlotLeft,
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
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
import { cn } from "@carlnotes/nightshift/classNames"
import DateTimePicker from "@react-native-community/datetimepicker"
import { router } from "expo-router"
import { Coffee, X } from "lucide-react-native"
import { type ReactNode, useState } from "react"
import { Alert, Platform, View } from "react-native"
import { useCSSVariable } from "uniwind"
import { PlansLink } from "@/components/account/PlansLink"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { InviteFields } from "@/components/invite/InviteFields"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"
import { useColorMode } from "@/theme"
import { TopicTeamSelect } from "./TopicTeamSelect"

// the schedule's fields and their setters, which the Topic editor's fields and the schedule card draft both hold
type ScheduleFieldsState = Pick<
	TopicFields<unknown>,
	| "frequency"
	| "setFrequency"
	| "scheduledTime"
	| "setScheduledTime"
	| "scheduledDayOfWeek"
	| "setScheduledDayOfWeek"
	| "scheduledWeekOfMonth"
	| "setScheduledWeekOfMonth"
	| "scheduledTimeZone"
	| "deviceTimeZone"
	| "useDeviceTimeZone"
>

/**
 * Keeps the web schedule choices and uses the device's time picker.
 */
export function ScheduleFields({
	fields,
	isFrequencyFixed = false,
	dailyTopicsRemaining,
	dailyTopicLimit,
	topicFrequency,
	shouldShowQuota = true,
	isPaused,
	pauseSwitch,
}: SchedulePauseProps & {
	fields: ScheduleFieldsState
	// whether code sets the frequency, which leaves the time and the day to choose
	isFrequencyFixed?: boolean
	dailyTopicsRemaining?: number
	dailyTopicLimit?: number
	topicFrequency?: string
	// the daily topic allowance's line, which the schedule card leaves to its save's toast
	shouldShowQuota?: boolean
}) {
	const hasDailySlot = hasDailySlotLeft(dailyTopicsRemaining, topicFrequency)
	const quotaLabel = toDailyTopicQuotaLabel(dailyTopicsRemaining)

	// the web links the allowance and a plan-limited frequency to the plans page, which the app opens where the store
	// sells the user a plan
	const { canPurchase } = usePurchaseOffers()
	function handlePlanLimitedFrequency(): void {
		Alert.alert("Daily topics", toDailyTopicQuotaDescription(dailyTopicLimit), [
			{ text: "Close", style: "cancel" },
			...(canPurchase ? [{ text: PURCHASE_COPY.seePlans, onPress: () => router.push(PLANS_PATH) }] : []),
		])
	}
	// the day fields the frequency shows, and the day select, which a weekly, a biweekly and a monthly scan all show
	const scheduledDayFields = toScheduledDayFields(fields.frequency)
	const dayOfWeekSelect = (
		<ChoiceSelect
			label={SCHEDULED_DAY_LABEL}
			value={fields.scheduledDayOfWeek}
			options={DAY_OF_WEEK_OPTIONS}
			onChange={(day) => fields.setScheduledDayOfWeek(day as typeof fields.scheduledDayOfWeek)}
		/>
	)
	return (
		<View className="gap-2">
			<View className="flex-row flex-wrap items-center gap-2">
				<Text className="text-sm font-medium">{isFrequencyFixed ? "Schedule" : "Frequency"}</Text>
				{/* daily topic allowance */}
				{shouldShowQuota &&
					!isFrequencyFixed &&
					(canPurchase ? (
						<PlansLink label={quotaLabel} className="text-xs" />
					) : (
						<Text className="text-xs text-muted-foreground" accessibilityLabel={`Daily topic allowance. ${quotaLabel}`}>
							{quotaLabel}
						</Text>
					))}
			</View>
			<ScheduleRow
				scheduledTime={fields.scheduledTime}
				onScheduledTimeChange={fields.setScheduledTime}
				isPaused={isPaused}
				pauseSwitch={pauseSwitch}
				start={
					!isFrequencyFixed && (
						<ChoiceSelect
							label="Frequency"
							value={fields.frequency}
							options={FREQUENCY_OPTIONS.map((frequency) => ({
								value: frequency,
								label: toFrequencyLabel(frequency),
								icon: isPlanLimitedFrequency({ frequency, hasDailySlot }) ? Coffee : undefined,
							}))}
							onChange={(frequency) => {
								if (isPlanLimitedFrequency({ frequency, hasDailySlot })) {
									handlePlanLimitedFrequency()
								} else {
									fields.setFrequency(frequency as typeof fields.frequency)
								}
							}}
						/>
					)
				}
				end={
					scheduledDayFields === "weekOfMonthAndDayOfWeek" ? (
						// a monthly scan's week and day take their own line, so they read together as "Second
						// Wednesday"
						<View className="basis-full flex-row flex-wrap gap-2">
							<ChoiceSelect
								label={SCHEDULED_WEEK_LABEL}
								value={fields.scheduledWeekOfMonth}
								options={WEEK_OF_MONTH_OPTIONS}
								onChange={(week) => fields.setScheduledWeekOfMonth(week as WeekOfMonth)}
							/>
							{dayOfWeekSelect}
						</View>
					) : (
						// a weekly or biweekly scan's day sits beside the time
						scheduledDayFields === "dayOfWeek" && dayOfWeekSelect
					)
				}
			/>
			<ScheduleTimeZoneLine
				scheduledTimeZone={fields.scheduledTimeZone}
				deviceTimeZone={fields.deviceTimeZone}
				onUseDeviceTimeZone={fields.useDeviceTimeZone}
			/>
		</View>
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
		<View className="flex-row flex-wrap items-center gap-x-2">
			<Text className="text-xs text-muted-foreground">{timeZoneLine.text}</Text>
			<Button
				accessibilityLabel={timeZoneLine.buttonLabel}
				variant="link"
				size="sm"
				className="h-auto min-h-11 px-0"
				onPress={onUseDeviceTimeZone}
			>
				<Text className="text-xs">{timeZoneLine.buttonLabel}</Text>
			</Button>
		</View>
	)
}

/**
 * A schedule's row: the controls at its start, the scheduled time's button, and the controls at its end, with the native
 * time picker under the row while the button has it open. The time is HH:MM.
 */
export function ScheduleRow({
	start,
	end,
	scheduledTime,
	isDisabled,
	onScheduledTimeChange,
	isPaused,
	pauseSwitch,
}: SchedulePauseProps & {
	start: ReactNode
	end?: ReactNode
	scheduledTime: string
	isDisabled?: boolean
	onScheduledTimeChange: (scheduledTime: string) => void
}) {
	// the picker's colors, whether it is open, and the scheduled time as a date it can show
	const colorMode = useColorMode()
	const accent = useCSSVariable("--color-primary") as string
	const [isPickingTime, setIsPickingTime] = useState(false)
	const { hour, minute } = toClockTimeParts(scheduledTime)
	const time = new Date(2026, 0, 1, hour, minute)
	return (
		<View className="gap-2">
			<ScheduleSelectsRow isPaused={isPaused} pauseSwitch={pauseSwitch}>
				{start}
				<Button
					variant="outline"
					accessibilityLabel="Scheduled time"
					disabled={isDisabled}
					onPress={() => setIsPickingTime(!isPickingTime)}
				>
					<Text>{time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</Text>
				</Button>
				{end}
			</ScheduleSelectsRow>
			{isPickingTime && (
				<DateTimePicker
					accessibilityLabel="Scheduled time"
					value={time}
					mode="time"
					display={Platform.OS === "ios" ? "spinner" : "default"}
					themeVariant={colorMode}
					accentColor={accent}
					onChange={(event, value) => {
						if (Platform.OS !== "ios" || event.type === "dismissed") {
							setIsPickingTime(false)
						}
						if (value && event.type === "set") {
							onScheduledTimeChange(toClockTime({ hour: value.getHours(), minute: value.getMinutes() }))
						}
					}}
				/>
			)}
		</View>
	)
}

/**
 * Shows a schedule's selects in a wrapping row, faded while the schedule is paused, with the pause switch at the row's
 * right end if it fits and on its own line at the left if not.
 */
export function ScheduleSelectsRow({ isPaused, pauseSwitch, children }: SchedulePauseProps & { children: ReactNode }) {
	return (
		<View className="w-full flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
			<View className={cn("flex-row flex-wrap gap-2", isPaused && "opacity-60")}>{children}</View>
			{pauseSwitch}
		</View>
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
		<>
			<Text className="text-xs text-muted-foreground">Reading as a source:</Text>
			{urls.map((url) => (
				<Button
					key={url}
					variant="secondary"
					size="sm"
					accessibilityLabel={`Don't read ${url}`}
					onPress={() => onDismiss(url)}
				>
					<Text className="flex-1">{url}</Text>
					<Icon as={X} className="size-3" />
				</Button>
			))}
		</>
	)
}

/**
 * Shows a Skill's language and its package.
 * A package that Make a Skill could not confirm has a red border and a note.
 */
export function SkillPackageFields({
	packageField,
}: {
	packageField: NonNullable<TopicFields<unknown>["packageField"]>
}) {
	return (
		<View className="flex-row flex-wrap gap-3">
			<View className="min-w-36 flex-1 gap-2">
				<Text className="text-sm font-medium">Language</Text>
				<ChoiceSelect
					label="Language"
					value={packageField.registry}
					options={skillLanguageOptions}
					onChange={packageField.setRegistry}
				/>
			</View>
			<View className="min-w-40 flex-1 gap-1">
				<SessionTextInput
					label="Package"
					value={packageField.packageName}
					maxLength={240}
					autoCapitalize="none"
					autoCorrect={false}
					onChangeText={packageField.setPackageName}
					className={packageField.isPackageUnconfirmed ? "border-destructive" : undefined}
				/>
				{packageField.isPackageUnconfirmed && (
					<Text accessibilityRole="alert" className="text-sm text-destructive">
						{MISSING_FIELD_NOTES.package}
					</Text>
				)}
			</View>
		</View>
	)
}

/**
 * A Topic's Teams and invites between a line above and below: the Teams it joins, then the addresses and usernames it
 * invites as Followers, with the invite link of a saved Topic.
 */
export function TopicSharingFields({
	teamField,
	emailInvites,
	usernameInvites,
	onEmailInvitesChange,
	onUsernameInvitesChange,
	inviteLink,
}: {
	teamField: TopicTeamField
	emailInvites: string[]
	usernameInvites: string[]
	onEmailInvitesChange: (emailInvites: string[]) => void
	onUsernameInvitesChange: (usernameInvites: string[]) => void
	inviteLink?: ReactNode
}) {
	return (
		<View className="gap-4 border-y border-separator py-4">
			<TopicTeamSelect teamField={teamField} />
			<InviteFields
				label="Followers"
				invites={[...emailInvites, ...usernameInvites.map((name) => `@${name}`)]}
				onRemoveInvite={(label) => {
					if (label.startsWith("@")) {
						onUsernameInvitesChange(usernameInvites.filter((name) => `@${name}` !== label))
					} else {
						onEmailInvitesChange(emailInvites.filter((email) => email !== label))
					}
				}}
				onAddEmail={(email) => {
					if (emailInvites.includes(email)) {
						return "That address is already invited."
					}
					onEmailInvitesChange([...emailInvites, email])
					return null
				}}
				onAddUsername={(name) => {
					if (!usernameInvites.includes(name)) {
						onUsernameInvitesChange([...usernameInvites, name])
					}
				}}
				inviteLink={inviteLink}
			/>
		</View>
	)
}
