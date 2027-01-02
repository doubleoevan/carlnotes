// the Topic tables: topics, drafts, sources, attachments, prompt versions, and subscriptions

import { maxTopicFindingsOptions } from "@carlnotes/contracts/enums"
import type { PackageSkill } from "@carlnotes/contracts/packageSkills"
import type { TopicDraft } from "@carlnotes/contracts/topicPayloads"
import { sql } from "drizzle-orm"
import {
	boolean,
	check,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	time,
	timestamp,
	unique,
	uniqueIndex,
} from "drizzle-orm/pg-core"
import {
	attachmentStatus,
	dayOfWeek,
	encryptedText,
	frequency,
	inspectionKind,
	primaryId,
	promptVersionOrigin,
	sourceKind,
	sourceStatus,
	timestamps,
	toCiphertextCheckSql,
	topicKind,
	visibility,
	weekOfMonth,
} from "./columns"
import { teams } from "./teams"
import { users } from "./users"

// a topic is the user's configuration of what to scan for
export const topics = pgTable(
	"topics",
	{
		id: primaryId(),
		// the owner
		ownerId: text("owner_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		// the topic name and the prompt that the pipeline scores against
		name: text("name").notNull(),
		prompt: text("prompt").notNull().default(""),
		// how often to scan, and who may see the topic feed
		frequency: frequency("frequency").notNull().default("daily"),
		// the time of day a scan runs. stored as HH:MM:SS, the format drizzle's time column returns
		scheduledTime: time("scheduled_time").notNull().default("09:00:00"),
		// the day a weekly, biweekly or monthly scan runs on, and which of a month's such days a monthly scan runs on
		scheduledDayOfWeek: dayOfWeek("scheduled_day_of_week").notNull().default("monday"),
		scheduledWeekOfMonth: weekOfMonth("scheduled_week_of_month").notNull().default("first"),
		// the Sunday of a week a biweekly scan runs in, so it runs every other week from it, and null otherwise
		scheduledWeekStart: date("scheduled_week_start", { mode: "string" }),
		// the IANA time zone the time, the day and the week are read in
		scheduledTimeZone: text("scheduled_time_zone").notNull().default("UTC"),
		// when the schedule was last saved, so no slot before it starts a Scan, and the version a calendar write names
		scheduleSetAt: timestamp("schedule_set_at", { withTimezone: true }).defaultNow().notNull(),
		scheduleVersion: integer("schedule_version").notNull().default(0),
		// when an editor paused the schedule, so no slot starts a Scan or an Inspection, and null while it runs
		schedulePausedAt: timestamp("schedule_paused_at", { withTimezone: true }),
		visibility: visibility("visibility").notNull().default("private"),
		// the team that holds this topic, or null for a topic on no team
		teamId: text("team_id").references(() => teams.id, { onDelete: "set null" }),
		// free-form category labels, empty by default
		tags: text("tags").array().notNull().default([]),
		// an admin can feature this topic on the home page and set its order. the column kept its old name through the
		// rename to home order
		homeOrder: integer("feature_order"),
		// the owner can feature this topic at the top of their profile page and set its order
		profileOrder: integer("profile_order"),
		// the content hash of the topic's current image, copied from its image row
		imageHash: text("image_hash"),
		// how many findings a scan keeps for this topic, one of the shared allowed sizes
		maxTopicFindings: integer("max_results").notNull().default(10),
		// the unique subscriber count for the topic's active subscribers, not including the owner
		subscriberCount: integer("subscriber_count").notNull().default(0),
		// the unique people who opened the topic page, all time
		viewerCount: integer("viewer_count").notNull().default(0),
		// whether the owner has the topic's podcast on
		isPodcastEnabled: boolean("is_podcast_enabled").notNull().default(true),
		// whether the owner lets the topic's podcast talk about Comments
		isPodcastCommentsEnabled: boolean("is_podcast_comments_enabled").notNull().default(true),
		// what the Topic is. only an Inspection has an inspection kind, and only a Skill has a package
		topicKind: topicKind("topic_kind").notNull().default("topic"),
		// Project the authorized assignment into existing feed and search reads.
		packageSkill: jsonb("package_skill").$type<PackageSkill>(),
		skillVersion: integer("skill_version").default(0).notNull(),
		skillContentChangedAt: timestamp("skill_content_changed_at", { withTimezone: true }),
		// the inspection kind of an inspection Topic, which has no Sources and no Scans. null for a Topic that Scans
		inspectionKind: inspectionKind("inspection_kind"),
		// the link Topic Post that the app published to explain Skills, null until then. the id stays if somebody deletes
		// that Topic Post, so the app never publishes it again
		explainerTopicPostId: text("explainer_topic_post_id"),
		// created and updated timestamps
		...timestamps(),
	},
	// the generalized inverted index for topic tag filtering, and the allowed kept-set sizes
	(table) => [
		index("topics_tags_gin").using("gin", table.tags),
		// the trigram index behind the topic name search, which matches anywhere in the lowercased name
		index("topics_name_lower_trgm").using("gin", sql`lower(${table.name}) gin_trgm_ops`),
		// covers the owner and team topic lists
		index("topics_owner_id_idx").on(table.ownerId),
		// the few featured topics, which the home's home topic and podcast cards and the admin console read
		index("topics_feature_order_idx").on(table.homeOrder).where(sql`${table.homeOrder} is not null`),
		// one owner's few featured topics, which their profile page reads
		index("topics_owner_profile_order_idx")
			.on(table.ownerId, table.profileOrder)
			.where(sql`${table.profileOrder} is not null`),
		index("topics_team_id_idx").on(table.teamId),
		// one Open Source Releases Topic at a time
		uniqueIndex("topics_one_releases_topic").on(table.topicKind).where(sql`${table.topicKind} = 'releases'`),
		// an inspection kind exists only on an Inspection, and a package only on a Skill
		check(
			"topics_inspection_kind_matches",
			sql`(${table.topicKind} = 'inspection') = (${table.inspectionKind} is not null)`,
		),
		check("topics_skill_package_matches", sql`(${table.topicKind} = 'skill') = (${table.packageSkill} is not null)`),
		check("topics_max_results_allowed", sql.raw(`max_results in (${maxTopicFindingsOptions.join(", ")})`)),
		// a Security Topic is never public. the kind compares as text, so the migration that adds the enum value can add
		// this check in the same transaction
		check(
			"topics_security_never_public",
			sql`${table.inspectionKind}::text is distinct from 'security' or ${table.visibility} <> 'public'`,
		),
	],
)

// the new-topic chat's draft, one per user, so it survives a reload
export const topicDrafts = pgTable("topic_drafts", {
	userId: text("user_id")
		.primaryKey()
		.references(() => users.id, { onDelete: "cascade" }),
	topicDraft: jsonb("topic_draft").$type<TopicDraft>().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
})

// a source is a topic input that scans pull resources from
export const sources = pgTable(
	"sources",
	{
		id: primaryId(),
		// the topic this source feeds
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		// the source kind: url, rss, reddit, YouTube, podcast, search, bluesky, x, composio, or plugin
		kind: sourceKind("kind").notNull(),
		config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
		// receiving sources identify one concrete sender within their topic
		personalSourcesIdentity: text("personal_source_identity"),
		personalSourcesUserId: text("personal_source_user_id").references(() => users.id, { onDelete: "cascade" }),
		// the async screening status and its failure reason
		status: sourceStatus("status").notNull().default("pending"),
		error: text("error"),
		// when a screen was last started for this Source. null until the first start
		screenStartedAt: timestamp("screen_started_at", { withTimezone: true }),
		// created and updated timestamps
		...timestamps(),
	},
	// the feed build and the topic page read a topic's sources by its id
	(table) => [
		index("sources_topic_id_idx").on(table.topicId),
		// the few Sources still waiting on their screen, which the sweep reads across every Topic and a Scan by its own
		index("sources_pending_topic_idx").on(table.topicId).where(sql`${table.status} = 'pending'`),
		uniqueIndex("sources_id_topic_unique").on(table.id, table.topicId),
		unique("sources_id_topic_sender_unique").on(table.id, table.topicId, table.personalSourcesUserId),
		uniqueIndex("sources_personal_source_sender_identity_unique").on(
			table.topicId,
			table.personalSourcesUserId,
			table.personalSourcesIdentity,
		),
		check(
			"sources_personal_source_identity_shape",
			sql`(${table.kind}::text in ('ai_agent', 'email')) = (${table.personalSourcesIdentity} is not null)`,
		),
	],
)

// an attachment is a file or url that adds context to a topic
export const attachments = pgTable(
	"attachments",
	{
		id: primaryId(),
		// the topic this attachment adds context to
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		// where the raw file lives in object storage, plus its original name, type, and size
		objectKey: text("object_key").notNull(),
		filename: text("filename").notNull(),
		contentType: text("content_type").notNull(),
		byteSize: integer("byte_size").notNull(),
		// the context the processing workflow fills once the attachment is ready. empty until then
		context: encryptedText("context").notNull(),
		// the async processing status, its failure reason, and the extracted length and chunk fan-out
		status: attachmentStatus("status").notNull().default("pending"),
		error: text("error"),
		charCount: integer("char_count"),
		chunkCount: integer("chunk_count"),
		// origin URL for a URL-ingested attachment. null for file uploads
		sourceUrl: text("source_url"),
		// when the reaper started the processing again after its workflow was gone, null if it never did
		restartedAt: timestamp("restarted_at", { withTimezone: true }),
		// created and updated timestamps
		...timestamps(),
	},
	// the feed build and the topic page read a topic's attachments by its id
	(topicAttachmentColumns) => [
		index("attachments_topic_id_idx").on(topicAttachmentColumns.topicId),
		check("attachments_context_ciphertext", toCiphertextCheckSql(topicAttachmentColumns.context)),
	],
)

// a prompt version is one saved text of a topic's prompt. every save appends one, and rows are never updated
export const topicPromptVersions = pgTable(
	"topic_prompt_versions",
	{
		id: primaryId(),
		// the topic whose prompt this is
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		// the prompt text as saved
		prompt: text("prompt").notNull(),
		// who saved it. null once that account closes
		savedByUserId: text("saved_by_user_id").references(() => users.id, { onDelete: "set null" }),
		// where the save came from: editor, chat, or mcp
		origin: promptVersionOrigin("origin").notNull(),
		// when it was saved. the time order is the history
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	// covers a topic's history read newest first
	(table) => [index("topic_prompt_versions_topic_created_idx").on(table.topicId, table.createdAt)],
)

// a subscription maps a topic to its subscribing user
export const subscriptions = pgTable(
	"subscriptions",
	{
		id: primaryId(),
		// the topic being subscribed to
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		// the subscribing user. a team reaches a topic through its members' own rows, never a row of its own
		subscriberUserId: text("subscriber_user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		// unsubscribing toggles is_active off and keeps the row. only an explicit delete removes it
		isActive: boolean("is_active").notNull().default(true),
		// email cascades off whenever active turns off. it does not cascade back on when active does
		isEmailEnabled: boolean("is_email_enabled").notNull().default(true),
		// delivery preference for this subscriber
		frequency: frequency("frequency").notNull().default("daily"),
		// created and updated timestamps
		...timestamps(),
	},
	// one row per user and topic, and a topic's follows newest first for the admin console's follower pages
	(table) => [
		uniqueIndex("subscriptions_topic_subscriber_unique").on(table.topicId, table.subscriberUserId),
		index("subscriptions_subscriber_active_idx").on(table.subscriberUserId, table.isActive),
		index("subscriptions_topic_created_subscriber_idx").on(
			table.topicId,
			table.createdAt.desc(),
			table.subscriberUserId,
		),
	],
)
