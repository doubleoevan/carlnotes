SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "skill_entries" jsonb, ADD CONSTRAINT "inspection_findings_skills_ciphertext" CHECK ((("inspection_findings"."skill_entries" #>> '{}') like 'enc1:%' or ("inspection_findings"."skill_entries" #>> '{}') like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "skills_used" jsonb, ADD CONSTRAINT "inspections_skills_ciphertext" CHECK ((("inspections"."skills_used" #>> '{}') like 'enc1:%' or ("inspections"."skills_used" #>> '{}') like 'enc2:%'));
