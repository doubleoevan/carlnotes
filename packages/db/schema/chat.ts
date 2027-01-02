// the chat tables: chat turns and their attachments, chat proposals, the chat rooms' messages, mentions, summaries,
// and files, the link previews, and the docs sections retrieved into chat
import { sql } from "drizzle-orm"
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	numeric,
	pgTable,
	primaryKey,
	text,
	timestamp,
	unique,
	vector,
} from "drizzle-orm/pg-core"
import {
	attachmentStatus,
	chatAttachmentKind,
	chatTurnKind,
	encryptedText,
	podcastEpisodeSpeaker,
	primaryId,
	timestamps,
	toCiphertextCheckSql,
} from "./columns"
import { podcastEpisodes } from "./podcast"
import { EMBED_DIMENSIONS } from "./scans"
import { teams } from "./teams"
import { topicPosts } from "./topicPosts"
import { topics } from "./topics"
import { users } from "./users"

// a chat turn is one question and its reply
export const chatTurns = pgTable(
	"chat_turns",
	{
		id: primaryId(),
		// what the row records: a private chat turn, a podcast chat turn, a chat room turn, or a transcription's or a
		// spoken part's spend. every insert names it
		kind: chatTurnKind("kind").notNull(),
		// who asked
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		// the topic the chat turn is about. null on a team chat room's turn, which names the team instead,
		// and on a new-topic chat turn, where no topic exists yet
		topicId: text("topic_id").references(() => topics.id, { onDelete: "cascade" }),
		// the team whose own chat room billed the chat turn, so team spend still counts it. null on a topic chat turn
		// and on a new-topic chat turn, which is one user's alone
		teamId: text("team_id").references(() => teams.id, { onDelete: "cascade" }),
		// what the chat turn cost, in the same dollars scans record, summed into the user's monthly spend
		cost: numeric("cost", { precision: 12, scale: 6 }).notNull().default("0"),
		// the chat turn's text, stored only when the gate grants the sender chat:persist
		question: text("question"),
		answer: text("answer"),
		// the tools the chat turn called, stored encrypted beside its text
		toolCalls: text("tool_calls"),
		// the chat room message this turn answered, for a chat room completion. null on a private chat turn
		roomMessageId: bigint("room_message_id", { mode: "number" }),
		// what the completion spent in tokens, kept beside the cost it produced
		totalTokens: integer("total_tokens"),
		// whether the question was spoken and its reply read aloud. a voice spend row stays false
		isSpoken: boolean("is_spoken").notNull().default(false),
		// a podcast chat turn's podcast episode, the position of the chapter it was asked during, and the speaker who
		// answered it
		podcastEpisodeId: text("episode_id").references(() => podcastEpisodes.id, { onDelete: "cascade" }),
		chapterPosition: integer("chapter_position"),
		podcastAnswerSpeaker: podcastEpisodeSpeaker("podcast_answer_speaker"),
		// a topic post chat turn's topic post. deleting the post clears it and keeps the row's spend
		topicPostId: text("topic_post_id").references(() => topicPosts.id, { onDelete: "set null" }),
		// when the chat turn ran. the monthly spend sum uses it and the chat messages replay in its order
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	// covers a user's persisted conversation read by topic and time, and the monthly spend sum by user and time.
	// the podcast episode index serves the delete of a podcast episode
	(table) => [
		index("chat_turns_topic_created_idx").on(table.topicId, table.createdAt),
		index("chat_turns_team_created_idx").on(table.teamId, table.createdAt),
		index("chat_turns_user_created_idx").on(table.userId, table.createdAt),
		// the day's spend sums every user's chat turns by their time
		index("chat_turns_created_idx").on(table.createdAt),
		// only podcast chat turns name a podcast episode, so the index leaves out every other row
		index("chat_turns_episode_id_idx").on(table.podcastEpisodeId).where(sql`${table.podcastEpisodeId} is not null`),
		// a chat room turn always names the chat room message it answered, keeps no text, and is the only kind that names
		// one
		check(
			"chat_turns_chat_room_shape",
			sql`(${table.kind} = 'chat_room') = (${table.roomMessageId} is not null) and (${table.kind} <> 'chat_room' or (${table.question} is null and ${table.answer} is null))`,
		),
		// a podcast chat turn always names its podcast episode, its chapter, and the speaker who answered, on a topic and
		// no team, and is the only kind that names them
		check(
			"chat_turns_podcast_shape",
			sql`(${table.kind} = 'podcast' and ${table.podcastEpisodeId} is not null and ${table.chapterPosition} is not null and ${table.podcastAnswerSpeaker} is not null and ${table.topicId} is not null and ${table.teamId} is null) or (${table.kind} <> 'podcast' and ${table.podcastEpisodeId} is null and ${table.chapterPosition} is null and ${table.podcastAnswerSpeaker} is null)`,
		),
		// only topic post chat turns name a topic post, so the index leaves out every other row
		index("chat_turns_topic_post_id_idx").on(table.topicPostId).where(sql`${table.topicPostId} is not null`),
		// a topic post chat turn is on a topic and no team, and is the only kind that names a topic post. the kind
		// compares as text. postgres rejects an enum value named in the transaction that adds it
		check(
			"chat_turns_topic_post_shape",
			sql`(${table.kind}::text <> 'topic_post' and ${table.topicPostId} is null) or (${table.kind}::text = 'topic_post' and ${table.topicId} is not null and ${table.teamId} is null)`,
		),
		// a voice spend row keeps no text
		check(
			"chat_turns_spend_shape",
			sql`${table.kind} not in ('transcription', 'speech') or (${table.question} is null and ${table.answer} is null and ${table.toolCalls} is null)`,
		),
	],
)

// the change carl previewed in a chat turn, kept until the user's next message on that page answers it. a private
// chat's row holds a keyed digest of the preview and no words of it, so a conversation that is not persisted keeps
// nothing readable here. a team chat room's row holds the topic edit itself, encrypted like the chat room messages
export const chatProposals = pgTable(
	"chat_proposals",
	{
		id: primaryId(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		// the topic the preview would change. null on the new-topic chat, whose preview is the topic draft
		topicId: text("topic_id").references(() => topics.id, { onDelete: "cascade" }),
		// the team whose topic chat room showed the preview, or null for the topic's private chat or the new-topic chat
		teamId: text("team_id").references(() => teams.id, { onDelete: "cascade" }),
		// the chat turn that showed the preview
		chatTurnId: text("chat_turn_id")
			.notNull()
			.references(() => chatTurns.id, { onDelete: "cascade" }),
		// a private chat's keyed digest of the preview, or a chat room's encrypted topic edit
		digest: text("digest"),
		topicEdit: text("topic_edit"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	// one preview per user per chat page, and per team on a topic's team chat room. nulls compare equal here so the
	// new-topic chat's upsert finds its row. a private row holds a digest alone and a chat room row a topic edit alone
	(table) => [
		unique("chat_proposals_page_unique").on(table.userId, table.topicId, table.teamId).nullsNotDistinct(),
		index("chat_proposals_team_id_idx").on(table.teamId),
		check(
			"chat_proposals_shape",
			sql`(${table.teamId} is not null and ${table.topicId} is not null and ${table.topicEdit} is not null and ${table.digest} is null) or (${table.teamId} is null and ${table.digest} is not null and ${table.topicEdit} is null)`,
		),
	],
)

// an attachment a user sent with a chat turn, whether or not they kept it for the topic
export const chatAttachments = pgTable(
	"chat_attachments",
	{
		id: primaryId(),
		// who sent it, and for which topic's conversation. either deletion takes the attachment with it
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		// the chat turn it was sent with, which shows it again in that question's bubble
		chatTurnId: text("chat_turn_id").references(() => chatTurns.id, { onDelete: "set null" }),
		// whether the user kept it. a kept attachment counts against the keep limit and carl reads it on later chat turns
		isKept: boolean("is_kept").notNull().default(true),
		kind: chatAttachmentKind("kind").notNull(),
		name: text("name").notNull(),
		// where an image or PDF's original bytes live in object storage. null for text, which has no file
		objectKey: text("object_key"),
		contentType: text("content_type"),
		byteSize: integer("byte_size"),
		// a kept paste or text file's own words, encrypted like a chat turn's text
		rawText: encryptedText("raw_text"),
		// the summary that is included in every future chat turn, generated once. empty until the background job finishes
		context: encryptedText("context").notNull(),
		status: attachmentStatus("status").notNull().default("pending"),
		error: text("error"),
		...timestamps(),
	},
	// the read path always filters by exactly this pair
	(chatAttachmentColumns) => [
		index("chat_attachments_pending_kept_idx")
			.on(chatAttachmentColumns.createdAt)
			.where(sql`${chatAttachmentColumns.status} = 'pending' and ${chatAttachmentColumns.isKept}`),
		index("chat_attachments_user_topic_idx").on(chatAttachmentColumns.userId, chatAttachmentColumns.topicId),
		check("chat_attachments_context_ciphertext", toCiphertextCheckSql(chatAttachmentColumns.context)),
		check("chat_attachments_raw_text_ciphertext", toCiphertextCheckSql(chatAttachmentColumns.rawText)),
	],
)

// Reserve this scope for deleting every room when its team goes away.
export const TEAM_DELETE_SCOPE = "team"

// Remember the message boundary across short deletion batches and retries.
export const chatRoomClears = pgTable(
	"room_clears",
	{
		teamId: text("team_id")
			.notNull()
			.references(() => teams.id, { onDelete: "cascade" }),
		// Distinguish a whole team deletion from its own room or a particular topic room.
		scope: text("scope").notNull(),
		throughMessageId: bigint("through_message_id", { mode: "number" }),
	},
	(table) => [primaryKey({ columns: [table.teamId, table.scope] })],
)

// a file a member shared with the chat room. the uploader clears on account deletion and a leader may still delete it
export const chatRoomAttachments = pgTable(
	"room_attachments",
	{
		id: primaryId(),
		// the chat room the file belongs to, and the message it came with. a message may share several, each its own row
		topicId: text("topic_id").references(() => topics.id, { onDelete: "cascade" }),
		teamId: text("team_id")
			.notNull()
			.references(() => teams.id, { onDelete: "cascade" }),
		messageId: bigint("message_id", { mode: "number" }).notNull(),
		// who shared it, and the name recorded at post time, which outlives the account
		uploaderUserId: text("uploader_user_id").references(() => users.id, { onDelete: "set null" }),
		uploaderUsername: text("uploader_username").notNull(),
		kind: chatAttachmentKind("kind").notNull(),
		name: text("name").notNull(),
		// where an image or PDF's original bytes live in object storage. null for shared text, which has no file
		objectKey: text("object_key"),
		contentType: text("content_type"),
		byteSize: integer("byte_size"),
		// what carl reads on every chat room turn: the document's words or the described image,
		// encrypted like the chat messages
		context: encryptedText("context").notNull(),
		status: attachmentStatus("status").notNull().default("pending"),
		// Record the single recovery attempt when a shutdown interrupts an image description.
		restartedAt: timestamp("restarted_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	// the chat room turn and the chat messages both read one chat room's files at once. a team's own chat room has no
	// topic, so its reads find the room by team
	(chatRoomAttachmentColumns) => [
		index("room_attachments_pending_images_idx")
			.on(chatRoomAttachmentColumns.createdAt)
			.where(sql`${chatRoomAttachmentColumns.status} = 'pending' and ${chatRoomAttachmentColumns.kind} = 'image'`),
		index("room_attachments_topic_id_idx").on(chatRoomAttachmentColumns.topicId),
		index("room_attachments_team_id_idx").on(chatRoomAttachmentColumns.teamId, chatRoomAttachmentColumns.topicId),
		check("room_attachments_context_ciphertext", toCiphertextCheckSql(chatRoomAttachmentColumns.context)),
	],
)

// one message in a team topic's shared chat room.
// the id is an ordered bigint so a stream reconnect resumes from a cursor
export const chatRoomMessages = pgTable(
	"room_messages",
	{
		id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
		// the topic whose chat room this is, and the team whose members are in it.
		// a null topic is the team's own chat room on its team page
		topicId: text("topic_id").references(() => topics.id, { onDelete: "cascade" }),
		teamId: text("team_id")
			.notNull()
			.references(() => teams.id, { onDelete: "cascade" }),
		// who wrote it, and the name recorded at post time
		authorUserId: text("author_user_id").references(() => users.id, { onDelete: "set null" }),
		authorUsername: text("author_username").notNull(),
		// the message this one answers, which is how a reply to carl continues without a fresh chat mention
		replyToMessageId: bigint("reply_to_message_id", { mode: "number" }),
		// the message text, encrypted at the application layer like the private chat's messages
		content: text("content").notNull(),
		// Independently encrypted preview for long messages. Short and legacy rows use the original content.
		chatMentionExcerpt: text("mention_excerpt"),
		// whether the message was spoken, set on a member's spoken message and on carl's reply to it
		isSpoken: boolean("is_spoken").notNull().default(false),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	// the stream and the chat messages both read one chat room in id order
	(table) => [index("room_messages_topic_id_idx").on(table.topicId, table.teamId, table.id)],
)

// who a chat room message mentioned or replied to, extracted at write time, where the content itself is encrypted
export const chatRoomMentions = pgTable(
	"room_mentions",
	{
		// the message and the member it named
		messageId: bigint("message_id", { mode: "number" })
			.notNull()
			.references(() => chatRoomMessages.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		// saved when the member loads the chat room, which clears the badge. null is unseen
		seenAt: timestamp("seen_at", { withTimezone: true }),
	},
	// one row per message and member, the by-user lookup that a closed account's delete reads, and the by-user lookup of
	// unseen rows that the chat mention badges and each push's badge count read
	(table) => [
		primaryKey({ columns: [table.messageId, table.userId] }),
		index("room_mentions_user_id_idx").on(table.userId),
		index("room_mentions_unseen_user_message_idx")
			.on(table.userId, table.messageId)
			.where(sql`${table.seenAt} is null`),
		index("room_mentions_unseen_user_id_idx").on(table.userId).where(sql`${table.seenAt} is null`),
	],
)

// one running summary per chat room, holding what rolled out of the context window and how far it reaches
export const chatRoomSummaries = pgTable(
	"room_summaries",
	{
		id: primaryId(),
		// the chat room is a topic and the team whose members talk in it. a null topic is the team's own chat room
		topicId: text("topic_id").references(() => topics.id, { onDelete: "cascade" }),
		teamId: text("team_id")
			.notNull()
			.references(() => teams.id, { onDelete: "cascade" }),
		summary: encryptedText("summary").notNull(),
		// the last message id the summary covers, so the window starts after it
		summarizedThroughMessageId: bigint("summarized_through_message_id", { mode: "number" }).notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	// one summary per chat room. nulls compare equal here so the team chat room's upsert finds its row
	(chatRoomSummaryColumns) => [
		unique("room_summaries_room_unique")
			.on(chatRoomSummaryColumns.topicId, chatRoomSummaryColumns.teamId)
			.nullsNotDistinct(),
		check("room_summaries_summary_ciphertext", toCiphertextCheckSql(chatRoomSummaryColumns.summary)),
	],
)

// one link's fetched link preview, keyed by its normalized url so the same link in many chat rooms is fetched once
export const linkPreviews = pgTable(
	"link_previews",
	{
		id: primaryId(),
		// the normalized url this link preview describes
		url: text("url").notNull().unique(),
		// the page's own title and description, encrypted like the message the url was pasted into
		title: text("title"),
		description: text("description"),
		// where the page's proxied image lives in object storage
		imageObjectKey: text("image_object_key"),
		imageContentType: text("image_content_type"),
		// ready holds a fetched link preview. failed records a url that could not be previewed, which stops it being
		// refetched on every post
		status: attachmentStatus("status").notNull(),
		// the team whose message paid for the fetch
		fetchedByTeamId: text("fetched_by_team_id").references(() => teams.id, { onDelete: "set null" }),
		fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
	},
	// the hourly limit counts one team's recent fetches
	(table) => [index("link_previews_team_fetched_idx").on(table.fetchedByTeamId, table.fetchedAt)],
)

// one embedded section of the documentation, retrieved into chat when a question asks about the app
export const docsChunks = pgTable(
	"docs_chunks",
	{
		id: primaryId(),
		// the docs page and section heading the words came from
		page: text("page").notNull(),
		heading: text("heading").notNull(),
		content: text("content").notNull(),
		// the content's hash, so the sync only re-embeds what changed
		contentHash: text("content_hash").notNull(),
		embedding: vector("embedding", { dimensions: EMBED_DIMENSIONS }).notNull(),
		embeddingModel: text("embedding_model").notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [unique("docs_chunks_page_heading_unique").on(table.page, table.heading)],
)
