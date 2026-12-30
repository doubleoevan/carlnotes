import { describe, expect, test } from "bun:test"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { isManualScanShown, toTopicActionLayout, toTopicPostTopicAction, toTopicScanAction } from "./topicActions"

describe("shared Topic actions", () => {
	test("keep Skill update and ordinary Brew actions distinct through cancellation", () => {
		// Keep the familiar control on Topics without an assigned package.
		const topicAction = toTopicScanAction(false)
		expect(topicAction.label).toBe("Brew")
		expect(topicAction.runningLabel).toBe("Carl is Brewing…")
		expect(topicAction.stopLabel).toBe("Stop this Brew")

		// Label a Skill before, during and after a press.
		const skillAction = toTopicScanAction(true)
		expect(skillAction.label).toBe("Update")
		expect(skillAction.runningLabel).toBe("Carl is updating…")
		expect(skillAction.stopLabel).toBe("Stop this update")
		expect(skillAction.tooltip).toContain("Skill")
	})

	test("keeps Brew available to its owner and Team Up on the left", () => {
		const topic = toTestTopicResponse({ manualScansRemaining: 0 })
		const layout = toTopicActionLayout({ topic, isSignedIn: true, isBookmarkedView: false, isJoinable: false })
		expect(isManualScanShown(topic)).toBe(true)
		expect(layout).toMatchObject({
			isNewTopicCallToAction: false,
			isAddTopicToTeamOnLeft: true,
			isSubscribeInMenu: false,
		})
	})

	test("moves Team Up into the menu when a reader may join the owning team", () => {
		const topic = toTestTopicResponse({ isTopicOwner: false, manualScansRemaining: null })
		const layout = toTopicActionLayout({ topic, isSignedIn: true, isBookmarkedView: false, isJoinable: true })
		expect(layout).toMatchObject({
			isJoinOnLeft: true,
			isNewTopicCallToAction: true,
			isAddTopicToTeamInMenu: true,
			isAddTopicToTeamOnLeft: false,
			isSubscribeInMenu: true,
		})
	})

	test("does not offer a private Topic's follow or team assignment to another account", () => {
		const topic = toTestTopicResponse({ isTopicOwner: false, visibility: "private", manualScansRemaining: null })
		const layout = toTopicActionLayout({ topic, isSignedIn: true, isBookmarkedView: false, isJoinable: false })
		expect(layout).toMatchObject({
			isSubscribeInMenu: false,
			isAddTopicToTeamOnLeft: false,
			isAddTopicToTeamInMenu: false,
		})
	})

	test("leads a Topic Post's page with Join Team, Team Up, or Follow by the Topic page's rules", () => {
		// a reader on none of the owning team's rooms may join it
		const teamLink = { teamId: "team-1", name: "Espresso Club", avatarVersion: null }
		const joinableTopic = toTestTopicResponse({ isTopicOwner: false, roomTeams: [], teamLink })
		expect(toTopicPostTopicAction(joinableTopic, true)).toBe("join")

		// a signed-in reader who may share the Topic teams up, and a visitor follows it
		const publicTopic = toTestTopicResponse({ isTopicOwner: false, visibility: "public", teamLink: null })
		expect(toTopicPostTopicAction(publicTopic, true)).toBe("team-up")
		expect(toTopicPostTopicAction(publicTopic, false)).toBe("subscribe")

		// another account's private Topic offers neither
		const privateTopic = toTestTopicResponse({ isTopicOwner: false, visibility: "private", teamLink: null })
		expect(toTopicPostTopicAction(privateTopic, true)).toBeNull()
	})
})
