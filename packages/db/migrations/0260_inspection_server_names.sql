SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "inspection_server_names" (
	"finding_id" text NOT NULL,
	"placeholder" text NOT NULL,
	"real_name" text NOT NULL,
	CONSTRAINT "inspection_server_names_finding_id_placeholder_pk" PRIMARY KEY("finding_id","placeholder"),
	CONSTRAINT "inspection_server_names_ciphertext" CHECK (("inspection_server_names"."real_name" like 'enc1:%' or "inspection_server_names"."real_name" like 'enc2:%')),
	CONSTRAINT "inspection_server_names_placeholder" CHECK ("inspection_server_names"."placeholder" ~ '^(private-server|path)-[0-9a-f]{8}$')
);
--> statement-breakpoint
ALTER TABLE "inspection_server_names" ADD CONSTRAINT "inspection_server_names_finding_id_inspection_findings_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."inspection_findings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_server_names_placeholder_idx" ON "inspection_server_names" USING btree ("placeholder");