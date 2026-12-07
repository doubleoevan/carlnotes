// the Fix Prompt table: the ordered model recommendations an admin edits

import { integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { inspectionFixEffort, inspectionKind, primaryId } from "./columns"
import { users } from "./users"

// one line of an inspection kind, case, and fix effort's ordered model recommendations, stored as an admin wrote it
export const fixPromptModelRecommendations = pgTable(
	"fix_prompt_model_recommendations",
	{
		id: primaryId(),
		inspectionKind: inspectionKind("inspection_kind").notNull(),
		caseName: text("case_name").notNull(),
		// the fix effort of the issues the line is for. a line added with none named is for large fixes
		fixEffort: inspectionFixEffort("fix_effort").notNull().default("large"),
		// the line's place in the admin console's order for its kind, case, and fix effort, the lowest first
		position: integer("position").notNull(),
		codingAgent: text("coding_agent").notNull(),
		modelName: text("model_name").notNull(),
		modelEffortName: text("effort_name").notNull(),
		note: text("note"),
		// when and by which admin the row was last saved
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
		updatedByUserId: text("updated_by_user_id").references(() => users.id, { onDelete: "set null" }),
	},
	// one line for each kind, case, fix effort, and position
	(table) => [
		uniqueIndex("fix_prompt_model_recommendations_kind_case_effort_position_unique").on(
			table.inspectionKind,
			table.caseName,
			table.fixEffort,
			table.position,
		),
	],
)
