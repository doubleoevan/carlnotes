import {
	isPlatformDashboardWindow,
	PLATFORM_DASHBOARD_WINDOW_CHOICES,
	type PlatformDashboardSummary,
	type PlatformDashboardWindow,
	toPlatformDashboardDetails,
	toPlatformDashboardHeading,
	toPlatformDashboardPath,
	toPlatformDashboardWindowLabel,
} from "@carlnotes/contracts/platformDashboard"
import { DashboardSummaryStrip } from "@carlnotes/core/components/DashboardSummaryStrip"
import { PLATFORM_DASHBOARD_COUNT_SKELETON_WIDTHS } from "@carlnotes/core/lib/dashboardChartSkeleton"
import type { ReactNode } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { DetailsLine } from "@/components/common/DetailsLine"
import { toWebDashboardElements } from "@/components/dashboard/dashboardElements"
import { WEB_DASHBOARD_CHART_RENDERERS } from "@/components/dashboard/webDashboardChartRenderers"
import { NewTopicButton } from "@/components/topic/TopicEditorChoiceDialog"
import {
	MENU_OPTION_CLASS,
	PAGE_CLASS,
	PAGE_TITLE_CLASS,
	PLAIN_PAGE_BUTTON_CLASS,
	SKELETON_SHAPE_CLASS,
} from "@/lib/styleClasses"

export const platformDashboardElements = toWebDashboardElements(WEB_DASHBOARD_CHART_RENDERERS)
const WindowSelect = platformDashboardElements.Select

type Props = {
	window: PlatformDashboardWindow
	summary?: PlatformDashboardSummary
	isPending: boolean
	children: ReactNode
	onWindowChange?: (window: PlatformDashboardWindow) => void
	onNewTopic?: () => void
}

/** The public heading and responsive count strip shared with the pre-hydration shell. */
export function PlatformDashboardLayout({ window, summary, isPending, children, onWindowChange, onNewTopic }: Props) {
	return (
		<main className={PAGE_CLASS}>
			<div className="mt-1 mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
				{/* window and page title */}
				<div className="flex items-center gap-2">
					<div className="hidden scripted:block">
						<WindowSelect
							triggerVariant="plain"
							label="Specials window"
							choices={PLATFORM_DASHBOARD_WINDOW_CHOICES}
							value={window}
							onChange={(value) => {
								if (value !== window && isPlatformDashboardWindow(value)) {
									onWindowChange?.(value)
								}
							}}
						/>
					</div>
					<details className="relative scripted:hidden">
						<summary
							className={`${PLAIN_PAGE_BUTTON_CLASS} cursor-pointer`}
							aria-label={`Specials window, ${toPlatformDashboardWindowLabel(window)}`}
						>
							{toPlatformDashboardWindowLabel(window)} ▾
						</summary>
						<div className="absolute left-0 z-10 mt-1 min-w-28 rounded-md border bg-popover p-1 shadow-raised">
							{PLATFORM_DASHBOARD_WINDOW_CHOICES.map(({ value, label }) => (
								<AnchorLink
									key={value}
									className={MENU_OPTION_CLASS}
									href={toPlatformDashboardPath(value)}
									aria-current={window === value ? "page" : undefined}
								>
									{label}
								</AnchorLink>
							))}
						</div>
					</details>
					<h1 aria-label={toPlatformDashboardHeading(window)} className={PAGE_TITLE_CLASS}>
						Specials
					</h1>
				</div>
				{/* counts share the title row on wide screens and use the full row below on phones */}
				<div className="col-span-2 row-start-2 min-w-0 empty:hidden sm:col-span-1 sm:col-start-2 sm:row-start-1">
					{summary ? (
						<DashboardSummaryStrip details={toPlatformDashboardDetails(summary)} elements={{ DetailsLine }} />
					) : (
						isPending && (
							<div aria-hidden="true" className="hidden flex-wrap items-center gap-x-2 gap-y-2 py-1 scripted:flex">
								{PLATFORM_DASHBOARD_COUNT_SKELETON_WIDTHS.map((width) => (
									<span key={width} className={`${SKELETON_SHAPE_CLASS} h-3 max-w-full`} style={{ width }} />
								))}
							</div>
						)
					)}
				</div>
				<div className="col-start-2 row-start-1 justify-self-end sm:col-start-3">
					<NewTopicButton onNewTopic={onNewTopic ?? (() => {})} />
				</div>
			</div>
			{children}
		</main>
	)
}
