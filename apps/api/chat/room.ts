import type { ChatRoomAttachmentRejection } from "@carlnotes/contracts/chat"
import { hasAllMention, hasModelMention, isModelChatMessage } from "@carlnotes/contracts/chatMentions"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { ChatAttachment } from "@carlnotes/contracts/payloads"
import { db } from "@carlnotes/db"
import type { CustomerChat } from "@carlnotes/db/inspectionChat"
import { chatRoomMessages } from "@carlnotes/db/schema/chat"
import {
	isBudgetRejection,
	MODEL_CHAT_TURN_FAILED_REJECTION,
	readSecurityChatPrices,
	SPENT_BUDGET_REJECTION,
} from "@carlnotes/models/models"
import { reserveUserSpend, type SpendReservation, toReleaseOnFailure } from "@carlnotes/models/spendReservations"
import { maxChatTurnDollars, toAttachmentChars } from "@carlnotes/pipeline/chat/chatTurnCost"
import { startChatMentionPushWorkflow } from "@carlnotes/pipeline/temporalClient"
import { trackEvent } from "@carlnotes/server/analytics"
import { reportError } from "@carlnotes/server/monitoring"
import { encryptChatText } from "@carlnotes/server/privateText"
import { and, eq } from "drizzle-orm"
import { trackBackgroundWork } from "../backgroundWork"
import type { AnalyticsProperties } from "../currentUser"
import { roomWorkSignal } from "../drain"
import { loadUsername } from "../usernames"
import { FREE_USER_CHAT_REJECTION_ERRORS, loadFreeUserChatRejection } from "./chatTurnAuthorization"
import { saveLinkPreviews } from "./linkPreviews"
import { CHAT_MENTION_EXCERPT_LENGTH, saveChatMentions } from "./mentions"
import { loadChatRoom, toTopicFilter } from "./roomAccess"
import { prepareChatRoomAttachments, storeChatRoomAttachment } from "./roomAttachments"
import { loadModelRoomQuestionChars } from "./roomQuestion"
import { notifyChatRoomMessage } from "./roomStream"
import { postModelRejection, runModelChatRoomTurn } from "./roomTurns"

// what a post reports with, whether the chat message was spoken, which marks it and carl's reply, and the time zone of
// the poster's device, which a schedule edit that the chat message agrees to reads in
export type PostChatRoomMessageOptions = {
	customerChat?: CustomerChat
	analyticsProperties?: AnalyticsProperties
	isSpoken?: boolean
	deviceTimeZone?: string
}

/**
 * Post a chat message into the chatRoom. Member chat mentions become notification rows, and a chat message that addresses Carl
 * starts his chat turn, unless a platform turn exceeds the poster's budget, the unverified
 * accounts switch limits a free poster, or a free poster is past the chat cutoff, in which case the rejection comes back
 * privately in this response and nothing posts to the chat room.
 */
export async function postChatRoomMessage(
	userId: string,
	topicId: string | null,
	teamId: string,
	content: string,
	replyToChatMessageId: number | null,
	attachments: ChatAttachment[],
	{ analyticsProperties, isSpoken = false, customerChat, deviceTimeZone }: PostChatRoomMessageOptions = {},
): Promise<{ chatMessageId: number; rejectionReason: string | null } | ChatRoomAttachmentRejection | null> {
	const chatRoom = await loadChatRoom(userId, topicId, teamId)
	if (!chatRoom) {
		return null
	}

	// a reply answers a chat message in this same chat room, and one outside it reads like a missing chat room
	const repliedToChatMessage = await loadRepliedToChatMessage({ replyToChatMessageId, topicId, teamId })
	if (replyToChatMessageId !== null && !repliedToChatMessage) {
		return null
	}

	// whether this chat message gives carl the chat turn
	const isModelChatTurn = isModelAddressed(content, repliedToChatMessage)

	// reject a free user the unverified accounts switch limits, or one past the chat cutoff, privately before anything
	// posts
	const freeUserChatRejection = isModelChatTurn ? await loadFreeUserChatRejection(userId) : null
	if (freeUserChatRejection) {
		return { chatMessageId: 0, rejectionReason: FREE_USER_CHAT_REJECTION_ERRORS[freeUserChatRejection.status] }
	}

	// reserve the poster's platform spend before posting. customer calls reserve at dispatch
	const reservation =
		isModelChatTurn && !customerChat
			? await reserveModelChatRoomTurn({
					userId,
					topicId,
					teamId,
					content,
					attachments,
					inspectionKind: chatRoom.topic?.inspectionKind,
				})
			: null
	if (reservation === "rejected") {
		return { chatMessageId: 0, rejectionReason: SPENT_BUDGET_REJECTION }
	}

	// store the chat message, and release the reservation if carl's chat turn never starts
	const chatMessageId = await storeChatRoomMessage({
		customerChat,
		userId,
		topicId,
		teamId,
		content,
		replyToChatMessageId,
		attachments,
		chatRoomTeamId: chatRoom.teamId,
		isModelChatTurn,
		isSpoken,
		analyticsProperties,
	}).catch(toReleaseOnFailure(reservation))
	if (typeof chatMessageId !== "number") {
		await reservation?.release()
		return chatMessageId
	}

	// carl's chat turn runs after the post returns, its chat messages read serialized by the chat room lock.
	// its reservation is released once the turn has saved its spend row or failed
	if (isModelChatTurn) {
		trackBackgroundWork(
			runModelChatRoomTurn(
				userId,
				chatRoom.topic,
				teamId,
				chatMessageId,
				customerChat,
				deviceTimeZone,
				roomWorkSignal(),
			)
				.catch(async (error) => {
					if (!isBudgetRejection(error)) {
						reportError(new Error("Chat room reply failed"), "chat", { teamId })
					}

					// every failure posts a rejection as carl's own chat message
					const rejection = isBudgetRejection(error) ? SPENT_BUDGET_REJECTION : MODEL_CHAT_TURN_FAILED_REJECTION
					await postModelRejection(chatRoom.topic?.id ?? null, teamId, chatMessageId, rejection).catch(
						(rejectionError) => console.error("carl rejection post failed", rejectionError),
					)
				})
				.finally(() => reservation?.release())
				.catch(() => {
					reportError(new Error("Chat room reservation release failed"), "chat", { teamId })
				}),
		)
	}
	return { chatMessageId, rejectionReason: null }
}

// the poster, the chat room, the chat message that carl's chat turn would answer, and the room topic's inspection kind
type ReserveModelChatRoomTurnOptions = {
	userId: string
	topicId: string | null
	teamId: string
	content: string
	attachments: ChatAttachment[]
	inspectionKind?: InspectionKind | null
}

// reserve the largest cost of carl's chat turn on a chat message about to post: the chat room's question as stored
// now, with the chat message and its attachments added, at the Security chat alias's prices on a Security Topic
async function reserveModelChatRoomTurn({
	userId,
	topicId,
	teamId,
	content,
	attachments,
	inspectionKind,
}: ReserveModelChatRoomTurnOptions): Promise<SpendReservation | "rejected"> {
	const storedQuestionChars = await loadModelRoomQuestionChars(topicId, teamId)
	const messageChars = storedQuestionChars + content.length + toAttachmentChars(attachments)
	const securityChatPrices = await readSecurityChatPrices(inspectionKind)
	const maxDollars = maxChatTurnDollars({
		messageChars,
		securityChatPrices,
		writer: topicId ? "topicChat" : "teamChat",
	})
	return reserveUserSpend({ userId, kind: "chatTurn", maxDollars })
}

// one chat message to store: who posted it in which chat room, what it says and answers, its attachments, and what its
// event reports
type StoreChatRoomMessageOptions = {
	customerChat?: CustomerChat
	userId: string
	topicId: string | null
	teamId: string
	content: string
	replyToChatMessageId: number | null
	attachments: ChatAttachment[]
	// the team the chat room belongs to, which the link previews and the chat mentions name
	chatRoomTeamId: string
	isModelChatTurn: boolean
	isSpoken: boolean
	analyticsProperties: AnalyticsProperties | undefined
}

// store a chat message with its attachments, fan it out, save its chat mentions, and report it. returns the chat
// message's id, why its attachments did not post, or null if the row was not stored
async function storeChatRoomMessage({
	customerChat,
	userId,
	topicId,
	teamId,
	content,
	replyToChatMessageId,
	attachments,
	chatRoomTeamId,
	isModelChatTurn,
	isSpoken,
	analyticsProperties,
}: StoreChatRoomMessageOptions): Promise<number | ChatRoomAttachmentRejection | null> {
	// every shared file is screened and read before the chat message is stored, so one rejected file posts nothing at all
	const preparedAttachments = await prepareChatRoomAttachments(userId, topicId, teamId, attachments)
	if (preparedAttachments === null) {
		return "attachmentRejected"
	}
	if (typeof preparedAttachments === "string") {
		return preparedAttachments
	}

	// the poster's name is recorded at post-time, which is what keeps attribution and deletes the attachment if the account closes
	const authorUsername = (await loadUsername(userId)) ?? "someone"
	const [chatMessageRow] = await db
		.insert(chatRoomMessages)
		.values({
			topicId,
			teamId,
			authorUserId: userId,
			authorUsername,
			replyToMessageId: replyToChatMessageId ?? undefined,
			content: encryptChatText(content),
			chatMentionExcerpt:
				content.length > CHAT_MENTION_EXCERPT_LENGTH
					? encryptChatText(content.slice(0, CHAT_MENTION_EXCERPT_LENGTH))
					: undefined,
			isSpoken,
		})
		.returning({ id: chatRoomMessages.id })
	if (!chatMessageRow) {
		return null
	}

	// each attachment file's row is stored beside its chat message, so the chat messages and the stream both include it
	for (const preparedAttachment of preparedAttachments) {
		await storeChatRoomAttachment(
			userId,
			authorUsername,
			topicId,
			teamId,
			chatMessageRow.id,
			preparedAttachment,
			customerChat,
		)
	}

	// the link preview cards fetch in the background, so the chat message loads for everyone without waiting on its links
	void saveLinkPreviews(content, chatRoomTeamId).catch((error) => console.error("chat room link preview failed", error))
	await notifyChatRoomMessage(topicId, teamId, chatMessageRow.id)

	// team member chat mentions and the replied-to author become rows that the chat mention badges read
	const mentionedUserCount = await saveChatMentions(
		chatRoomTeamId,
		userId,
		chatMessageRow.id,
		content,
		replyToChatMessageId ?? null,
	)

	// start the chat mention push in the background if the message mentioned anyone
	if (mentionedUserCount > 0) {
		void startChatMentionPushWorkflow(chatMessageRow.id).catch((error) =>
			reportError(error, "push", { chatMessageId: String(chatMessageRow.id) }),
		)
	}

	// report the post: which kind of room, whether carl was asked, whether a file came with it, and whether it was spoken
	trackChatRoomMessage({
		userId,
		topicId,
		teamId,
		isModelChatTurn,
		hasAttachment: attachments.length > 0,
		isSpoken,
		analyticsProperties,
	})
	return chatMessageRow.id
}

// a posted chat message's event: the room it went to, whether carl was asked, whether a file came with it,
// and whether it was spoken
type TrackChatRoomMessageOptions = {
	userId: string
	topicId: string | null
	teamId: string
	// what the chat message asked for and came with
	isModelChatTurn: boolean
	hasAttachment: boolean
	isSpoken: boolean
	analyticsProperties: AnalyticsProperties | undefined
}

// report a posted chat message. a topic's room names the topic, and a team's own room names the team alone
function trackChatRoomMessage({
	userId,
	topicId,
	teamId,
	isModelChatTurn,
	hasAttachment,
	isSpoken,
	analyticsProperties,
}: TrackChatRoomMessageOptions): void {
	if (hasAttachment) {
		trackEvent("room_attachment_added", userId, analyticsProperties)
	}
	trackEvent("room_message_sent", userId, {
		...analyticsProperties,
		teamId,
		...(topicId ? { topicId } : {}),
		roomKind: topicId ? "topic" : "team",
		mentionsCarl: isModelChatTurn,
		hasAttachment,
		isSpoken,
	})
}

// the author fields of a replied-to chat message, which say whether it is carl's
type RepliedToChatMessage = { authorUserId: string | null; authorUsername: string }

// whether a chat message addresses carl: his chat mention, the room-wide @all, or a reply to his chat message
function isModelAddressed(content: string, repliedToChatMessage: RepliedToChatMessage | null): boolean {
	return (
		hasModelMention(content) ||
		hasAllMention(content) ||
		(repliedToChatMessage !== null && isModelChatMessage(repliedToChatMessage))
	)
}

// the replied-to chat message id, and the chat room the reply posts into
type LoadRepliedToChatMessageOptions = { replyToChatMessageId: number | null; topicId: string | null; teamId: string }

// the replied-to chat message's author fields if it sits in this chat room, or null for no reply or one outside it
async function loadRepliedToChatMessage({
	replyToChatMessageId,
	topicId,
	teamId,
}: LoadRepliedToChatMessageOptions): Promise<RepliedToChatMessage | null> {
	if (replyToChatMessageId === null) {
		return null
	}

	// the row by id within this team's chat room for the topic, or within the team's own chat room for no topic
	const [repliedToChatMessage] = await db
		.select({ authorUserId: chatRoomMessages.authorUserId, authorUsername: chatRoomMessages.authorUsername })
		.from(chatRoomMessages)
		.where(
			and(
				eq(chatRoomMessages.id, replyToChatMessageId),
				eq(chatRoomMessages.teamId, teamId),
				toTopicFilter(chatRoomMessages.topicId, topicId),
			),
		)
	return repliedToChatMessage ?? null
}
