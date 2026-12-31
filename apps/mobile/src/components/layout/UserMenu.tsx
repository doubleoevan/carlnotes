import { authClient } from "@carlnotes/client/authClient"
import { isAdminRole } from "@carlnotes/contracts/enums"
import { PLANS_PATH } from "@carlnotes/contracts/plans"
import { toPlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { toSessionProfileIdentity } from "@carlnotes/contracts/profiles"
import { UserMenuItems as SharedUserMenuItems, type UserMenuElements } from "@carlnotes/core/components/UserMenuItems"
import { useAllUpdateBadges, useUserMenuUpdateBadges } from "@carlnotes/core/hooks/useUpdateCounts"
import { toMenuTriggerLabel } from "@carlnotes/core/lib/updateCounts"
import { useStoreOffering } from "@carlnotes/core/stores/purchaseOffersStore"
import { usePathname } from "expo-router"
import { LogOut, Menu } from "lucide-react-native"
import { useState } from "react"
import { View } from "react-native"
import { YoutubePlayIcon } from "@/components/common/BrandIcon"
import { Sheet } from "@/components/common/Sheet"
import { UpdateCountBadge, useUpdatesSheet } from "@/components/common/UpdateCountBadge"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { CommentMentionMenuRow } from "@/components/social/CommentMentionBadge"
import { TopicTutorialVideoDialog } from "@/components/topic/TopicTutorialVideoDialog"
import { useSignOut } from "@/hooks/useSignOut"
import { USER_MENU_BUTTON_CLASS } from "@/pageButtonClasses"
import { rememberSessionReturnPath } from "@/sessionReturnPath"
import { MenuLink } from "./MenuLink"
import { ThemeMenu } from "./ThemeMenu"

/**
 * Matches the web user menu’s appearance controls, destinations, and account groups.
 */
export function UserMenu() {
	// keep the menu and tutorial in separate sheets
	const [isMenuOpen, setIsMenuOpen] = useState(false)
	const [isTutorialOpen, setIsTutorialOpen] = useState(false)
	// keep sign-out pending if the user reopens the menu during the request
	const { isPending: isSigningOut, signOut } = useSignOut()
	const handleSignOut = (): void => {
		setIsMenuOpen(false)
		void signOut()
	}
	const handleCloseMenu = (): void => setIsMenuOpen(false)
	const handleOpenTutorial = (): void => {
		// replace the menu with the native tutorial sheet
		setIsMenuOpen(false)
		setIsTutorialOpen(true)
	}

	// announce the combined count on the menu button
	const updateBadges = useAllUpdateBadges()
	const {
		triggerRef: menuButtonRef,
		handleOpenUpdatesSheet,
		updatesSheetHint,
		updatesSheet,
	} = useUpdatesSheet(updateBadges)
	return (
		<>
			<Button
				ref={menuButtonRef}
				variant="ghost"
				size="icon-lg"
				hasFullTouchTarget
				className="ml-auto"
				accessibilityLabel={toMenuTriggerLabel("Menu", updateBadges)}
				accessibilityHint={updatesSheetHint}
				onLongPress={handleOpenUpdatesSheet}
				onPress={() => setIsMenuOpen(true)}
			>
				<Icon as={Menu} className="size-5 text-hero-foreground" />
				<UpdateCountBadge
					{...updateBadges}
					isDecorative
					className="absolute top-1 right-1"
					countBadgeClassName="leading-4"
				/>
			</Button>
			{updatesSheet}
			{isMenuOpen ? (
				<Sheet title="Menu" triggerRef={menuButtonRef} onClose={handleCloseMenu}>
					<View className="gap-2">
						<ThemeMenu onClose={handleCloseMenu} />
						<MenuDivider />
						<UserMenuItems
							onClose={handleCloseMenu}
							onPlayTutorial={handleOpenTutorial}
							onSignOut={handleSignOut}
							isSigningOut={isSigningOut}
						/>
					</View>
				</Sheet>
			) : null}
			{isTutorialOpen ? (
				<TopicTutorialVideoDialog
					opener="mobile-menu"
					triggerRef={menuButtonRef}
					onClose={() => setIsTutorialOpen(false)}
				/>
			) : null}
		</>
	)
}

// preserve the web user menu's order and permission gate
function UserMenuItems({
	onClose,
	onPlayTutorial,
	onSignOut,
	isSigningOut,
}: {
	onClose: () => void
	onPlayTutorial: () => void
	onSignOut: () => void
	isSigningOut: boolean
}) {
	// match the web menu to the current account and route
	const { data: session } = authClient().useSession()
	const pathname = usePathname()
	const storeOffering = useStoreOffering()
	// split the total by destination
	const userMenuUpdateBadges = useUserMenuUpdateBadges()
	if (!session) {
		// return visitors to this page after sign-in or sign-up
		const handleSessionLink = (): void => {
			rememberSessionReturnPath(pathname)
			onClose()
		}
		return (
			<>
				<USER_MENU_ELEMENTS.Action label="Brew with Carl" onSelect={onPlayTutorial} />
				<USER_MENU_ELEMENTS.Link label="Home" href="/" isSelected={pathname === "/"} onSelect={onClose} />
				<USER_MENU_ELEMENTS.Link label="Topics" href="/topics" isSelected={pathname === "/topics"} onSelect={onClose} />
				<USER_MENU_ELEMENTS.Link
					label="Specials"
					href="/specials"
					isSelected={!!toPlatformDashboardWindow(pathname)}
					onSelect={onClose}
				/>
				{/* Visitors can compare plans even when the store has no prices to offer. */}
				<MenuLink
					label="Plans"
					href={PLANS_PATH}
					isSelected={pathname === PLANS_PATH}
					accessibilityHint={
						storeOffering?.hasFullOffering ? "Compare plans and store prices" : "Compare plan features and limits"
					}
					onSelect={onClose}
				/>
				<USER_MENU_ELEMENTS.Link label="What CarlNotes Is" href="/docs" isSelected={false} onSelect={onClose} />
				<MenuDivider />
				<MenuLink label="Log in" href="/sign-in" isSelected={false} onSelect={handleSessionLink} />
				<MenuLink label="Sign up" href="/sign-up?cta=menu" isSelected={false} onSelect={handleSessionLink} />
			</>
		)
	}
	return (
		<SharedUserMenuItems
			elements={USER_MENU_ELEMENTS}
			profile={toSessionProfileIdentity(session.user)}
			isAdmin={isAdminRole(session.user.role)}
			pathname={pathname === "/settings" ? "/account" : pathname}
			onNavigate={onClose}
			onPlayTutorial={onPlayTutorial}
			onSignOut={onSignOut}
			isSigningOut={isSigningOut}
			mentionsRow={<CommentMentionMenuRow onNavigate={onClose} />}
			updateBadges={userMenuUpdateBadges}
		/>
	)
}

export const USER_MENU_ELEMENTS: UserMenuElements = {
	Link: MenuLink,
	Action: ({ label, onSelect, isDisabled }) => (
		<Button
			variant="ghost"
			hasFullTouchTarget
			className={USER_MENU_BUTTON_CLASS}
			accessibilityLabel={label}
			disabled={isDisabled}
			onPress={onSelect}
		>
			{label === "Brew with Carl" ? (
				<YoutubePlayIcon size={16} />
			) : (
				<Icon as={LogOut} className="size-4 text-foreground" />
			)}
			<Text>{label}</Text>
		</Button>
	),
	Divider: MenuDivider,
}

// separate the same menu groups as the web
function MenuDivider() {
	return <View className="border-b border-separator" accessibilityElementsHidden />
}
