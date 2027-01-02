import type { AccountFieldElements, ProfileFieldElements } from "@carlnotes/core/components/AccountFields"
import { UncheckedAvatarLine } from "@carlnotes/core/components/UncheckedAvatarLine"
import type { UserBlocksElements } from "@carlnotes/core/components/UserBlocksSection"
import { cn } from "@carlnotes/nightshift/classNames"
import { Check, Info } from "lucide-react-native"
import { Alert, Pressable, View } from "react-native"
import { UNCHECKED_AVATAR_LINE_ELEMENTS } from "@/components/avatar/UncheckedAvatarLine"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { PreferenceSwitch } from "@/components/common/PreferenceSwitch"
import { UserProfileLink } from "@/components/common/UserProfileLink"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"

// native controls render the web's shared account forms without changing their content
export const ACCOUNT_FIELD_ELEMENTS: AccountFieldElements = {
	Card: ({ children }) => (
		<View className="rounded-lg border border-separator bg-card p-4 shadow-raised">{children}</View>
	),
	Group: ({ children }) => <View className="mt-3 gap-3">{children}</View>,
	Form: ({ children }) => <View className="mt-3 gap-3">{children}</View>,
	Heading: ({ children }) => (
		<Text accessibilityRole="header" className="font-semibold">
			{children}
		</Text>
	),
	Text: Text,
	Field: ({ label, value, onChange, kind }) => (
		<SessionTextInput
			label={label}
			value={value}
			onChangeText={onChange}
			secureTextEntry={kind !== "email"}
			keyboardType={kind === "email" ? "email-address" : "default"}
			autoComplete={kind}
		/>
	),
	Button: ({ label, onPress, isDisabled }) => (
		<Button accessibilityLabel={label} onPress={onPress} disabled={isDisabled} className="self-start">
			<Text>{label}</Text>
		</Button>
	),
	Choice: ({ label, description, isSelected, isDisabled, onSelect }) => (
		<View className="flex-row items-center gap-2">
			<Pressable
				accessibilityRole="radio"
				accessibilityState={{ checked: isSelected }}
				accessibilityLabel={label}
				onPress={onSelect}
				disabled={isDisabled}
				className="min-h-11 flex-1 flex-row items-center gap-2 rounded-md active:bg-accent"
			>
				<View className="size-5 items-center justify-center rounded-full border border-primary">
					{isSelected && <Icon as={Check} className="size-3 text-primary" />}
				</View>
				<Text>{label}</Text>
			</Pressable>
			{description && (
				<Button
					variant="ghost"
					size="icon"
					accessibilityLabel="What counts as interacting"
					onPress={() => Alert.alert("People I interact with", description)}
				>
					<Icon as={Info} className="size-4 text-primary" />
				</Button>
			)}
		</View>
	),
	Switch: ({ label, isChecked, isDisabled, onChange }) => (
		<View className="mt-3 flex-row items-center justify-between gap-3">
			<Text className="flex-1 text-sm">{label}</Text>
			<PreferenceSwitch label={label} isChecked={isChecked} isDisabled={isDisabled} onChange={onChange} />
		</View>
	),
}

// the blocked people section's rows around the shared account elements
export const USER_BLOCKS_ELEMENTS: UserBlocksElements = {
	Card: ACCOUNT_FIELD_ELEMENTS.Card,
	Group: ACCOUNT_FIELD_ELEMENTS.Group,
	Heading: ACCOUNT_FIELD_ELEMENTS.Heading,
	Text: ACCOUNT_FIELD_ELEMENTS.Text,
	Button: ({ label, onPress, isDisabled }) => (
		<Button
			variant="outline"
			size="sm"
			hasFullTouchTarget
			accessibilityLabel={label}
			onPress={onPress}
			disabled={isDisabled}
		>
			<Text>{label}</Text>
		</Button>
	),
	Row: ({ children }) => <View className="flex-row items-center justify-between gap-3">{children}</View>,
	UserLink: ({ user }) => (
		<View className="shrink">
			<UserProfileLink user={user} />
		</View>
	),
	Confirm: ConfirmDialog,
}

// keep the native profile controls around the shared identity and username form
export const PROFILE_FIELD_ELEMENTS: ProfileFieldElements = {
	Root: ({ children, className }) => <View className={cn("gap-3", className)}>{children}</View>,
	// the avatar over the username, with an unchecked photo's line under the avatar at the card's width
	Identity: ({ avatar, isAvatarUnchecked, children }) => (
		<>
			<View>
				{avatar}
				{isAvatarUnchecked && (
					<View className="mt-1">
						<UncheckedAvatarLine elements={UNCHECKED_AVATAR_LINE_ELEMENTS} />
					</View>
				)}
			</View>
			{children}
		</>
	),
	Text: Text,
	ProviderPhoto: ({ label, isSelected, onSelect }) => (
		<View className="flex-row items-center gap-3">
			<PreferenceSwitch label={label} isChecked={isSelected} onChange={onSelect} />
			<Text className="flex-1">{label}</Text>
		</View>
	),
	Form: ({ children }) => <View className="gap-3">{children}</View>,
	Field: ({ label, value, onChange, placeholder }) => (
		<SessionTextInput label={label} value={value} onChangeText={onChange} placeholder={placeholder} />
	),
	Rejection: ({ children }) => (
		<Text accessibilityRole="alert" className="text-sm text-destructive">
			{children}
		</Text>
	),
	Button: ACCOUNT_FIELD_ELEMENTS.Button,
}
