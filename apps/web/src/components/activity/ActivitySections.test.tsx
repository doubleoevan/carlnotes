// tests for the offers on the Activity page. each offer links to its own page, and an admin sees none on another
// user's page
import { afterEach, expect, test } from "bun:test"
import { UPDATE_STORY_TRANSFER_NOTICES } from "@carlnotes/core/lib/updateCountStoryFixtures"
import { setTransferNotices } from "@carlnotes/core/stores/transferNoticeStore"
import { renderWithRouter } from "@/components/chat/renderWithRouter"
import { ActivitySections } from "./ActivitySections"

afterEach(() => setTransferNotices([]))

// render the Activity page of somebody without a follow or an invite
function renderActivitySections(isOwnView: boolean): Promise<string> {
	return renderWithRouter(
		<ActivitySections activity={{ subscriptions: [], invites: [] }} isOwnView={isOwnView} onReload={() => {}} />,
		"/activity",
	)
}

test("a user's own page lists each offer with a link to the offer's page", async () => {
	expect(await renderActivitySections(true)).not.toContain("Inspection offers")
	setTransferNotices(UPDATE_STORY_TRANSFER_NOTICES)
	const activityHtml = await renderActivitySections(true)
	expect(activityHtml).toContain("Inspection offers")
	expect(activityHtml).toContain('href="/invite/transfer-open"')
	expect(activityHtml).toContain("Open until October 28, 2026")

	// an offer of a private repository doesn't name the repository, and an ended offer has no end date
	expect(activityHtml).toContain("the Code Quality inspection of a private repository")
	expect(activityHtml.match(/Open until/g)).toHaveLength(2)
})

test("an admin who reads another user's page doesn't see the admin's own offers", async () => {
	setTransferNotices(UPDATE_STORY_TRANSFER_NOTICES)
	expect(await renderActivitySections(false)).not.toContain("transfer-open")
})
