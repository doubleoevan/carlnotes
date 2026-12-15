import type {
	InspectionModelAttempt,
	InspectionTokenCounts,
	ModelTokenPrices,
} from "@carlnotes/contracts/inspectionModelCalls"
import type { InspectionProvider } from "@carlnotes/contracts/inspectionProviders"
import { sql } from "drizzle-orm"
import { index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { inspectionKind, primaryId } from "./columns"
import { topics } from "./topics"
import { users } from "./users"

// a provider request can precede a saved turn and outlive the Topic whose owner paid for it
export const inspectionChatAttempts = pgTable(
	"inspection_chat_attempts",
	{
		id: primaryId(),
		logicalCallId: text("logical_call_id").notNull(),
		ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
		topicId: text("topic_id").references(() => topics.id, { onDelete: "set null" }),
		inspectionKind: inspectionKind("inspection_kind").notNull(),
		role: text("role").$type<"reply" | "textModeration" | "attachment">().notNull(),
		inspectionPayer: text("payer").$type<"customer">().notNull().default("customer"),
		provider: text("provider").$type<InspectionProvider>().notNull(),
		providerModelId: text("provider_model_id").notNull(),
		credentialVersion: integer("credential_version").notNull(),
		startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
		status: text("status").$type<InspectionModelAttempt["status"]>().notNull().default("pending"),
		pendingCents: integer("pending_cents").notNull(),
		rates: jsonb("rates").$type<ModelTokenPrices>().notNull(),
		tokens: jsonb("tokens").$type<InspectionTokenCounts>(),
		costDollars: numeric("cost_dollars"),
		receipt: text("receipt"),
	},
	(table) => [
		index("inspection_chat_owner_started_idx").on(table.ownerId, table.startedAt),
		index("inspection_chat_pending_owner_idx").on(table.ownerId).where(sql`${table.pendingCents} > 0`),
		index("inspection_chat_topic_idx").on(table.topicId),
		uniqueIndex("inspection_chat_receipt_idx").on(table.ownerId, table.provider, table.receipt),
	],
)
