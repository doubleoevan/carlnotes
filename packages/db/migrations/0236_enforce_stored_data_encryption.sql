SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "attachments"
	ALTER COLUMN "context" DROP DEFAULT,
	ADD CONSTRAINT "attachments_context_ciphertext" CHECK ("context" like 'enc1:%' or "context" like 'enc2:%');--> statement-breakpoint
ALTER TABLE "chat_attachments"
	ALTER COLUMN "context" DROP DEFAULT,
	ADD CONSTRAINT "chat_attachments_context_ciphertext" CHECK ("context" like 'enc1:%' or "context" like 'enc2:%'),
	ADD CONSTRAINT "chat_attachments_raw_text_ciphertext" CHECK ("raw_text" like 'enc1:%' or "raw_text" like 'enc2:%');--> statement-breakpoint
ALTER TABLE "room_attachments"
	ALTER COLUMN "context" DROP DEFAULT,
	ADD CONSTRAINT "room_attachments_context_ciphertext" CHECK ("context" like 'enc1:%' or "context" like 'enc2:%');--> statement-breakpoint
ALTER TABLE "room_summaries"
	ADD CONSTRAINT "room_summaries_summary_ciphertext" CHECK ("summary" like 'enc1:%' or "summary" like 'enc2:%');
