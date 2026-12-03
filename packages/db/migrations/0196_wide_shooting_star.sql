SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- the previous release no longer reads site_dashboard_snapshots. Both snapshot table names first appear in this change.
ALTER TABLE "site_dashboard_snapshots" RENAME TO "platform_dashboard_snapshots";
