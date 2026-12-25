import { type DashboardPageName, isTeamDashboardPath, toDashboardPageLinks } from "@carlnotes/contracts/dashboards"
import { toPlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { toProfilePageTitle } from "@carlnotes/contracts/profilePage"
import { SCAN_CALENDAR_PATH } from "@carlnotes/contracts/scanCalendar"
import { toProfilePath } from "@carlnotes/contracts/seo"
import type { ComponentType, ReactNode } from "react"

// the same destination labels double as stable icon names in both platform adapters
type UserMenuIcon =
	| "Home"
	| "Topics"
	| "Specials"
	| "Café"
	| "Teams"
	| "Activity"
	| "Account"
	| "Calendar"
	| DashboardPageName
	| "Plans"
	| "Brew with Carl"
	| "What CarlNotes Is"
	| "Admin"
	| "Sign out"
export type UserMenuLinkProps = {
	label: UserMenuIcon
	// the row's words where they differ from its label, as the Café row's name the user
	text?: string
	href: string
	isSelected: boolean
	onSelect: () => void
	children?: ReactNode
}
// one account destination: its stable name, its words if they differ, its page, and the row whose badge it shows
type UserMenuDestination = Pick<UserMenuLinkProps, "label" | "text" | "href"> & {
	badgeLabel: "Profile" | "Teams" | "Activity" | null
}
export type UserMenuElements = {
	Link: ComponentType<UserMenuLinkProps>
	Action: ComponentType<{ label: UserMenuIcon; onSelect: () => void; isDisabled?: boolean }>
	Divider: ComponentType
}

/**
 * Shares menu destinations, labels, grouping, selection, and the Admin permission gate.
 */
export function UserMenuItems({
	elements,
	userId,
	username,
	isAdmin,
	pathname,
	onNavigate,
	onPlayTutorial,
	onSignOut,
	isSigningOut,
	renderBadge,
	mentionsRow,
}: {
	elements: UserMenuElements
	userId: string
	username: string
	isAdmin: boolean
	pathname: string
	onNavigate: () => void
	onPlayTutorial: () => void
	onSignOut: () => void
	isSigningOut?: boolean
	renderBadge?: (label: "Profile" | "Teams" | "Activity" | "Admin") => ReactNode
	// the row that opens the user's unseen Comment Mentions, after the account destinations
	mentionsRow?: ReactNode
}) {
	const { Link, Action, Divider } = elements
	// each destination with the row whose badge it shows. the profile page reads as the user's own Café
	const destinations: UserMenuDestination[] = [
		{ label: "Café", text: toProfilePageTitle(username), href: toProfilePath(userId), badgeLabel: "Profile" },
		{ label: "Teams", href: "/teams", badgeLabel: "Teams" },
		{ label: "Activity", href: "/activity", badgeLabel: "Activity" },
		{ label: "Account", href: "/account", badgeLabel: null },
		{ label: "Calendar", href: SCAN_CALENDAR_PATH, badgeLabel: null },
	]
	// the Dashboard pages: the user's own Topic and Podcast Dashboards, and Team Dashboard, which opens their first team's
	// and stays selected on any team's
	const dashboardDestinations: Pick<UserMenuLinkProps, "label" | "href" | "isSelected">[] = toDashboardPageLinks(
		userId,
	).map(({ dashboardKind, label, path }) => ({
		label,
		href: path,
		isSelected: dashboardKind === "teamDashboard" ? isTeamDashboardPath(pathname) : pathname === path,
	}))
	return (
		<>
			{/* main pages */}
			<Link label="Home" href="/" isSelected={pathname === "/"} onSelect={onNavigate} />
			<Link label="Topics" href="/topics" isSelected={pathname === "/topics"} onSelect={onNavigate} />
			<Link
				label="Specials"
				href="/specials"
				isSelected={!!toPlatformDashboardWindow(pathname)}
				onSelect={onNavigate}
			/>
			<Divider />
			{/* account destinations and their optional live counts */}
			{destinations.map(({ label, text, href, badgeLabel }) => (
				<Link key={label} label={label} text={text} href={href} isSelected={pathname === href} onSelect={onNavigate}>
					{badgeLabel && renderBadge?.(badgeLabel)}
				</Link>
			))}
			{mentionsRow}
			<Divider />
			{/* the Dashboard pages */}
			{dashboardDestinations.map(({ label, href, isSelected }) => (
				<Link key={label} label={label} href={href} isSelected={isSelected} onSelect={onNavigate} />
			))}
			<Divider />
			{/* plans and learning */}
			<Link label="Plans" href="/plans" isSelected={pathname === "/plans"} onSelect={onNavigate} />
			<Action
				label="Brew with Carl"
				onSelect={() => {
					onNavigate()
					onPlayTutorial()
				}}
			/>
			<Link label="What CarlNotes Is" href="/docs" isSelected={false} onSelect={onNavigate} />
			<Divider />
			{/* admin and session controls */}
			{isAdmin && (
				<Link label="Admin" href="/admin" isSelected={pathname === "/admin"} onSelect={onNavigate}>
					{renderBadge?.("Admin")}
				</Link>
			)}
			<Action label="Sign out" isDisabled={isSigningOut} onSelect={onSignOut} />
		</>
	)
}
