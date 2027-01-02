// the waiting updates both component browsers show on the update count badge: two chat mentions in a topic's chat
// room, a note on the topic and one on the team's page, one topic invitation, and more mentions than the badge counts
import type { ChatMention, ChatRoom } from "@carlnotes/contracts/chat"
import type { TopicInviteBadge } from "@carlnotes/contracts/invites"
import type { NoteBadge } from "@carlnotes/contracts/notes"
import type { TransferNotice } from "@carlnotes/contracts/topicTransfers"

// the topic and the team every fixture sits on
export const UPDATE_STORY_TOPIC_ID = "topic-llm-tooling"
const UPDATE_STORY_TEAM_ID = "team-reading-club"

// two chat mentions in the topic's chat room, one of them a reply
export const UPDATE_STORY_CHAT_MENTIONS: ChatMention[] = [
	{
		teamId: UPDATE_STORY_TEAM_ID,
		chatMessageId: 101,
		authorUsername: "carlos",
		isReply: false,
		excerpt: "@vienna have you tried the new eval runner?",
	},
	{
		teamId: UPDATE_STORY_TEAM_ID,
		chatMessageId: 102,
		authorUsername: "evan",
		isReply: true,
		excerpt: "Agreed, the tracing view saves an hour a week.",
	},
]

// one note on the topic with an edit and two comments, and one on the team's page with a comment
export const UPDATE_STORY_NOTE_BADGES: NoteBadge[] = [
	{
		noteId: "note-eval-checklist",
		topicId: UPDATE_STORY_TOPIC_ID,
		teamId: null,
		teamIds: [UPDATE_STORY_TEAM_ID],
		noteName: "Eval checklist",
		pageName: "LLM tooling",
		unreadEdits: 1,
		unreadComments: 2,
	},
	{
		noteId: "note-reading-list",
		topicId: null,
		teamId: UPDATE_STORY_TEAM_ID,
		teamIds: [UPDATE_STORY_TEAM_ID],
		noteName: "Reading list",
		pageName: "Reading Club",
		unreadEdits: 0,
		unreadComments: 1,
	},
]

// one invitation to subscribe to a topic
export const UPDATE_STORY_TOPIC_INVITES: TopicInviteBadge[] = [
	{ inviteId: "invite-rust", topicId: "topic-rust", topicName: "Rust in production", inviterUsername: "carlos" },
]

// a new offer, an opened offer of a private repository, and the user's own offer after its takeover
export const UPDATE_STORY_TRANSFER_NOTICES: TransferNotice[] = [
	{
		offerToken: "transfer-open",
		otherPersonName: "evan",
		repositoryName: "roastery-labs/bean-market",
		inspectionKinds: ["performance", "security"],
		offerOutcome: null,
		offerExpiresAt: "2026-10-28T09:00:00.000Z",
		isNew: true,
	},
	{
		offerToken: "transfer-opened",
		otherPersonName: "carlos",
		repositoryName: null,
		inspectionKinds: ["quality"],
		offerOutcome: null,
		offerExpiresAt: "2026-10-20T09:00:00.000Z",
		isNew: false,
	},
	{
		offerToken: "transfer-accepted",
		otherPersonName: "jo@example.com",
		repositoryName: "roastery-labs/grinder",
		inspectionKinds: ["performance", "quality", "upgrades"],
		offerOutcome: "accepted",
		offerExpiresAt: "2026-10-28T09:00:00.000Z",
		isNew: true,
	},
]

// twelve chat mentions, more than the count and the tooltip or the sheet show
export const UPDATE_STORY_MANY_CHAT_MENTIONS: ChatMention[] = Array.from({ length: 12 }, (_, index) => ({
	teamId: UPDATE_STORY_TEAM_ID,
	chatMessageId: 200 + index,
	authorUsername: index % 2 === 0 ? "carlos" : "evan",
	isReply: index % 3 === 0,
	excerpt: `Question ${index + 1} about the eval runner`,
}))

// the topic's chat room as the chat panel last read it, holding the two chat mentions and no members
export const UPDATE_STORY_TOPIC_CHAT_ROOM: ChatRoom = {
	teamId: UPDATE_STORY_TEAM_ID,
	topicId: UPDATE_STORY_TOPIC_ID,
	name: "LLM tooling",
	teamName: "Reading Club",
	teamAvatarVersion: null,
	chatMentions: UPDATE_STORY_CHAT_MENTIONS,
	chatRoomMembers: [],
}

// show distinct counts for each menu destination in the mobile story and the shared menu test
export const UPDATE_STORY_MENU_BADGES = {
	Profile: { chatMentions: UPDATE_STORY_CHAT_MENTIONS, noteBadges: [], invites: [] },
	Teams: {
		chatMentions: [],
		noteBadges: UPDATE_STORY_NOTE_BADGES.filter((noteBadge) => noteBadge.teamId !== null),
		invites: [],
	},
	Activity: { chatMentions: [], noteBadges: [], invites: UPDATE_STORY_TOPIC_INVITES },
	Admin: { chatMentions: [], noteBadges: [], invites: [], openReportCount: 12 },
}
