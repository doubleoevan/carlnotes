import { expect, test } from "bun:test"
import { PageActionMenu, type PageActionOption } from "@carlnotes/core/components/PageActionMenu"
import { type UserMenuElements, UserMenuItems } from "@carlnotes/core/components/UserMenuItems"
import { UPDATE_STORY_MENU_BADGES } from "@carlnotes/core/lib/updateCountStoryFixtures"
import { toMenuTriggerLabel } from "@carlnotes/core/lib/updateCounts"
import { act } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { renderTestHook } from "@/lib/hookTestHarness"

// exercise the actual shared composition through tiny DOM controls
function Option({ label, isDisabled, onSelect }: PageActionOption<string>) {
	return (
		<button type="button" disabled={isDisabled} onClick={onSelect}>
			{label}
		</button>
	)
}

test("global actions remain available and close their menu before opening another form", async () => {
	const calls: string[] = []
	const harness = await renderTestHook(
		() => null,
		() => (
			<PageActionMenu
				icons={{ Plus: "plus", Bot: "bot", Flag: "flag" }}
				Option={Option}
				onNewTopic={() => calls.push("new")}
				onAddToAi={() => calls.push("ai")}
				onReport={() => calls.push("report")}
				onClose={() => calls.push("close")}
			/>
		),
	)
	try {
		const buttons = Array.from(harness.container.querySelectorAll("button"))
		expect(buttons.map((button) => button.textContent)).toEqual(["New topic", "Add to AI", "Report issue"])
		await act(async () => {
			buttons[0]?.click()
			buttons[1]?.click()
			buttons[2]?.click()
		})
		expect(calls).toEqual(["close", "new", "close", "ai", "close", "report"])
	} finally {
		await harness.close()
	}
})

test("pages with a New Topic button omit only that duplicate menu action", () => {
	const html = renderToStaticMarkup(
		<PageActionMenu
			icons={{ Plus: "plus", Bot: "bot", Flag: "flag" }}
			Option={Option}
			hasNewTopicButton
			onNewTopic={() => {}}
			onAddToAi={() => {}}
			onClose={() => {}}
		/>,
	)
	expect(html).not.toContain("New topic")
	expect(html).toContain("Add to AI")
	expect(html).not.toContain("Report issue")
})

// preserve selected destinations and permission gates in both menu adapters
const USER_MENU_ELEMENTS: UserMenuElements = {
	Link: ({ label, text, href, isSelected, updateBadges }) => (
		<a href={href} aria-current={isSelected ? "page" : undefined}>
			{updateBadges ? toMenuTriggerLabel(text ?? label, updateBadges) : (text ?? label)}
		</a>
	),
	Action: ({ label }) => <button type="button">{label}</button>,
	Divider: () => <hr />,
}
const USER_MENU_PROPS = {
	elements: USER_MENU_ELEMENTS,
	profile: { userId: "reader", username: "Reader", avatarVersion: null, avatarSource: null },
	onNavigate: () => {},
	onPlayTutorial: () => {},
	onSignOut: () => {},
}

test("the common navigation selects the current account, names the user's Café, and hides admin from non-admins", () => {
	const accountMenuHtml = renderToStaticMarkup(
		<UserMenuItems {...USER_MENU_PROPS} pathname="/account" isAdmin={false} />,
	)
	expect(accountMenuHtml).toContain('href="/account" aria-current="page"')
	expect(accountMenuHtml).toContain('<a href="/profiles/reader">Reader Café</a>')
	expect(accountMenuHtml).not.toContain('href="/admin"')
	expect(renderToStaticMarkup(<UserMenuItems {...USER_MENU_PROPS} pathname="/account" isAdmin />)).toContain(
		'href="/admin"',
	)
})

test("menu links announce only their own updates and clear Activity when the last invitation goes away", () => {
	const noActivityUpdates = { chatMentions: [], noteBadges: [], invites: [] }
	const menuWithInvites = renderToStaticMarkup(
		<UserMenuItems {...USER_MENU_PROPS} pathname="/activity" isAdmin updateBadges={UPDATE_STORY_MENU_BADGES} />,
	)
	expect(menuWithInvites).toContain(">Reader Café, 2 chats for you</a>")
	expect(menuWithInvites).toContain(">Teams, 1 unread note change</a>")
	expect(menuWithInvites).toContain('href="/activity" aria-current="page">Activity, 1 topic invite</a>')
	expect(menuWithInvites).toContain(">Admin, 12 open reports</a>")
	expect(menuWithInvites).toContain(">Account</a>")

	// keep the Teams count when invitations clear and the Admin row disappears
	const menuWithoutInvites = renderToStaticMarkup(
		<UserMenuItems
			{...USER_MENU_PROPS}
			pathname="/activity"
			isAdmin={false}
			updateBadges={{ ...UPDATE_STORY_MENU_BADGES, Activity: noActivityUpdates }}
		/>,
	)
	expect(menuWithoutInvites).toContain('href="/activity" aria-current="page">Activity</a>')
	expect(menuWithoutInvites).toContain(">Teams, 1 unread note change</a>")
	expect(menuWithoutInvites).not.toContain("open reports")
})

test("the menu's Dashboard section holds exactly the three Dashboard page links between dividers", () => {
	const dashboardMenuHtml = renderToStaticMarkup(
		<UserMenuItems {...USER_MENU_PROPS} isAdmin={false} pathname="/profiles/reader/specials/podcasts" />,
	)
	const [mainPages, , dashboardSection] = dashboardMenuHtml.split("<hr/>")
	expect(mainPages).toBe('<a href="/">Home</a><a href="/topics">Topics</a><a href="/specials">Specials</a>')
	expect(dashboardSection).toBe(
		'<a href="/profiles/reader/specials/topics">Topic Specials</a>' +
			'<a href="/profiles/reader/specials/podcasts" aria-current="page">Podcast Specials</a>' +
			'<a href="/teams/specials">Team Specials</a>',
	)
})
