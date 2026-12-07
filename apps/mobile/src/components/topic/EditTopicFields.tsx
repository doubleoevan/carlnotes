import { daysOfWeek } from "@carlnotes/contracts/enums"
import { PLANS_PATH, PURCHASE_COPY } from "@carlnotes/contracts/plans"
import type { TopicFields } from "@carlnotes/core/hooks/useTopicFields"
import type { TopicTeamField } from "@carlnotes/core/hooks/useTopicTeamChoice"
import { capitalize } from "@carlnotes/core/lib/labels"
import {
	FREQUENCY_OPTIONS,
	hasDailySlotLeft,
	isPlanLimitedFrequency,
	toDailyTopicQuotaDescription,
	toDailyTopicQuotaLabel,
} from "@carlnotes/core/lib/topicSchedule"
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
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
import { useColorMode } from "@/theme"
import { TopicTeamSelect } from "./TopicTeamSelect"

/**
 * Keeps the web schedule choices and uses the device's time picker.
 */
export function ScheduleFields<Attachment>({
	fields,
	dailyTopicsRemaining,
	dailyTopicLimit,
	topicFrequency,
}: {
	fields: TopicFields<Attachment>
	dailyTopicsRemaining?: number
	dailyTopicLimit?: number
	topicFrequency?: string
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
	return (
		<View className="gap-2">
			<View className="flex-row flex-wrap items-center gap-2">
				<Text className="text-sm font-medium">Frequency</Text>
				{/* daily topic allowance */}
				{canPurchase ? (
					<PlansLink label={quotaLabel} className="text-xs" />
				) : (
					<Text className="text-xs text-muted-foreground" accessibilityLabel={`Daily topic allowance. ${quotaLabel}`}>
						{quotaLabel}
					</Text>
				)}
			</View>
			<ScheduleRow
				scheduledTime={fields.scheduledTime}
				onScheduledTimeChange={fields.setScheduledTime}
				start={
					<ChoiceSelect
						label="Frequency"
						value={fields.frequency}
						options={FREQUENCY_OPTIONS.map((frequency) => ({
							value: frequency,
							label: capitalize(frequency),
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
				}
				end={
					fields.frequency === "weekly" && (
						<ChoiceSelect
							label="Scheduled day of week"
							value={fields.scheduledDayOfWeek}
							options={daysOfWeek.map((day) => ({ value: day, label: capitalize(day) }))}
							onChange={(day) => fields.setScheduledDayOfWeek(day as typeof fields.scheduledDayOfWeek)}
						/>
					)
				}
			/>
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
}: {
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
	const [hours, minutes] = scheduledTime.split(":").map(Number)
	const time = new Date(2026, 0, 1, hours, minutes)
	return (
		<View className="gap-2">
			<View className="flex-row flex-wrap gap-2">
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
			</View>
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
							onScheduledTimeChange(
								`${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`,
							)
						}
					}}
				/>
			)}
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
