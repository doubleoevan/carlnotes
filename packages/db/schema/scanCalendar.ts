// the Scan Calendar's tables: the moves and skips of Scheduled Slots, and each user's private calendar feed token

import type { ScheduleChangePrevious } from "@carlnotes/contracts/scanCalendar"
import { sql } from "drizzle-orm"
import { date, index, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { primaryId, scheduleChangeKind } from "./columns"
import { topics } from "./topics"
import { users } from "./users"

// one Schedule Change: a move or a skip of one of a Topic's Scheduled Slots, or the record of a move of them all
export const scheduleChanges = pgTable(
	"schedule_changes",
	{
		id: primaryId(),
		// the Topic, and who made the change, null once that user is deleted
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
		kind: scheduleChangeKind("kind").notNull(),
		// the date of the slot it changes, in the Topic's time zone, null for a move of them all
		scheduledSlotDate: date("scheduled_slot_date", { mode: "string" }),
		// the slot's new instant, null for a skip
		movedTo: timestamp("moved_to", { withTimezone: true }),
		// what Undo restores
		previous: jsonb("previous").$type<ScheduleChangePrevious>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		// one move or skip for a Topic's slot. A move of them all is a record alone
		uniqueIndex("schedule_changes_topic_slot_unique")
			.on(table.topicId, table.scheduledSlotDate)
			.where(sql`${table.kind} <> 'moveAll'`),
		// a Topic's changes, newest first, which the calendar, the sweep and the news read
		index("schedule_changes_topic_created_idx").on(table.topicId, table.createdAt),
	],
)

// one user's private Scan Calendar Feed token, whose random value in the feed url alone authorizes a request
export const scanCalendarFeedTokens = pgTable(
	"scan_calendar_feed_tokens",
	{
		id: primaryId(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		token: text("token").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		uniqueIndex("scan_calendar_feed_tokens_token_unique").on(table.token),
		uniqueIndex("scan_calendar_feed_tokens_user_unique").on(table.userId),
	],
)
