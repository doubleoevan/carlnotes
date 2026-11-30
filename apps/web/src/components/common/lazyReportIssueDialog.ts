import { lazyDialog } from "@/lib/lazyDialog"

export const { Dialog: ReportIssueDialog, preload: preloadReportIssueDialog } = lazyDialog(
	async () => (await import("@/components/common/ReportIssueDialog")).ReportIssueDialog,
)
