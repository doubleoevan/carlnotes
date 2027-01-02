SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- Recommend GPT-6.3 Astra to Codex in each row that still names an earlier Astra, also if an admin saved the row. A row
-- that names another model keeps it, and every effort, note and position stays.
UPDATE "fix_prompt_model_recommendations"
SET "model_name" = 'GPT-6.3 Astra', "updated_at" = now()
WHERE "coding_agent" = 'Codex' AND "model_name" IN ('GPT-6 Astra', 'GPT-6.2 Astra');
