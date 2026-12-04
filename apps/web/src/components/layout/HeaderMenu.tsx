// the header's mobile-only hamburger menu

import { toPlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { cn } from "@carlnotes/nightshift/classNames"
import { useLocation } from "@tanstack/react-router"
import { Coffee, Columns3Cog, Laptop, LogIn, Menu, Moon, Sun, UserPlus } from "lucide-react"
import { useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { MenuTriggerUpdateCountBadge } from "@/components/common/UpdateCountBadge"
import { DASHBOARD_PAGE_ICONS } from "@/components/dashboard/dashboardPageIcons"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { signOutAndReload } from "@/components/session/signOut"
import { type TopicTutorialVideoOpener, TopicTutorialVideoOption } from "@/components/topic/TopicTutorialVideoDialog"
import { MENU_DIVIDER_CLASS, MENU_OPTION_CLASS, MENU_OPTION_SELECTED_CLASS } from "@/lib/styleClasses"
import { toSafeRedirectPath } from "@/lib/utils"
import { UserMenuItems } from "./UserMenu"

// the size the count pills shrink to in the hamburger menu's corner
const MENU_BADGE_CLASS = "h-4 min-w-4 text-[0.625rem]"
const SpecialsIcon = DASHBOARD_PAGE_ICONS.topicDashboard

/**
 * The mobile-only hamburger menu shows the theme toggle above visitor links or the signed-in user's menu items.
 * Its trigger is hidden without JavaScript, where the header keeps its links.
 */
export function HeaderMenu({
	isDark,
	onToggleTheme,
	isSignedIn,
	isAdmin,
	userId,
	onPlayTopicTutorialVideo,
}: {
	isDark: boolean
	onToggleTheme: () => void
	isSignedIn: boolean
	isAdmin: boolean
	userId: string
	onPlayTopicTutorialVideo: (opener: TopicTutorialVideoOpener) => void
}) {
	// the path highlights the open page's option, and sends the login back to where the visitor started
	const pathname = useLocation({ select: (location) => location.pathname })
	// controlled so every item click closes the menu, including navigation and sign-out
	const [isMenuOpen, setIsMenuOpen] = useState(false)
	const closeMenu = (): void => {
		setIsMenuOpen(false)
	}

	// sign out and refresh the page
	const handleSignOut = (): void => {
		closeMenu()
		void signOutAndReload()
	}

	// close the menu and play the video on making a topic in its dialog
	const handlePlayTopicTutorialVideo = (): void => {
		closeMenu()
		onPlayTopicTutorialVideo("mobile-menu")
	}

	return (
		<Popover open={isMenuOpen} onOpenChange={setIsMenuOpen}>
			{/* the trigger shows on a narrow screen with JavaScript alone, which opens the menu */}
			<PopoverTrigger className="relative hidden size-11 place-items-center rounded-md hover:bg-white/10 max-sm:scripted:grid">
				{/* the trigger's name and the one unread count badged on the menu trigger */}
				<MenuTriggerUpdateCountBadge
					name="Menu"
					className="absolute top-1 right-1"
					countBadgeClassName={MENU_BADGE_CLASS}
				/>
				<Menu className="size-5" />
			</PopoverTrigger>
			<PopoverContent align="end" className="w-52" bodyClassName="p-1">
				<button
					type="button"
					onClick={() => {
						onToggleTheme()
						closeMenu()
					}}
					className={MENU_OPTION_CLASS}
				>
					{isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
					{isDark ? "Light mode" : "Dark mode"}
				</button>
				{/* topics and plans move into the user menu once signed in */}
				{!isSignedIn && (
					<>
						{/* the video on making a topic, which plays in a dialog */}
						<TopicTutorialVideoOption onSelect={handlePlayTopicTutorialVideo} />
						<AnchorLink
							href="/"
							onClick={closeMenu}
							aria-current={pathname === "/" ? "page" : undefined}
							className={cn(MENU_OPTION_CLASS, pathname === "/" && MENU_OPTION_SELECTED_CLASS)}
						>
							<Laptop className="size-4" />
							Home
						</AnchorLink>
						<AnchorLink
							href="/topics"
							onClick={closeMenu}
							aria-current={pathname === "/topics" ? "page" : undefined}
							className={cn(MENU_OPTION_CLASS, pathname === "/topics" && MENU_OPTION_SELECTED_CLASS)}
						>
							<Coffee className="size-4" />
							Topics
						</AnchorLink>
						<AnchorLink
							href="/specials"
							onClick={closeMenu}
							aria-current={toPlatformDashboardWindow(pathname) ? "page" : undefined}
							className={cn(MENU_OPTION_CLASS, !!toPlatformDashboardWindow(pathname) && MENU_OPTION_SELECTED_CLASS)}
						>
							<SpecialsIcon className="size-4" />
							Specials
						</AnchorLink>
						<AnchorLink
							href="/plans"
							onClick={closeMenu}
							aria-current={pathname === "/plans" ? "page" : undefined}
							className={cn(MENU_OPTION_CLASS, pathname === "/plans" && MENU_OPTION_SELECTED_CLASS)}
						>
							<Columns3Cog className="size-4" />
							Plans
						</AnchorLink>
					</>
				)}
				{isSignedIn ? (
					// the user menu items form the block below a horizontal divider
					<>
						<div className={MENU_DIVIDER_CLASS} />
						<UserMenuItems
							userId={userId}
							isAdmin={isAdmin}
							onNavigate={closeMenu}
							onPlayTopicTutorialVideo={() => onPlayTopicTutorialVideo("mobile-menu")}
							onSignOut={handleSignOut}
						/>
					</>
				) : (
					<>
						{/* the sign-in link, which crawlers do not follow */}
						<AnchorLink
							href={`/login?next=${encodeURIComponent(toSafeRedirectPath(pathname))}`}
							rel="nofollow"
							onClick={closeMenu}
							className={MENU_OPTION_CLASS}
						>
							<LogIn className="size-4" />
							Log in
						</AnchorLink>
						{/* use the primary color as a call to action. cta names the button for analytics */}
						<AnchorLink
							href="/signup?cta=menu"
							rel="nofollow"
							onClick={closeMenu}
							className={cn(MENU_OPTION_CLASS, "bg-primary text-primary-foreground hover:bg-primary/90")}
						>
							<UserPlus className="size-4" />
							Sign up
						</AnchorLink>
					</>
				)}
			</PopoverContent>
		</Popover>
	)
}
