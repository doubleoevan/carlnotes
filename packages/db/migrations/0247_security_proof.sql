SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "security_proof" jsonb,
ADD CONSTRAINT "inspection_findings_proof_ciphertext" CHECK ((("inspection_findings"."security_proof" #>> '{}') like 'enc1:%' or ("inspection_findings"."security_proof" #>> '{}') like 'enc2:%'));