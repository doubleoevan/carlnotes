// the app's repository line elements, which an inspection Topic's header, its podcast episode's header, and its info
// sheet share
import type { InspectionRepositoryLineElements } from "@carlnotes/core/components/InspectionRepositoryLine"
import { cn } from "@carlnotes/nightshift/classNames"
import { View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Text } from "@/components/primitives/text"
import { InspectionWorkspacesPopover } from "./InspectionWorkspacesPopover"
import { RepositoryHostIcon } from "./inspectionFindingElements"

// each text tone's classes in the repository line: the muted "at"
const LINE_TONE_CLASSES = {
	muted: "text-sm text-muted-foreground",
} as const

/**
 * The app's repository line elements, which the header and the info sheet show over the byline: one row of small text
 * whose parts wrap from the left one at a time, with the links in the standard link color, the commit in code, and the
 * picked workspaces' count opening their sheet.
 */
export const INSPECTION_REPOSITORY_LINE_ELEMENTS: InspectionRepositoryLineElements = {
	Inline: ({ children }) => <View className="flex-row flex-wrap items-center gap-x-1.5 gap-y-1">{children}</View>,
	Part: ({ children }) => <View className="max-w-full shrink flex-row items-center gap-1.5">{children}</View>,
	HostIcon: RepositoryHostIcon,
	Text: ({ text, tone }) => <Text className={LINE_TONE_CLASSES[tone]}>{text}</Text>,
	Link: ({ label, href, isCode }) => (
		<AnchorLink href={href} accessibilityLabel={label}>
			<Text className={cn("text-sm text-link", isCode && "font-mono")}>{label}</Text>
		</AnchorLink>
	),
	Workspaces: ({ modulePaths, treeUrl }) => (
		<InspectionWorkspacesPopover modulePaths={modulePaths} variant="link" treeUrl={treeUrl} />
	),
}
