import { type FetchTopicPageOptions, sendManualScan, sendStopScan } from "@carlnotes/client/topicClient"
import { PLANS_PATH, PURCHASE_COPY } from "@carlnotes/contracts/plans"
import {
	DAILY_SCANS_USED_LABEL,
	MANUAL_SCAN_PAUSED_LABEL,
	SCAN_SPENT_BUDGET_LABEL,
} from "@carlnotes/contracts/scanFailure"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { useManualScanProgress } from "@carlnotes/core/hooks/useManualScanProgress"
import { useTopicScanStatusPoll } from "@carlnotes/core/hooks/useTopicScanStatusPoll"
import { isManualScanShown } from "@carlnotes/core/lib/topicActions"
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
import { router } from "expo-router"
import { CirclePause } from "lucide-react-native"
import { Alert, View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { usePageMutation } from "@/hooks/usePageMutation"
import { usePollWhileScanning } from "@/hooks/useTopicScan"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/pageButtonClasses"
import { TOPIC_KIND_ICONS } from "./topicKindIcons"

/**
 * Starts and stops manual scans with shared progress tracking.
 */
export function TopicScanButton({
	topic,
	onScanned,
}: {
	topic: TopicResponse
	onScanned: (fetchTopicPageOptions?: FetchTopicPageOptions) => Promise<void>
}) {
	// track manual scan progress. poll from the press until the scan row arrives and while the scan's podcast episode
	// records, if the screen is active. each tick reads the Topic's scan status, and reads the page only if the status
	// changed
	const progress = useManualScanProgress(topic.scans)
	const mutation = usePageMutation(onScanned)
	const isRunning = progress.isScanning || progress.isRunningScan
	const scanStatusPoll = useTopicScanStatusPoll({ topic, reloadTopicPage: () => onScanned({ isPoll: true }) })
	usePollWhileScanning({
		isScanning: isRunning || scanStatusPoll.isPodcastEpisodePending,
		reload: scanStatusPoll.reload,
		toPollMs: scanStatusPoll.toPollMs,
	})
	// the daily quota's alert opens Plans where the store sells the user a plan
	const { canPurchase } = usePurchaseOffers()
	const dailyScansBlockedPath = canPurchase ? PLANS_PATH : null
	if (!isManualScanShown(topic)) {
		return null
	}
	const { topicKindIcon, startButton } = toTopicKindDefinition(topic)
	// alert why a scan is blocked, with the button to the screen that explains it: See account for a budget stop, and See
	// plans for the daily quota where the store sells the user a plan
	function handleBlocked(message: string, blockedPath: "/account" | typeof PLANS_PATH | null): void {
		Alert.alert(startButton.startLabel, message, [
			{ text: "Close", style: "cancel" },
			...(blockedPath
				? [
						{
							text: blockedPath === PLANS_PATH ? PURCHASE_COPY.seePlans : "See account",
							onPress: () => router.push(blockedPath),
						},
					]
				: []),
		])
	}
	async function handleScan(): Promise<void> {
		// check the account budget, pause state, and daily scan allowance
		if (topic.isSpendExhausted) {
			handleBlocked(SCAN_SPENT_BUDGET_LABEL, "/account")
			return
		}
		if (topic.isManualScanPaused) {
			handleBlocked(MANUAL_SCAN_PAUSED_LABEL, "/account")
			return
		}
		if ((topic.manualScansRemaining ?? 0) <= 0) {
			handleBlocked(DAILY_SCANS_USED_LABEL, dailyScansBlockedPath)
			return
		}

		// start the manual scan and clear progress if the request is rejected
		progress.startScan()
		try {
			const manualScanResult = await sendManualScan(topic.id)
			if (manualScanResult === "budget" || manualScanResult === "paused") {
				progress.stopScan()
				handleBlocked(manualScanResult === "budget" ? SCAN_SPENT_BUDGET_LABEL : MANUAL_SCAN_PAUSED_LABEL, "/account")
			}
		} catch (error) {
			progress.stopScan()
			throw error
		}
	}
	return (
		<View className="gap-2">
			{isRunning ? (
				<View className="flex-row items-center gap-2">
					<Text className="font-display text-link">{startButton.runningLabel}</Text>
					{progress.isScanning && (
						<Button
							variant="ghost"
							size="icon"
							accessibilityLabel={startButton.stopLabel}
							disabled={mutation.isPending || progress.isCancellingScan}
							onPress={() =>
								void mutation.run(async () => {
									// request cancellation and restore the control if it fails
									progress.cancelScan()
									try {
										await sendStopScan(topic.id)
									} catch (error) {
										progress.stopCancelling()
										throw error
									}
								})
							}
						>
							<Icon as={CirclePause} />
						</Button>
					)}
				</View>
			) : (
				<Button
					className={HIGHLIGHTED_PAGE_BUTTON_CLASS}
					accessibilityLabel={startButton.startLabel}
					disabled={mutation.isPending}
					onPress={() => void mutation.run(handleScan)}
				>
					<Icon as={TOPIC_KIND_ICONS[topicKindIcon]} className="size-4" accessible={false} />
					<Text>{startButton.startLabel}</Text>
				</Button>
			)}
			{mutation.error && <Text className="text-sm text-destructive">{mutation.error}</Text>}
		</View>
	)
}
