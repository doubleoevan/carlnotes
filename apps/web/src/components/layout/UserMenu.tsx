import { authClient } from "@carlnotes/client/authClient"
import { toValuesByDashboardPageName } from "@carlnotes/contracts/dashboards"
import { toSessionProfileIdentity } from "@carlnotes/contracts/profiles"
import { UserMenuItems as SharedUserMenuItems, type UserMenuElements } from "@carlnotes/core/components/UserMenuItems"
import { useUserMenuUpdateBadges } from "@carlnotes/core/hooks/useUpdateCounts"
import { cn } from "@carlnotes/nightshift/classNames"
import { useLocation } from "@tanstack/react-router"
import {
	Activity,
	BookOpen,
	CalendarDays,
	Coffee,
	Columns3Cog,
	Laptop,
	LogOut,
	ShieldUser,
	User,
	Users,
} from "lucide-react"
import { useState } from "react"
import { UserAvatar } from "@/components/branding/UserAvatar"
import { AnchorLink } from "@/components/common/AnchorLink"
import { MenuTriggerUpdateCountBadge, UpdateCountBadge } from "@/components/common/UpdateCountBadge"
import { DASHBOARD_PAGE_ICONS } from "@/components/dashboard/dashboardPageIcons"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { signOutAndReload } from "@/components/session/signOut"
import { CommentMentionMenuRow } from "@/components/social/CommentMentionBadge"
import { type TopicTutorialVideoOpener, TopicTutorialVideoOption } from "@/components/topic/TopicTutorialVideoDialog"
import { MENU_DIVIDER_CLASS, MENU_OPTION_CLASS, MENU_OPTION_SELECTED_CLASS } from "@/lib/styleClasses"

/**
 * The wide-screen user menu is a dropdown opened from the signed-in user's avatar.
 */
export function UserMenu({
	userId,
	username,
	avatarVersion,
	isAdmin,
	onPlayTopicTutorialVideo,
}: {
	userId: string
	username: string
	avatarVersion: string | null
	isAdmin: boolean
	onPlayTopicTutorialVideo: (opener: TopicTutorialVideoOpener) => void
}) {
	// controlled so the menu closes on item click and navigation
	const [isOpen, setIsOpen] = useState(false)
	const handleCloseMenu = (): void => {
		setIsOpen(false)
	}

	// signing out is reversible and loses nothing, so one click does it
	const handleSignOut = (): void => {
		handleCloseMenu()
		void signOutAndReload()
	}

	return (
		<Popover open={isOpen} onOpenChange={setIsOpen}>
			<PopoverTrigger className="relative ml-1 hidden rounded-full sm:flex">
				{/* the trigger's name and the one badge, its tooltip listing every waiting group under its own heading */}
				<MenuTriggerUpdateCountBadge
					name="User menu"
					className="absolute -top-1 -right-1"
					countBadgeClassName="h-5 min-w-5 text-xs"
				/>
				{/* the user avatar trigger button */}
				<UserAvatar
					userId={userId}
					username={username}
					avatarVersion={avatarVersion}
					className="size-9 border-2 border-white/55"
				/>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-52" bodyClassName="p-1">
				{/* the menu items for a signed-in user */}
				<UserMenuItems
					userId={userId}
					isAdmin={isAdmin}
					onNavigate={handleCloseMenu}
					onPlayTopicTutorialVideo={() => onPlayTopicTutorialVideo("account-menu")}
					onSignOut={handleSignOut}
				/>
			</PopoverContent>
		</Popover>
	)
}

/**
 * The user menu items, in the order they appear in both the wide-screen menu and the mobile dropdown
 */
export function UserMenuItems({
	userId,
	isAdmin,
	onNavigate,
	onPlayTopicTutorialVideo,
	onSignOut,
}: {
	userId: string
	isAdmin: boolean
	onNavigate: () => void
	onPlayTopicTutorialVideo: () => void
	onSignOut: () => void
}) {
	// what the last poll read, split into each row's own. each row sums its own into one badge
	const userMenuUpdateBadges = useUserMenuUpdateBadges()

	// the open page's row shows the selected tint, and the Café row names the signed-in user
	const pathname = useLocation({ select: (location) => location.pathname })
	const { data: session } = authClient().useSession()
	if (!session) {
		return null
	}
	return (
		<SharedUserMenuItems
			elements={USER_MENU_ELEMENTS}
			userId={userId}
			username={toSessionProfileIdentity(session.user).username}
			isAdmin={isAdmin}
			pathname={pathname}
			onNavigate={onNavigate}
			onPlayTutorial={onPlayTopicTutorialVideo}
			onSignOut={onSignOut}
			mentionsRow={<CommentMentionMenuRow onNavigate={onNavigate} />}
			renderBadge={(label) => (
				<UpdateCountBadge
					{...userMenuUpdateBadges[label]}
					className="shrink-0"
					countBadgeClassName="h-5 min-w-5 text-xs"
				/>
			)}
		/>
	)
}

// the Café row's icon: the user's own avatar, drawn a size up so its circle matches the other icons
function CafeMenuIcon({ className }: { className?: string }) {
	const { data: session } = authClient().useSession()
	if (!session) {
		return null
	}
	const { userId, username, avatarVersion } = toSessionProfileIdentity(session.user)
	return (
		<UserAvatar
			userId={userId}
			username={username}
			avatarVersion={avatarVersion}
			className={cn(className, "-m-0.5 size-5")}
		/>
	)
}

// keep DOM navigation, badges, and tutorial rendering in stable platform adapters
const MENU_ICONS = {
	Home: Laptop,
	Topics: Coffee,
	Specials: DASHBOARD_PAGE_ICONS.topicDashboard,
	Café: CafeMenuIcon,
	Teams: Users,
	Activity,
	Account: User,
	Calendar: CalendarDays,
	...toValuesByDashboardPageName(DASHBOARD_PAGE_ICONS),
	Plans: Columns3Cog,
	"What CarlNotes Is": BookOpen,
	Admin: ShieldUser,
}
const USER_MENU_ELEMENTS: UserMenuElements = {
	Link: ({ label, text, href, isSelected, onSelect, children }) => {
		const Icon = MENU_ICONS[label as keyof typeof MENU_ICONS]
		return (
			<AnchorLink
				href={href}
				isNewTab={href === "/docs"}
				onClick={onSelect}
				aria-current={isSelected ? "page" : undefined}
				className={cn(MENU_OPTION_CLASS, isSelected && MENU_OPTION_SELECTED_CLASS)}
			>
				<Icon className="size-4" />
				<span className="min-w-0 flex-1 truncate">{text ?? label}</span>
				{children}
			</AnchorLink>
		)
	},
	Action: ({ label, onSelect, isDisabled }) =>
		label === "Brew with Carl" ? (
			<TopicTutorialVideoOption onSelect={onSelect} />
		) : (
			<button type="button" onClick={onSelect} disabled={isDisabled} className={MENU_OPTION_CLASS}>
				<LogOut className="size-4" />
				{label}
			</button>
		),
	Divider: () => <div className={MENU_DIVIDER_CLASS} />,
}
