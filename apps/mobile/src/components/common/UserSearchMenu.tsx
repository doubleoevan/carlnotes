// the app's elements for the shared menu where an admin searches for a user
import {
	UserSearchMenu as SharedUserSearchMenu,
	type UserSearchMenuElements,
	type UserSearchMenuProps,
} from "@carlnotes/core/components/UserSearchMenu"
import { cn } from "@carlnotes/nightshift/classNames"
import { ChevronDown } from "lucide-react-native"
import { type ComponentProps, type ComponentRef, useRef } from "react"
import { View } from "react-native"
import { toUserAvatarImagePath } from "@/apiImages"
import { Avatar } from "@/components/branding/Avatar"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"
import { Sheet } from "./Sheet"

/**
 * Searches the users by email or username in a sheet that its field opens.
 */
export function UserSearchMenu(props: UserSearchMenuProps) {
	return <SharedUserSearchMenu {...props} elements={USER_SEARCH_MENU_ELEMENTS} />
}

// the search input and the rows with each person's avatar, in the sheet that the field opens
const USER_SEARCH_MENU_ELEMENTS: UserSearchMenuElements = {
	Menu: UserSearchSheet,
	SearchInput: ({ label, placeholder, value, onChange }) => (
		<SessionTextInput
			label={label}
			isLabelVisible={false}
			placeholder={placeholder}
			value={value}
			keyboardType="email-address"
			onChangeText={onChange}
		/>
	),
	Rows: View,
	PersonRow: ({ user, name, detail, onPress }) => (
		<Button
			variant="ghost"
			className="min-h-12 justify-start"
			accessibilityLabel={`${name}, ${detail}`}
			onPress={onPress}
		>
			{user && (
				<Avatar
					ownerId={user.id}
					name={user.username}
					imageUrl={toUserAvatarImagePath(user.id, user.avatarVersion)}
					size={20}
				/>
			)}
			{/* a long email address without an account wraps, so that the detail after the address stays in view */}
			<Text numberOfLines={user ? 1 : undefined} className="flex-1 text-left">
				{name}
				<Text className="text-muted-foreground">{` · ${detail}`}</Text>
			</Text>
		</Button>
	),
	MoreButton: ({ label, isDisabled, onPress }) => (
		<Button variant="ghost" size="sm" accessibilityLabel={label} disabled={isDisabled} onPress={onPress}>
			<Text>{label}</Text>
		</Button>
	),
	Loading: () => <CoffeeLoading className="min-h-16" />,
	Line: ({ text, isAlert }) => (
		<Text accessibilityRole={isAlert ? "alert" : undefined} className="py-2 text-sm text-muted-foreground">
			{text}
		</Text>
	),
}

// the field and the sheet that it opens. a closed sheet gives the screen reader's focus back to the field
function UserSearchSheet({
	label,
	fieldText,
	isPersonPicked,
	isOpen,
	onOpenChange,
	children,
}: ComponentProps<UserSearchMenuElements["Menu"]>) {
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	return (
		<>
			{/* field */}
			<Button
				ref={triggerRef}
				variant="outline"
				accessibilityLabel={`${label}: ${fieldText}`}
				className="justify-between"
				onPress={() => onOpenChange(true)}
			>
				<Text numberOfLines={1} className={cn("flex-1 text-left", !isPersonPicked && "text-muted-foreground")}>
					{fieldText}
				</Text>
				<Icon as={ChevronDown} className="size-4" />
			</Button>

			{/* search */}
			{isOpen && (
				<Sheet title={label} triggerRef={triggerRef} onClose={() => onOpenChange(false)}>
					{children}
				</Sheet>
			)}
		</>
	)
}
