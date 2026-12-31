// a user menu row: a visitor or account destination with its icon, or the signed-in user's own avatar on the
// profile row
import { toValuesByDashboardPageName } from "@carlnotes/contracts/dashboards"
import { SITE_URL } from "@carlnotes/contracts/site"
import type { UserMenuLinkProps } from "@carlnotes/core/components/UserMenuItems"
import { toMenuTriggerLabel } from "@carlnotes/core/lib/updateCounts"
import { cn } from "@carlnotes/nightshift/classNames"
import {
	Activity,
	BookOpen,
	CalendarDays,
	Coffee,
	Columns3Cog,
	Laptop,
	LogIn,
	ShieldUser,
	User,
	UserPlus,
	Users,
} from "lucide-react-native"
import { View } from "react-native"
import { toUserAvatarImagePath } from "@/apiImages"
import { Avatar } from "@/components/branding/Avatar"
import { AnchorLink } from "@/components/common/AnchorLink"
import { MenuCountBadge } from "@/components/common/CountBadge"
import { useUpdatesSheet } from "@/components/common/UpdateCountBadge"
import { DASHBOARD_PAGE_ICONS } from "@/components/dashboard/dashboardPageIcons"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"

// preserve native routing, hosted docs/Admin, and the web's exact icon choices
const MENU_ICONS = {
	Home: Laptop,
	Topics: Coffee,
	Specials: DASHBOARD_PAGE_ICONS.topicDashboard,
	Teams: Users,
	Activity,
	Account: User,
	Calendar: CalendarDays,
	...toValuesByDashboardPageName(DASHBOARD_PAGE_ICONS),
	Plans: Columns3Cog,
	"What CarlNotes Is": BookOpen,
	Admin: ShieldUser,
	"Log in": LogIn,
	"Sign up": UserPlus,
}

/**
 * Renders a visitor or account destination as a menu row with its icon.
 */
export function MenuLink({
	label,
	text,
	profile,
	href,
	isSelected,
	onSelect,
	updateBadges,
	accessibilityHint,
}: Omit<UserMenuLinkProps, "label" | "onSelect"> & {
	label: UserMenuLinkProps["label"] | "Log in" | "Sign up"
	onSelect?: () => void
	accessibilityHint?: string
}) {
	// give the label and the count one touch target
	const MenuIcon = MENU_ICONS[label as keyof typeof MENU_ICONS]
	const menuLabel = text ?? label
	const isSignUpLink = label === "Sign up"
	const { triggerRef, unreadCount, handleOpenUpdatesSheet, updatesSheetHint, updatesSheet } =
		useUpdatesSheet(updateBadges)
	return (
		<>
			<AnchorLink
				ref={triggerRef}
				href={href === "/docs" || href === "/admin" ? `${SITE_URL}${href}` : href}
				accessibilityLabel={updateBadges ? toMenuTriggerLabel(menuLabel, updateBadges) : menuLabel}
				accessibilityHint={updatesSheetHint ?? accessibilityHint}
				onLongPress={handleOpenUpdatesSheet}
				onPress={onSelect}
				accessibilityState={{ selected: isSelected }}
				className={cn(
					"min-h-12 flex-row items-center gap-2 rounded-md px-2 active:bg-accent",
					isSelected && "bg-accent",
					isSignUpLink && "bg-primary active:bg-primary/90",
				)}
			>
				{profile ? (
					<View className="-m-0.5">
						<Avatar
							size={20}
							ownerId={profile.userId}
							name={profile.username}
							imageUrl={toUserAvatarImagePath(profile.userId, profile.avatarVersion)}
						/>
					</View>
				) : (
					<Icon as={MenuIcon} className={cn("size-4 text-foreground", isSignUpLink && "text-primary-foreground")} />
				)}
				<Text numberOfLines={1} className={cn("min-w-0 flex-1 text-sm", isSignUpLink && "text-primary-foreground")}>
					{menuLabel}
				</Text>
				{unreadCount > 0 && <MenuCountBadge count={unreadCount} />}
			</AnchorLink>
			{updatesSheet}
		</>
	)
}
