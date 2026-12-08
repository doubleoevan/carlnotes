SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "private_module_paths" jsonb;--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "private_repository" jsonb;--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "private_module_paths" jsonb;--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspection_module_ciphertext" CHECK ((("inspections"."private_module_paths" #>> '{}') like 'enc1:%' or ("inspections"."private_module_paths" #>> '{}') like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspection_no_public_paths" CHECK ("inspections"."repository_visibility" = 'public' or "inspections"."module_paths" is null);--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD CONSTRAINT "topic_repository_private_fields" CHECK ((("topic_repositories"."private_repository" #>> '{}') like 'enc1:%' or ("topic_repositories"."private_repository" #>> '{}') like 'enc2:%') and (("topic_repositories"."private_module_paths" #>> '{}') like 'enc1:%' or ("topic_repositories"."private_module_paths" #>> '{}') like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD CONSTRAINT "topic_repository_no_public_paths" CHECK ("topic_repositories"."repository_visibility" = 'public' or "topic_repositories"."module_paths" is null);