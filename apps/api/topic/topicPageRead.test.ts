// topic page read tests: the read says a topic widget shows only a public topic whose owner is under no admin block
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { Visibility } from "@carlnotes/contracts/enums"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { toTestPageHead } from "../pageReadTestFixtures"
import * as pageHead from "../share/pageHead"
import * as uncheckedImageOverlays from "../uncheckedImageOverlays"
import * as accessibleFindings from "./accessibleFindings"
import * as helpers from "./helpers"
import { readTopicPageRead } from "./topicPageRead"
import * as topics from "./topics"

// the owner's admin block the stubbed topic read with its owner returns, null for none
let ownerAdminBlockedAt: string | null

// the head and the image overlay stubbed, the owner's admin block read from the stubbed topic read with its owner,
// and the pool stubbed so no other query reaches a database
beforeEach(() => {
	ownerAdminBlockedAt = null
	spyOn(pageHead, "toTopicPageHeadFromRows").mockReturnValue(toTestPageHead("Coffee"))
	spyOn(uncheckedImageOverlays, "overlayUncheckedTopicImage").mockImplementation(async (topicPage) => topicPage)
	spyOn(accessibleFindings, "loadTopicWithOwner").mockImplementation(
		async () => ({ owner: { adminBlockedAt: ownerAdminBlockedAt } }) as accessibleFindings.TopicWithOwner,
	)
	stubConnectionPool(() => [])
})

// the connection pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// stub the page load of a topic the reader may open, with its visibility
function stubOpenTopicPage(visibility: Visibility): void {
	const topicPage = { id: "topic-1", visibility } as TopicResponse
	spyOn(topics, "loadTopicPageWithHeadRows").mockResolvedValue({
		topicPage,
		topicHeadRows: {} as never,
	})
}

test("a public topic whose owner is under no admin block shows in a widget", async () => {
	stubOpenTopicPage("public")
	const topicPageRead = await readTopicPageRead({ userId: "user-1", topicId: "topic-1" })
	expect(topicPageRead?.isTopicWidgetShown).toBe(true)
})

test("an invite or private topic the reader may open never shows in a widget", async () => {
	for (const visibility of ["invite", "private"] as const) {
		stubOpenTopicPage(visibility)
		const topicPageRead = await readTopicPageRead({ userId: "user-1", topicId: "topic-1" })
		expect(topicPageRead?.isTopicWidgetShown).toBe(false)
	}
})

test("a public topic whose owner is under an admin block never shows in a widget", async () => {
	ownerAdminBlockedAt = "2026-12-01 00:00:00"
	stubOpenTopicPage("public")
	const topicPageRead = await readTopicPageRead({ userId: "user-1", topicId: "topic-1" })
	expect(topicPageRead?.isTopicWidgetShown).toBe(false)
})

test("a topic the reader may not open never shows in a widget", async () => {
	// the page load finds nothing the reader may open, and the head and gate still read
	spyOn(topics, "loadTopicPageWithHeadRows").mockResolvedValue(null)
	spyOn(pageHead, "loadTopicPageHead").mockResolvedValue(toTestPageHead("Coffee"))
	spyOn(helpers, "loadTopicGateResponse").mockResolvedValue(null)
	const topicPageRead = await readTopicPageRead({ userId: "user-1", topicId: "topic-1" })
	expect(topicPageRead?.topic).toBeNull()
	expect(topicPageRead?.isTopicWidgetShown).toBe(false)
})
