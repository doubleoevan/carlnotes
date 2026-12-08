SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspection_findings" DROP CONSTRAINT "inspection_findings_ciphertext";--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "fix_guidance" text;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "evidence_digest" text;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "read_mode" text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "read_reasons" text[];--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "confirmed_commit_sha" text;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "read_evidence" jsonb;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "read_alias" text;--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "read_baseline" jsonb;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD CONSTRAINT "inspection_findings_ciphertext" CHECK (("inspection_findings"."file_path" like 'enc1:%' or "inspection_findings"."file_path" like 'enc2:%') and ("inspection_findings"."symbol_name" like 'enc1:%' or "inspection_findings"."symbol_name" like 'enc2:%') and ("inspection_findings"."mechanism" like 'enc1:%' or "inspection_findings"."mechanism" like 'enc2:%') and ("inspection_findings"."fix" like 'enc1:%' or "inspection_findings"."fix" like 'enc2:%') and ("inspection_findings"."fix_sketch" like 'enc1:%' or "inspection_findings"."fix_sketch" like 'enc2:%') and ("inspection_findings"."fix_guidance" like 'enc1:%' or "inspection_findings"."fix_guidance" like 'enc2:%') and ("inspection_findings"."evidence_digest" like 'enc1:%' or "inspection_findings"."evidence_digest" like 'enc2:%') and ("inspection_findings"."title" like 'enc1:%' or "inspection_findings"."title" like 'enc2:%') and ("inspection_findings"."note" like 'enc1:%' or "inspection_findings"."note" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_evidence_ciphertext" CHECK ((("inspections"."read_evidence" #>> '{}') like 'enc1:%' or ("inspections"."read_evidence" #>> '{}') like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD CONSTRAINT "topic_repositories_baseline_ciphertext" CHECK ((("topic_repositories"."read_baseline" #>> '{}') like 'enc1:%' or ("topic_repositories"."read_baseline" #>> '{}') like 'enc2:%'));