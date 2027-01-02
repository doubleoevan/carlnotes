import { lazyDialog } from "@/lib/lazyDialog"

// The menu preloads only the dialogs that its page offers.
export const { Dialog: RankDialog, preload: preloadRankDialog } = lazyDialog(
	async () => (await import("@/components/common/RankDialog")).RankDialog,
)
export const { Dialog: ProfileRankDialog, preload: preloadProfileRankDialog } = lazyDialog(
	async () => (await import("@/components/common/RankDialog")).ProfileRankDialog,
)
export const { Dialog: HomeTopicPostRankDialog, preload: preloadHomeTopicPostRankDialog } = lazyDialog(
	async () => (await import("@/components/topicPost/HomeTopicPostRankDialog")).HomeTopicPostRankDialog,
)
export { preloadShareTopic, ShareTopic } from "@/components/share/ShareTopic"
export const { Dialog: EditImageDialog } = lazyDialog(
	async () => (await import("@/components/topic/EditImageDialog")).EditImageDialog,
)
export const { Dialog: TopicTransferDialog } = lazyDialog(
	async () => (await import("@/components/topic/TopicTransferDialog")).TopicTransferDialog,
)
export const { Dialog: ConfirmDialog, preload: preloadConfirmDialog } = lazyDialog(
	async () => (await import("@/components/common/ConfirmDialog")).ConfirmDialog,
)
export const { Dialog: AddToAiDialog, preload: preloadAddToAiDialog } = lazyDialog(
	async () => (await import("@/components/common/AddToAiDialog")).AddToAiDialog,
)
export { preloadReportIssueDialog, ReportIssueDialog } from "./lazyReportIssueDialog"
