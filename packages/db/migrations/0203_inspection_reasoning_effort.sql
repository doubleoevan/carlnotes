SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- Only change untouched Performance recommendations that still match the shipped defaults.
UPDATE "fix_prompt_model_recommendations"
SET "effort_name" = CASE WHEN "fix_effort" = 'small' THEN 'low' ELSE 'high' END,
    "updated_at" = now()
WHERE "inspection_kind" = 'performance'
  AND "case_name" = 'default'
  AND "updated_by_user_id" IS NULL
  AND (
    ("fix_effort" = 'small' AND "effort_name" = 'medium' AND "note" IS NULL AND (
      ("position" = 0 AND "coding_agent" = 'Claude Code' AND "model_name" = 'Haiku 5.5')
      OR ("position" = 1 AND "coding_agent" = 'Codex' AND "model_name" = 'GPT-6 Luna')
    ))
    OR ("fix_effort" = 'large' AND "effort_name" = 'extra high' AND (
      ("position" = 1 AND "coding_agent" = 'Codex' AND "model_name" = 'GPT-6.2 Astra' AND "note" IS NULL)
      OR ("position" = 2 AND "coding_agent" = 'Claude Code' AND "model_name" = 'Opus 5.5' AND "note" = 'without Fable access')
    ))
  );
