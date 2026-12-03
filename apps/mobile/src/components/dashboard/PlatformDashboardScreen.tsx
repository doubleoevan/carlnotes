import {
	isPlatformDashboardWindow,
	PLATFORM_DASHBOARD_WINDOW_CHOICES,
	type PlatformDashboardWindow,
	toPlatformDashboardDetails,
	toPlatformDashboardHeading,
	toPlatformDashboardPath,
} from "@carlnotes/contracts/platformDashboard"
import { DashboardSummaryStrip } from "@carlnotes/core/components/DashboardSummaryStrip"
import { usePlatformDashboard } from "@carlnotes/core/hooks/usePlatformDashboard"
import { PLATFORM_DASHBOARD_COUNT_SKELETON_WIDTHS } from "@carlnotes/core/lib/dashboardChartSkeleton"
import { toChartSeriesColors } from "@carlnotes/nightshift/chartTheme"
import { router } from "expo-router"
import { useWindowDimensions, View } from "react-native"
import { DetailsLine } from "@/components/common/DetailsLine"
import { SkeletonPulse } from "@/components/common/SkeletonPulse"
import { PageScreen } from "@/components/layout/PageScreen"
import { Text } from "@/components/primitives/text"
import { NewTopicButton } from "@/components/topic/TopicHomeActions"
import { toPlatformPath } from "@/platformPath"
import { SKELETON_SHAPE_CLASS } from "@/sectionClasses"
import { useColorMode } from "@/theme"
import { MOBILE_DASHBOARD_ELEMENTS } from "./dashboardElements"

// The platform Dashboard uses the same touch controls, chart cards and detail sheet as Topic Specials.
const WindowSelect = MOBILE_DASHBOARD_ELEMENTS.Select
export function PlatformDashboardScreen({ window }: { window: PlatformDashboardWindow }) {
	const { page, charts, refresh, isPending, isRefreshing } = usePlatformDashboard({
		window,
		seriesColors: toChartSeriesColors(useColorMode()),
		elements: MOBILE_DASHBOARD_ELEMENTS,
		onItemPress: (path) => router.push(toPlatformPath(path)),
	})
	const picker = (
		<WindowSelect
			triggerVariant="plain"
			label="Specials window"
			value={window}
			choices={PLATFORM_DASHBOARD_WINDOW_CHOICES}
			onChange={(value) => {
				if (value === window || !isPlatformDashboardWindow(value)) {
					return
				}
				router.push(toPlatformDashboardPath(value))
			}}
		/>
	)
	// Match the web header across its small-screen breakpoint.
	const isNarrow = useWindowDimensions().width < 640
	const counts = page ? (
		<View className="min-w-0 shrink">
			<DashboardSummaryStrip details={toPlatformDashboardDetails(page.summary)} elements={{ DetailsLine }} />
		</View>
	) : (
		isPending && (
			<View className="w-72 shrink" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
				<SkeletonPulse>
					<View className="flex-row flex-wrap items-center gap-x-2 gap-y-2 py-1">
						{PLATFORM_DASHBOARD_COUNT_SKELETON_WIDTHS.map((width) => (
							<View key={width} className={`${SKELETON_SHAPE_CLASS} h-3 max-w-full`} style={{ width }} />
						))}
					</View>
				</SkeletonPulse>
			</View>
		)
	)
	return (
		<PageScreen
			title={toPlatformDashboardHeading(window)}
			hasNewTopicButton
			header={
				<View className="gap-2">
					<View className="flex-row flex-wrap items-center justify-between gap-3">
						<View className="max-w-full flex-row items-center gap-3">
							{/* window and page title */}
							<View className="flex-row items-center gap-2">
								{picker}
								<Text
									accessibilityRole="header"
									accessibilityLabel={toPlatformDashboardHeading(window)}
									className="font-display text-2xl"
								>
									Specials
								</Text>
							</View>
							{!isNarrow && counts}
						</View>
						<View className="ml-auto">
							<NewTopicButton signupReturnPath={`${toPlatformDashboardPath(window)}?createTopic=1`} />
						</View>
					</View>
					{isNarrow && counts}
				</View>
			}
			contentClassName="mt-2 gap-0"
			isRefreshing={isRefreshing}
			onRefresh={() => void refresh()}
		>
			{charts}
		</PageScreen>
	)
}
