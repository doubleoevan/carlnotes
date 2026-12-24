SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "private_server_placeholders" jsonb;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD CONSTRAINT "inspection_findings_placeholders_ciphertext" CHECK ((("inspection_findings"."private_server_placeholders" #>> '{}') like 'enc1:%' or ("inspection_findings"."private_server_placeholders" #>> '{}') like 'enc2:%'));
