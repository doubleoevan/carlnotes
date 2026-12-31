import { type DashboardPageName, isTeamDashboardPath, toDashboardPageLinks } from "@carlnotes/contracts/dashboards"
import { toPlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { toProfilePageTitle } from "@carlnotes/contracts/profilePage"
import type { ProfileIdentity } from "@carlnotes/contracts/profiles"
import { SCAN_CALENDAR_PATH } from "@carlnotes/contracts/scanCalendar"
import { toProfilePath } from "@carlnotes/contracts/seo"
import type { ComponentType, ReactNode } from "react"
import type { UserMenuBadgeLabel } from "../hooks/useUpdateCounts"
import type { UpdateBadges } from "../lib/updateCounts"

// the same destination labels double as stable icon names in both platform adapters
type UserMenuIcon =
	| "Home"
	| "Topics"
	| "Specials"
	| "Profile"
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
	// show the user's profile title in place of the fixed menu label
	text?: string
	profile?: ProfileIdentity
	href: string
	isSelected: boolean
	onSelect: () => void
	updateBadges?: UpdateBadges
}
type UserMenuDestination = Pick<UserMenuLinkProps, "label" | "text" | "href" | "profile" | "updateBadges">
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
	profile,
	isAdmin,
	pathname,
	onNavigate,
	onPlayTutorial,
	onSignOut,
	isSigningOut,
	updateBadges,
	mentionsRow,
}: {
	elements: UserMenuElements
	profile: ProfileIdentity
	isAdmin: boolean
	pathname: string
	onNavigate: () => void
	onPlayTutorial: () => void
	onSignOut: () => void
	isSigningOut?: boolean
	updateBadges?: Record<UserMenuBadgeLabel, UpdateBadges>
	// the row that opens the user's unseen Comment Mentions, after the account destinations
	mentionsRow?: ReactNode
}) {
	const { Link, Action, Divider } = elements
	// match each account link to its updates, including the profile under the user's name
	const accountDestinations: UserMenuDestination[] = [
		{
			label: "Profile",
			profile,
			text: toProfilePageTitle(profile.username),
			href: toProfilePath(profile.userId),
			updateBadges: updateBadges?.Profile,
		},
		{ label: "Teams", href: "/teams", updateBadges: updateBadges?.Teams },
		{ label: "Activity", href: "/activity", updateBadges: updateBadges?.Activity },
		{ label: "Account", href: "/account" },
		{ label: "Calendar", href: SCAN_CALENDAR_PATH },
	]
	// the Dashboard pages: the user's own Topic and Podcast Dashboards, and Team Dashboard, which opens their first team's
	// and stays selected on any team's
	const dashboardDestinations: Pick<UserMenuLinkProps, "label" | "href" | "isSelected">[] = toDashboardPageLinks(
		profile.userId,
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
			{accountDestinations.map((accountDestination) => (
				<Link
					key={accountDestination.label}
					{...accountDestination}
					isSelected={pathname === accountDestination.href}
					onSelect={onNavigate}
				/>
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
				<Link
					label="Admin"
					href="/admin"
					isSelected={pathname === "/admin"}
					onSelect={onNavigate}
					updateBadges={updateBadges?.Admin}
				/>
			)}
			<Action label="Sign out" isDisabled={isSigningOut} onSelect={onSignOut} />
		</>
	)
}
