// the small request and response shapes the routes share and the route contracts freeze: the query and param schemas
// the api validates with, the one-field bodies a write returns, and the lines and events the chat streams send

import { z } from "zod"
import { cardsPageQuery, optionalCardsPageNumber, pagedQuery } from "./cardPages"
import { chatConversation, chatRoomMessage, SUGGESTED_REPLY_CHARS } from "./chat"
import { podcastEpisodeSpeakers } from "./enums"
import { TAG_MATCH_MODES } from "./findings"
import { topicInviteBadge } from "./invites"
import { tableQuery } from "./pagination"
import { chatToolCallPayload } from "./payloads"
import { PODCAST_EPISODE_CHAPTER_POSITION_MAX } from "./podcastEpisodes"
import { socialId } from "./social"
import { proposeTopicEditPayload, topicDraftPayload } from "./topicPayloads"
import { TOPIC_FEED_KINDS } from "./topics"

// continue a notes page by cursor or select a linked note by id
export const notesQuery = tableQuery.extend({ cursor: z.string().optional(), noteId: z.string().optional() })

// a note comment thread's page: the cursor of the older comments it reads
export const noteCommentsQuery = z.object({ cursor: z.string().optional() })

// what a write returns
export const okResponse = z.object({ ok: z.literal(true) })

// the kinds of Topic that a feed keeps, with commas between
const topicFeedKindsQuery = z
	.string()
	.refine((joinedTopicFeedKinds) =>
		joinedTopicFeedKinds
			.split(",")
			.every((topicFeedKind) => (TOPIC_FEED_KINDS as readonly string[]).includes(topicFeedKind)),
	)

// the topic feed's query: every finding or the unread ones, each paged section's page, the tag filters, the trending
// sort, and the kinds of Topic it keeps
export const topicFeedQuery = z.object({
	all: z.enum(["true", "false"]).optional(),
	yours: optionalCardsPageNumber,
	subscribed: optionalCardsPageNumber,
	tags: z.union([z.string(), z.array(z.string())]).optional(),
	mode: z.enum(TAG_MATCH_MODES).optional(),
	trending: z.literal("1").optional(),
	topicKind: topicFeedKindsQuery.optional(),
})

// the query of one page of topic cards, with the kinds of Topic that the page keeps
export const topicCardsPageQuery = cardsPageQuery.extend({ topicKind: topicFeedKindsQuery.optional() })

// the topic page read's query: the zero-based page of the Topic Posts it holds, the first if it names none, and whether
// the read leaves an owner's invite list for a read of its own. every read holds the newest page of scans, so the
// scans flag changes nothing
export const topicPageReadQuery = z.object({
	...pagedQuery.shape,
	topicPostsPage: optionalCardsPageNumber,
	scans: z.literal("newest").optional(),
})

// the topic page's query: the page read's query, a poll while a scan runs, and the related topics left out for a
// client that reads them in a read of their own
export const topicPageQuery = topicPageReadQuery.extend({
	poll: z.literal("1").optional(),
	related: z.literal("separate").optional(),
})

// a season or podcast episode number from a url, and the queries and params the podcast routes read
const podcastSeasonOrEpisodeNumberParam = z.coerce.number().pipe(z.int32().positive())
// a season read, filtered to the podcast episodes with a ready film for a released mobile build's films list
export const seasonPodcastEpisodesQuery = z.object({
	page: optionalCardsPageNumber,
	season: podcastSeasonOrEpisodeNumberParam,
	hasVideo: z.enum(["true", "false"]).optional(),
})
export const podcastEpisodePageParam = z.object({
	id: z.string(),
	season: podcastSeasonOrEpisodeNumberParam,
	episodeNumber: podcastSeasonOrEpisodeNumberParam,
})
export const podcastEpisodeChapterParam = z.object({
	id: z.string(),
	position: z.coerce.number().int().min(0).max(PODCAST_EPISODE_CHAPTER_POSITION_MAX),
})
export const nextUnplayedPodcastEpisodeQuery = z.object({ topicId: z.string().optional() })

// A cursor alone must never fall back to the legacy full conversation.
export const chatConversationQuery = z.object({
	paged: z.literal("1").optional(),
	before: socialId.optional(),
})

// the chat room list's query: the cursor of the older topic chat rooms, the topics the user has open, whose chat rooms
// the first page lists however old they are, and a flag that app version 0.1.0 sends and the list ignores
export const chatRoomsQuery = z.object({
	cursor: z.string().max(512).optional(),
	openTopicIds: z.string().max(512).optional(),
	openTeamIds: z.string().max(512).optional(),
	sharedMembers: z.literal("1").optional(),
})

// the chat room routes' queries: the page before a message id, the ids to preview, and the id to resume after
export const chatRoomMessagesQuery = z.object({ before: z.string().optional() })
export const chatRoomLinkPreviewsQuery = z.object({ ids: z.string() })
export const chatRoomEventsQuery = z.object({ after: z.string().optional() })

// the addable topics query: the team whose topics are left out
export const addableTopicsQuery = z.object({ excludeTeam: z.string().optional() })

// the queries the activity, billing state, and team name check routes read
export const userIdQuery = z.object({ userId: z.string().optional() })
export const teamNameQuery = z.object({ name: z.string() })

// what stopping a scan returns: whether one was running
export const stopScanResponse = z.object({ status: z.enum(["idle", "stopped"]) })

// what an attachment upload returns
export const topicAttachmentUploadResponse = z.object({ id: z.string(), filename: z.string() })

// what the app sign-up gate's challenge returns
export const appSignupChallengeResponse = z.object({ challenge: z.string() })

// the pending topic invitations, as the badge poll reads them
export const topicInviteBadgesQuery = z.object({ cursor: z.string().min(1).max(512).optional() })
export const topicInviteBadgesResponse = z.array(topicInviteBadge)

// the conversation with its topic draft parsed through the draft payload
export const chatConversationResponse = chatConversation.extend({ topicDraft: topicDraftPayload.optional() })

// the topic tool calls a chat turn sends
export const topicToolCalls = z.object({
	topicSaves: z.array(z.string()),
	topicSaveRejections: z.array(z.string()),
	topicDraft: topicDraftPayload.optional(),
	createdTopicId: z.string().optional(),
	isNewTopicChatOpened: z.boolean().optional(),
	proposedTopicEdit: proposeTopicEditPayload.optional(),
	isTopicEditCancelled: z.boolean().optional(),
	chatToolCalls: z.array(chatToolCallPayload).optional(),
})

// one line of the chat reply stream
export const chatReplyLine = z.discriminatedUnion("type", [
	z.object({ type: z.literal("text"), text: z.string() }),
	z.object({ type: z.literal("speaker"), speaker: z.enum(podcastEpisodeSpeakers) }),
	z.object({ type: z.literal("toolCalls"), toolCalls: topicToolCalls }),
	z.object({ type: z.literal("failed") }),
	// the reply's end, written once the turn's row, proposal, and draft are saved
	z.object({ type: z.literal("saved") }),
	// one suggested reply, after the saved line. a released client skips both lines
	z.object({ type: z.literal("suggestedReply"), suggestedReply: z.string().max(SUGGESTED_REPLY_CHARS) }),
])

// what a chat room shows every member after a tool call
export const roomTopicToolCalls = topicToolCalls
	.pick({ topicSaves: true, topicSaveRejections: true, proposedTopicEdit: true, isTopicEditCancelled: true })
	.extend({ proposedToUserId: z.string().optional() })

// the events a room stream sends: a message, the tool calls, and a ping
export const chatRoomEvent = z.discriminatedUnion("event", [
	z.object({ event: z.literal("message"), data: chatRoomMessage }),
	z.object({ event: z.literal("topicToolCalls"), data: roomTopicToolCalls }),
	z.object({ event: z.literal("ping") }),
])

// the params most routes take
export const idParam = z.object({ id: z.string() })
export const idAndTeamParam = z.object({ id: z.string(), teamId: z.string() })
export const idAndAttachmentParam = z.object({ id: z.string(), attachmentId: z.string() })
export const idAndUserParam = z.object({ id: z.string(), userId: z.string() })
export const idAndFindingParam = z.object({ id: z.string(), findingId: z.string() })
export const userIdParam = z.object({ userId: z.string() })
export const multipartFile = (fieldName: string): z.ZodType => z.object({ [fieldName]: z.any() })

// a recording's multipart post: its voice chat page as json beside the recording's file
export const voiceRecordingMultipart = z.object({ page: z.string(), recording: z.any() })
