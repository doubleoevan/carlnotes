import type { TopicResponse } from "@carlnotes/contracts/topics"
import { SCAN_RUNNING_LABEL, STOP_SCAN_LABEL } from "./labels"

// Keep the action and its status together for each kind of Scan.
const TOPIC_SCAN_ACTION = {
	label: "Brew",
	runningLabel: SCAN_RUNNING_LABEL,
	stopLabel: STOP_SCAN_LABEL,
	tooltip: "Scan this topic for new findings",
} as const
const SKILL_SCAN_ACTION = {
	label: "Update",
	runningLabel: "Carl is updating…",
	stopLabel: "Stop this update",
	tooltip: "Check this Skill for new discoveries",
} as const

/** Use the package assignment even before the first Skill entry is published. */
export function toTopicScanAction(isSkillTopic: boolean): typeof TOPIC_SCAN_ACTION | typeof SKILL_SCAN_ACTION {
	return isSkillTopic ? SKILL_SCAN_ACTION : TOPIC_SCAN_ACTION
}

// what the action bar's layout depends on
export type TopicActionContext = {
	// undefined while the payload loads. the call-to-action skeleton shows in its place
	topic: TopicResponse | null | undefined
	isSignedIn: boolean
	isBookmarkedView: boolean
	// whether a team owns this topic and the user is on none of the teams that have it
	isJoinable: boolean
}

// where each control sits. the call to action holds the right, one control the left, and the actions menu the rest
export type TopicActionLayout = {
	isNewTopicCallToAction: boolean
	isJoinCallToAction: boolean
	isJoinOnLeft: boolean
	// where Follow, Team Up, and Share sit
	isSubscribeCallToAction: boolean
	isSubscribeInMenu: boolean
	isAddTopicToTeamOnLeft: boolean
	isAddTopicToTeamInMenu: boolean
	isShareOnLeft: boolean
}

/**
 * Returns where the topic's action bar puts each control.
 */
export function toTopicActionLayout({
	topic,
	isSignedIn,
	isBookmarkedView,
	isJoinable,
}: TopicActionContext): TopicActionLayout {
	// whoever may scan gets the scan button. any other signed-in user gets New Topic, and a visitor joins or follows
	const canScan = isManualScanShown(topic)
	const isNewTopicCallToAction = Boolean(topic) && isSignedIn && !canScan
	const isSubscribeCallToAction = !canScan && !isSignedIn && !isJoinable

	// a signed-in user who may join gets Join Team on the left. adding the topic to a team then moves into the menu
	const isJoinOnLeft = isNewTopicCallToAction && isJoinable
	const isAddTopicToTeamOffered = Boolean(topic && isAddTopicToTeamShown(topic, isSignedIn))
	const isAddTopicToTeamOnLeft = isAddTopicToTeamOffered && !isJoinOnLeft
	const isBookmarkScopeShown = isBookmarkedView && Boolean(topic?.isTeamMember)
	return {
		isNewTopicCallToAction,
		isJoinCallToAction: !canScan && !isSignedIn && isJoinable,
		isJoinOnLeft,
		isSubscribeCallToAction,
		isSubscribeInMenu: Boolean(topic && isSubscribeShown(topic) && !isSubscribeCallToAction),
		isAddTopicToTeamOnLeft,
		isAddTopicToTeamInMenu: isAddTopicToTeamOffered && isJoinOnLeft,
		isShareOnLeft: Boolean(topic) && !isBookmarkScopeShown && !isAddTopicToTeamOnLeft && !isJoinOnLeft,
	}
}

/**
 * Shows the manual Scan control when the account may scan this Topic.
 */
export function isManualScanShown(topic: TopicResponse | null | undefined): boolean {
	return topic?.manualScansRemaining != null
}

/**
 * Shows the subscription action for a visible Topic belonging to someone else.
 */
export function isSubscribeShown(topic: Pick<TopicResponse, "isTopicOwner" | "visibility">): boolean {
	return !topic.isTopicOwner && topic.visibility !== "private"
}

/**
 * Shows Team Up for a signed-in user who may share this Topic.
 */
export function isAddTopicToTeamShown(
	topic: Pick<TopicResponse, "isTopicOwner" | "visibility">,
	isSignedIn: boolean,
): boolean {
	return isSignedIn && !(topic.visibility === "private" && !topic.isTopicOwner)
}

/**
 * Returns whether a reader may join the team that owns a Topic: a team owns it and the reader is on none of the teams
 * that have it.
 */
export function isTeamJoinable(topic: Pick<TopicResponse, "roomTeams" | "teamLink">): boolean {
	return topic.roomTeams.length === 0 && topic.teamLink !== null
}

// what a follow or an unfollow of a Topic that failed says
export const SUBSCRIBE_FAILED_TEXT = "That didn't go through. Try again."

// the button a Topic Post's page leads with for its Topic
export type TopicPostTopicAction = "join" | "team-up" | "subscribe"

/**
 * Returns the button a Topic Post's page leads with for its Topic, by the Topic page's rules: Join Team for a reader
 * who may join its team, Team Up for a signed-in reader who may share it, and Follow for anyone else who may follow it.
 */
export function toTopicPostTopicAction(topic: TopicResponse, isSignedIn: boolean): TopicPostTopicAction | null {
	// Join Team for a reader who may join its team
	if (isTeamJoinable(topic)) {
		return "join"
	}
	// Team Up for a signed-in reader who may share it, and Follow for anyone else who may follow it
	if (isAddTopicToTeamShown(topic, isSignedIn)) {
		return "team-up"
	}
	return isSubscribeShown(topic) ? "subscribe" : null
}
