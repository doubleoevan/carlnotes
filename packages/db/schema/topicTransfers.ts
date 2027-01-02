// the topic_transfer_offers table
import { transferOfferOutcomes } from "@carlnotes/contracts/topicTransfers"
import { sql } from "drizzle-orm"
import { check, index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { primaryId } from "./columns"
import { topics } from "./topics"
import { users } from "./users"

// one Topic offered to one person, who takes it over or declines it. Topics offered together have the same token
export const topicTransferOffers = pgTable(
	"topic_transfer_offers",
	{
		id: primaryId(),
		// the part of the page's address that names the offer. it gives nobody access
		token: text("token").notNull(),
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		senderUserId: text("sender_user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		// the recipient's account, or null if the sender named an email address without an account
		// the email address that the recipient has to verify, or null if the account verified its own
		recipientUserId: text("recipient_user_id").references(() => users.id, { onDelete: "cascade" }),
		recipientEmail: text("recipient_email"),
		offeredAt: timestamp("offered_at", { withTimezone: true }).defaultNow().notNull(),
		// when the offer expires, when it ended and how it ended. the offer is open while the last two are null
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		endedAt: timestamp("ended_at", { withTimezone: true }),
		outcome: text("outcome", { enum: transferOfferOutcomes }),
		// when the recipient first opened the offer's page, and when the sender opened it after the offer had ended
		recipientSeenAt: timestamp("recipient_seen_at", { withTimezone: true }),
		senderSeenAt: timestamp("sender_seen_at", { withTimezone: true }),
	},
	(table) => [
		check("topic_transfer_offers_recipient", sql`num_nonnulls(${table.recipientUserId}, ${table.recipientEmail}) > 0`),
		check("topic_transfer_offers_outcome", sql`(${table.endedAt} is null) = (${table.outcome} is null)`),
		// one open offer for each Topic
		uniqueIndex("topic_transfer_offers_open_topic_unique").on(table.topicId).where(sql`${table.endedAt} is null`),
		// one offer's Topics, a sender's offers of a day, and a person's offers by account and by address
		index("topic_transfer_offers_token_idx").on(table.token),
		index("topic_transfer_offers_sender_idx").on(table.senderUserId, table.offeredAt),
		index("topic_transfer_offers_recipient_user_idx").on(table.recipientUserId),
		index("topic_transfer_offers_recipient_email_idx").on(table.recipientEmail),
	],
)
