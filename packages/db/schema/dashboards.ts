// the dashboard snapshots: each Dashboard's data for one selection and one access level, built nightly
import type { DashboardSeries } from "@carlnotes/contracts/dashboards"
import {
	type PlatformDashboardSelection,
	type PlatformDashboardSummary,
	platformDashboardWindows,
} from "@carlnotes/contracts/platformDashboard"
import { date, integer, jsonb, pgTable, primaryKey, text, uniqueIndex } from "drizzle-orm/pg-core"
import { dashboardAccessLevel, dashboardKind, primaryId, timestamps } from "./columns"

// one Dashboard's data for one selection and one access level. the summary selection holds the strip, Carl's
// AI summary, and the share image, and every other selection, an item kind or a format, holds every chart's series
export const dashboardSnapshots = pgTable(
	"dashboard_snapshots",
	{
		id: primaryId(),
		// the Dashboard: its kind and its subject, the person or the team
		dashboardKind: dashboardKind("dashboard_kind").notNull(),
		subjectId: text("subject_id").notNull(),
		// summary, an item kind (topic, finding, topicPost), or a format (audio, video, both)
		selection: text("selection").notNull(),
		accessLevel: dashboardAccessLevel("access_level").notNull(),
		// the last completed UTC day the snapshot counts, its data, and the hash that tells an unchanged one apart
		day: date("day").notNull(),
		body: jsonb("body").notNull(),
		contentHash: text("content_hash").notNull(),
		// Carl's AI summaries by selection, or plain text for the default selection
		aiSummary: text("paragraph"),
		imageKey: text("image_key"),
		// created and updated timestamps
		...timestamps(),
	},
	// one snapshot per Dashboard, selection, and access level
	(table) => [
		uniqueIndex("dashboard_snapshots_subject_idx").on(
			table.dashboardKind,
			table.subjectId,
			table.selection,
			table.accessLevel,
		),
	],
)

// Withdrawing a window clears its data and advances its durable generation.
export const platformDashboardSnapshots = pgTable("platform_dashboard_snapshots", {
	window: text("window", { enum: platformDashboardWindows }).primaryKey(),
	generation: integer("generation").notNull().default(0),
	day: date("day"),
	contentHash: text("content_hash"),
	summary: jsonb("summary").$type<PlatformDashboardSummary>(),
	series: jsonb("series").$type<Record<PlatformDashboardSelection, DashboardSeries>>(),
	// the same AI summary format as a subject Dashboard
	aiSummaryInputHash: text("paragraph_input_hash"),
	aiSummary: text("paragraph"),
})

// A withdrawal advances the generation even when the subject has no snapshots yet.
export const dashboardSnapshotGenerations = pgTable(
	"dashboard_snapshot_generations",
	{
		dashboardKind: dashboardKind("dashboard_kind").notNull(),
		subjectId: text("subject_id").notNull(),
		generation: integer("generation").notNull().default(1),
	},
	(table) => [primaryKey({ columns: [table.dashboardKind, table.subjectId] })],
)
