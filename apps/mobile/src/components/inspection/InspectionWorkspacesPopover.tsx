// the app's count of the workspaces an Inspection read, which opens their list in a sheet, as the app shows the web's
// popovers: a link on the repository line, whose sheet links each workspace to GitHub with the external link icon, and a
// pill on a film or podcast episode card that keeps its press off the card's
import {
	type InspectionWorkspacesPopoverElements,
	type InspectionWorkspacesVariant,
	InspectionWorkspacesPopover as SharedInspectionWorkspacesPopover,
} from "@carlnotes/core/components/InspectionWorkspacesPopover"
import { toPodcastEpisodePillClass } from "@carlnotes/core/components/PodcastEpisodePill"
import { cn } from "@carlnotes/nightshift/classNames"
import { ExternalLink } from "lucide-react-native"
import { type ComponentProps, type ComponentRef, useRef, useState } from "react"
import { Pressable, View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Sheet } from "@/components/common/Sheet"
import { toTouchTargetHitSlop } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"

// the opener's and its label's classes in each variant
const TRIGGER_CLASSES: Record<InspectionWorkspacesVariant, string> = {
	link: "",
	pill: cn(toPodcastEpisodePillClass(false), "shrink-0 flex-row active:opacity-75"),
	text: "active:opacity-75",
}
const TRIGGER_TEXT_CLASSES: Record<InspectionWorkspacesVariant, string> = {
	link: "text-sm text-link",
	pill: "text-xs font-semibold text-link",
	text: "text-xs text-muted-foreground",
}

const ELEMENTS: InspectionWorkspacesPopoverElements = {
	Popover: WorkspacesSheet,
	Workspace: WorkspaceRow,
}

// one workspace in the sheet, a link to its folder on GitHub with the external link icon if the line gives its url
function WorkspaceRow({ label, isPath, href }: ComponentProps<InspectionWorkspacesPopoverElements["Workspace"]>) {
	const labelClass = cn("text-sm", isPath && "font-mono")
	if (!href) {
		return <Text className={cn("px-4 py-1.5", labelClass)}>{label}</Text>
	}
	return (
		<AnchorLink
			href={href}
			accessibilityLabel={label}
			className="min-h-11 flex-row items-center gap-1.5 px-4 active:opacity-75"
		>
			<Text className={cn("shrink text-link", labelClass)}>{label}</Text>
			<Icon as={ExternalLink} className="size-3.5 text-link" />
		</AnchorLink>
	)
}

// the count as a button that opens the sheet of the workspaces, and the button that focus returns to as it closes
function WorkspacesSheet({
	label,
	title,
	variant,
	children,
}: ComponentProps<InspectionWorkspacesPopoverElements["Popover"]>) {
	const [isOpen, setIsOpen] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	return (
		<>
			<Pressable
				ref={triggerRef}
				accessibilityRole="button"
				accessibilityLabel={label}
				accessibilityState={{ expanded: isOpen }}
				hitSlop={toTouchTargetHitSlop(24)}
				className={TRIGGER_CLASSES[variant]}
				onPress={(event) => {
					event.stopPropagation()
					setIsOpen(true)
				}}
			>
				<Text className={TRIGGER_TEXT_CLASSES[variant]}>{label}</Text>
			</Pressable>
			{isOpen && (
				<Sheet title={title} triggerRef={triggerRef} onClose={() => setIsOpen(false)}>
					<View className="pb-4">{children}</View>
				</Sheet>
			)}
		</>
	)
}

/**
 * The count of the workspaces an Inspection read, which opens their list, each linked to its folder on GitHub if the
 * repository's files' url is given, or nothing for the whole repository.
 */
export function InspectionWorkspacesPopover({
	modulePaths,
	variant,
	treeUrl,
}: {
	modulePaths: string[] | null | undefined
	variant: InspectionWorkspacesVariant
	treeUrl?: string
}) {
	return (
		<SharedInspectionWorkspacesPopover
			modulePaths={modulePaths}
			variant={variant}
			treeUrl={treeUrl}
			elements={ELEMENTS}
		/>
	)
}
