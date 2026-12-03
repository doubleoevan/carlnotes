import { authClient } from "@carlnotes/client/authClient"
import {
	type PlatformDashboardPageRead,
	type PlatformDashboardWindow,
	toPlatformDashboardHeading,
	toPlatformDashboardPath,
} from "@carlnotes/contracts/platformDashboard"
import { toCountLabel } from "@carlnotes/contracts/text"
import { usePlatformDashboard } from "@carlnotes/core/hooks/usePlatformDashboard"
import { toChartSeriesColors } from "@carlnotes/nightshift/chartTheme"
import { useNavigate, useRouter } from "@tanstack/react-router"
import { useEffect, useRef } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { PlatformDashboardLayout, platformDashboardElements } from "@/components/dashboard/PlatformDashboardLayout"
import { TitleAndDetailsRow } from "@/components/search/TitleAndDetailsRow"
import { useNewTopicDialog } from "@/components/topic/TopicEditorChoiceDialog"
import { useIsHydrating } from "@/hooks/useBrowserValue"
import { useColorMode } from "@/hooks/useColorMode"
import { usePageTitle } from "@/hooks/usePageTitle"
import { useRegisterPageActions } from "@/stores/pageActionsStore"

/** Shows linked Topic rankings without scripting and independent chart choices after hydration. */
export function PlatformDashboardPage({
	window,
	initialPage,
	createTopic = false,
}: {
	window: PlatformDashboardWindow
	initialPage?: PlatformDashboardPageRead
	createTopic?: boolean
}) {
	const navigate = useNavigate()
	const router = useRouter()
	const path = toPlatformDashboardPath(window)
	const { data: session } = authClient().useSession()
	const { openNewTopicDialog, newTopicDialog } = useNewTopicDialog(undefined, `${path}?createTopic=1`)
	const hasConsumedCreateTopic = useRef(false)
	// A signed-in reader returning from sign-up gets the creation choice once.
	useEffect(() => {
		if (!createTopic) {
			hasConsumedCreateTopic.current = false
			return
		}
		if (!session || hasConsumedCreateTopic.current) {
			return
		}
		hasConsumedCreateTopic.current = true
		void navigate({ to: path, replace: true, search: {} })
		openNewTopicDialog()
	}, [session, createTopic, navigate, path, openNewTopicDialog])
	// The router can retain server data on a return visit. Only hydration should skip the page read.
	const isHydrating = useIsHydrating()
	const { page, charts, isPending } = usePlatformDashboard({
		window,
		initialPage: isHydrating ? initialPage : undefined,
		elements: platformDashboardElements,
		seriesColors: toChartSeriesColors(useColorMode()),
		onItemPress: (path) => void router.navigate({ href: path }),
		renderRankedLinks: (bars) =>
			bars.map((bar, index) => (
				<TitleAndDetailsRow
					key={bar.itemId}
					rank={index + 1}
					title={<AnchorLink href={bar.path}>{bar.title}</AnchorLink>}
					details={toCountLabel(bar.count, "visitor")}
				/>
			)),
	})
	usePageTitle(page?.head.cardTitle ?? toPlatformDashboardHeading(window))
	useRegisterPageActions({ page: toPlatformDashboardHeading(window), hasNewTopicButton: true, options: [] })
	return (
		<PlatformDashboardLayout
			window={window}
			summary={page?.summary}
			isPending={isPending}
			onNewTopic={openNewTopicDialog}
			onWindowChange={(value) => void navigate({ to: toPlatformDashboardPath(value) })}
		>
			{charts}
			{newTopicDialog}
		</PlatformDashboardLayout>
	)
}
