import {
	ViewerCountLine as SharedViewerCountLine,
	type ViewerCountLineElements,
	type ViewerCountLineProps,
} from "@carlnotes/core/components/ViewerCountLine"
import { fontFamilies } from "@carlnotes/nightshift/typography"
import { View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { FlashingCount } from "@/components/common/FlashingCount"
import { Text } from "@/components/primitives/text"
import { COUNTS_LINE_CLASS } from "@/sectionClasses"

// the app's elements. the line keeps one line of height while it is empty, and a Dashboard link reads in the display
// font like the count's label
const VIEWER_COUNT_LINE_ELEMENTS: ViewerCountLineElements = {
	Line: ({ children }) => <View className={COUNTS_LINE_CLASS}>{children}</View>,
	Count: FlashingCount,
	DashboardLink: ({ label, path }) => (
		<AnchorLink href={path} accessibilityLabel={label}>
			<Text style={{ fontFamily: fontFamilies.display.name }} className="text-sm text-link">
				{label}
			</Text>
		</AnchorLink>
	),
}

/**
 * Shows the Visitors line at the end of a profile, team, or Topic Post screen, with any extra count. The count is read
 * only while the screen is the active route, and a screen whose read saved its count shows that count first.
 */
export function ViewerCountLine({
	isActiveRoute,
	...props
}: Pick<ViewerCountLineProps, "viewerCountPage" | "savedViewerCount" | "extraCount"> & { isActiveRoute: boolean }) {
	return <SharedViewerCountLine {...props} isEnabled={isActiveRoute} elements={VIEWER_COUNT_LINE_ELEMENTS} />
}
