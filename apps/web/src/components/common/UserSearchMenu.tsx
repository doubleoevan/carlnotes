// the web's elements for the shared menu where an admin searches for a user
import {
	UserSearchMenu as SharedUserSearchMenu,
	type UserSearchMenuElements,
	type UserSearchMenuProps,
} from "@carlnotes/core/components/UserSearchMenu"
import { cn } from "@carlnotes/nightshift/classNames"
import { ChevronsUpDown } from "lucide-react"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { UserAvatar } from "@/components/branding/UserAvatar"
import { Button } from "@/components/primitives/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { FIELD_TRIGGER_CLASS, MENU_OPTION_CLASS, MENU_SEARCH_FIELD_CLASS } from "@/lib/styleClasses"
import { focusSearchField } from "@/lib/utils"

/**
 * Searches the users by email or username in a dropdown under its field.
 */
export function UserSearchMenu(props: UserSearchMenuProps) {
	return <SharedUserSearchMenu {...props} elements={USER_SEARCH_MENU_ELEMENTS} />
}

// the field and the dropdown, the search input, and the rows with each person's avatar
const USER_SEARCH_MENU_ELEMENTS: UserSearchMenuElements = {
	// modal, because a dialog's scroll lock stops a list outside the dialog from scrolling on a phone
	Menu: ({ label, fieldText, isPersonPicked, pickedUser, isOpen, onOpenChange, children }) => (
		<Popover open={isOpen} onOpenChange={onOpenChange} modal>
			<PopoverTrigger asChild>
				<button type="button" className={cn(FIELD_TRIGGER_CLASS, "gap-2")}>
					<span className="sr-only">{`${label}: `}</span>
					{pickedUser && <SearchedUserAvatar user={pickedUser} />}
					<span className={cn("min-w-0 flex-1 truncate text-left", !isPersonPicked && "text-muted-foreground")}>
						{fieldText}
					</span>
					<ChevronsUpDown className="size-4 shrink-0 opacity-50" />
				</button>
			</PopoverTrigger>
			<PopoverContent
				aria-label={label}
				align="start"
				className="w-(--radix-popover-trigger-width)"
				bodyClassName="p-1"
				onOpenAutoFocus={focusSearchField}
			>
				{children}
			</PopoverContent>
		</Popover>
	),
	SearchInput: ({ label, placeholder, value, onChange }) => (
		<input
			value={value}
			onChange={(event) => onChange(event.target.value)}
			placeholder={placeholder}
			aria-label={label}
			className={MENU_SEARCH_FIELD_CLASS}
		/>
	),
	Rows: ({ children }) => <div className="max-h-56 overflow-y-auto">{children}</div>,
	PersonRow: ({ user, name, detail, onPress }) => (
		<button type="button" onClick={onPress} className={MENU_OPTION_CLASS}>
			{user && <SearchedUserAvatar user={user} />}
			{/* a long address without an account wraps, so that the detail after it stays in view */}
			<span className={cn("min-w-0 flex-1", user ? "truncate" : "break-words")}>
				{name}
				<span className="text-muted-foreground">{` · ${detail}`}</span>
			</span>
		</button>
	),
	MoreButton: ({ label, isDisabled, onPress }) => (
		<Button variant="ghost" size="sm" className="w-full" disabled={isDisabled} onClick={onPress}>
			{label}
		</Button>
	),
	Loading: () => <CoffeeLoading className="min-h-16" />,
	Line: ({ text, isAlert }) => (
		<p role={isAlert ? "alert" : undefined} className="text-muted-foreground px-2 py-2 text-sm">
			{text}
		</p>
	),
}

// a found user's avatar at the size of a menu row
function SearchedUserAvatar({ user: searchedUser }: { user: NonNullable<UserSearchMenuProps["pickedUser"]> }) {
	return (
		<UserAvatar
			userId={searchedUser.id}
			username={searchedUser.username}
			avatarVersion={searchedUser.avatarVersion}
			className="size-5 shrink-0"
		/>
	)
}
