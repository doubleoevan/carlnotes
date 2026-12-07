SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- Expand only the original defaults. The following model updates keep administrator edits intact.
INSERT INTO fix_prompt_model_recommendations
  (id, inspection_kind, case_name, position, coding_agent, model_name, effort_name, note, fix_effort)
SELECT gen_random_uuid()::text, 'performance', 'default', position, coding_agent, model_name, effort_name, note,
       fix_effort::inspection_fix_effort
FROM (VALUES
  ('small', 0, 'Claude Code', 'Fable 5.2', 'low', NULL),
  ('small', 1, 'Codex', 'GPT-6 Astra', 'medium', NULL),
  ('small', 2, 'Claude Code', 'Opus 5.5', 'medium', 'without Fable access'),
  ('medium', 0, 'Claude Code', 'Fable 5.2', 'medium', NULL),
  ('medium', 1, 'Codex', 'GPT-6 Astra', 'high', NULL),
  ('medium', 2, 'Claude Code', 'Opus 5.5', 'high', 'without Fable access')
) AS defaults(fix_effort, position, coding_agent, model_name, effort_name, note)
ON CONFLICT (inspection_kind, case_name, fix_effort, position) DO NOTHING;
--> statement-breakpoint
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- Replace only the original performance defaults. Keep admin edits and any additional agents.
UPDATE fix_prompt_model_recommendations AS recommendation
SET model_name = defaults.new_model, effort_name = defaults.new_effort, updated_at = now()
FROM (VALUES
    ('small',  0, 'Claude Code', 'Fable 5.2',   'low',        'Haiku 5.5',     'medium'),
    ('small',  1, 'Codex',       'GPT-6 Astra', 'medium',     'GPT-6 Luna',    'medium'),
    ('medium', 0, 'Claude Code', 'Fable 5.2',   'medium',     'Sonnet 5.5',    'medium'),
    ('medium', 1, 'Codex',       'GPT-6 Astra', 'high',       'GPT-6.2 Sol',   'medium'),
    ('large',  1, 'Codex',       'GPT-6 Astra', 'extra high', 'GPT-6.2 Astra', 'extra high')
) AS defaults(size, position, agent, old_model, old_effort, new_model, new_effort)
WHERE recommendation.inspection_kind = 'performance'
  AND recommendation.case_name = 'default'
  AND recommendation.fix_effort::text = defaults.size
  AND recommendation.position = defaults.position
  AND recommendation.coding_agent = defaults.agent
  AND recommendation.model_name = defaults.old_model
  AND recommendation.effort_name = defaults.old_effort
  AND recommendation.note IS NULL
  AND recommendation.updated_by_user_id IS NULL;
--> statement-breakpoint
-- The Opus fallback only applies where Fable is the default.
DELETE FROM fix_prompt_model_recommendations
WHERE inspection_kind = 'performance'
  AND case_name = 'default'
  AND position = 2
  AND coding_agent = 'Claude Code'
  AND model_name = 'Opus 5.5'
  AND note = 'without Fable access'
  AND updated_by_user_id IS NULL
  AND ((fix_effort = 'small' AND effort_name = 'medium')
    OR (fix_effort = 'medium' AND effort_name = 'high'));
