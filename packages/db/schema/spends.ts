// dated costs for paid calls and film work, billed to a user or to the platform

import { sql } from "drizzle-orm"
import { boolean, check, doublePrecision, index, pgTable, text, timestamp } from "drizzle-orm/pg-core"
import { primaryId } from "./columns"
import { podcastEpisodes, RECENT_UPDATES_VIDEO_RECORDING_KINDS } from "./podcast"
import { topics } from "./topics"
import { users } from "./users"

// film charges can bill the Podcast Episode owner or the platform
export const TOPIC_VIDEO_SPEND_KINDS = [
	"topicVideoRender",
	"topicVideoChapterImage",
	"topicVideoImage",
	"topicVideoAnimation",
	"topicVideoAnimationPlan",
] as const
export type TopicVideoSpendKind = (typeof TOPIC_VIDEO_SPEND_KINDS)[number]

// include the other user-billed calls and the platform's backfill and moderation calls
const SPEND_KINDS = [
	"urlAttachmentFetch",
	"sourceScreenFetch",
	"sourceSuggestionSearch",
	"topicPostPageFetch",
	...TOPIC_VIDEO_SPEND_KINDS,
	...RECENT_UPDATES_VIDEO_RECORDING_KINDS,
	"topicMemoryBackfill",
	"skillBackfill",
	"textModeration",
] as const
export type SpendKind = (typeof SPEND_KINDS)[number]

export const spends = pgTable(
	"spends",
	{
		id: primaryId(),
		kind: text("kind", { enum: SPEND_KINDS }).notNull(),
		// the user the cost bills, or null for the platform's own cost
		userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
		// the Topic and the podcast episode the call was made for, if it had one
		topicId: text("topic_id").references(() => topics.id, { onDelete: "set null" }),
		podcastEpisodeId: text("podcast_episode_id").references(() => podcastEpisodes.id, { onDelete: "set null" }),
		// Preserve the payer even if deletion clears the episode reference.
		isPlatformSponsored: boolean("uses_free_public_inspection_allowance").notNull().default(false),
		cost: doublePrecision("cost").notNull(),
		// when the cost was incurred, which the day's and the month's sums filter on
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("spends_created_idx").on(table.createdAt),
		index("spends_user_created_idx").on(table.userId, table.createdAt),
		check("spends_cost_nonnegative", sql`${table.cost} >= 0`),
	],
)
