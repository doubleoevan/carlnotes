// the app's Inspection Finding row and popup: a numbered row like a Topic finding's that opens the popup in a sheet,
// the repository host's icon, and the popup's heading, metadata line, sections, text, links, buttons, and rating
import type { InspectionFindingInfoElements } from "@carlnotes/core/components/InspectionFindingInfo"
import type { InspectionFindingsListElements } from "@carlnotes/core/components/InspectionFindingsList"
import { cn } from "@carlnotes/nightshift/classNames"
import { ExternalLink, Globe } from "lucide-react-native"
import { type ComponentProps, type ComponentRef, type ReactNode, type RefObject, useRef, useState } from "react"
import { Text as NativeText, Pressable, View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { DashedDividers } from "@/components/common/DashedDividers"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { Sheet } from "@/components/common/Sheet"
import { MOBILE_RADIO_GROUP_ELEMENTS } from "@/components/dashboard/dashboardElements"
import { Button, toTouchTargetHitSlop } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { RatingWithFeedback } from "@/components/primitives/rating-with-feedback"
import { Text } from "@/components/primitives/text"
import { GithubIcon } from "@/components/session/OAuthProviderIcons"
import { FindingRank, FindingTitleButton } from "@/components/topic/TopicFindingSummary"
import { TopicInfoSection } from "@/components/topic/TopicInfoSection"
import { toTypeRoleStyle } from "@/typeRoleStyles"

// each text tone's classes: the finding's prose, a muted note, and an error
const TEXT_TONE_CLASSES = {
	body: "text-sm",
	muted: "text-sm text-muted-foreground",
	error: "text-sm text-destructive",
} as const

/**
 * The repository host's icon: GitHub's logo for github.com, and the globe for any other, at a favicon's size.
 */
export function RepositoryHostIcon({ host }: { host: string }) {
	return host === "github.com" ? (
		<GithubIcon className="text-foreground" />
	) : (
		<Icon as={Globe} className="size-4 text-muted-foreground" />
	)
}

/**
 * The sheet of an Inspection Finding's popup in place of the web's popover, under its heading, as "Performance issue",
 * which returns focus to the trigger.
 */
export function InspectionFindingSheet({
	heading,
	triggerRef,
	onClose,
	children,
}: {
	heading: string
	triggerRef?: RefObject<ComponentRef<typeof View> | null>
	onClose: () => void
	children: ReactNode
}) {
	return (
		<Sheet title={heading} triggerRef={triggerRef} onClose={onClose}>
			<View className="gap-2">{children}</View>
		</Sheet>
	)
}

/**
 * The popup's elements: the Topic finding's heading with the title linked out to the lines, the host's icon and the
 * texts under it, the info sections with dashed lines between them, the standard buttons, the Dashboard's radio
 * buttons, the rating, and the dismissal's confirmation sheet.
 */
export const INSPECTION_FINDING_INFO_ELEMENTS: InspectionFindingInfoElements = {
	// the host's icon left of the title, then the metadata line under the title at the left as the web's narrow screen
	// shows it, with the pills after the commit
	Heading: ({ title, href, host, pills, children }) => (
		<View className="mb-3 gap-1">
			<View className="flex-row items-center gap-1.5">
				<RepositoryHostIcon host={host} />
				<AnchorLink
					href={href}
					accessibilityLabel={`Open ${title}`}
					hitSlop={toTouchTargetHitSlop(44)}
					className="min-h-11 min-w-0 shrink flex-row items-center gap-1 active:opacity-75"
				>
					<NativeText style={toTypeRoleStyle("label")} className="shrink text-link">
						{title}
					</NativeText>
					<Icon as={ExternalLink} className="size-3.5 text-link" />
				</AnchorLink>
			</View>
			<View className="flex-row flex-wrap items-center gap-1.5">
				{children}
				{pills}
			</View>
		</View>
	),
	// the host's icon and the source's name if a host is given, and "at" and the commit, which wrap together after the
	// last text
	Metadata: ({ host, sourceName = host, sourceHref, texts, commit }) => (
		<>
			{host && <RepositoryHostIcon host={host} />}
			{sourceHref && sourceName && (
				<>
					<AnchorLink href={sourceHref} accessibilityLabel={`Open ${sourceName}`} hitSlop={toTouchTargetHitSlop(20)}>
						<Text className="text-xs text-link">{sourceName}</Text>
					</AnchorLink>
					{texts.length > 0 && <Text className="text-xs text-muted-foreground">·</Text>}
				</>
			)}
			<DotSeparatedTexts texts={sourceName && !sourceHref ? [sourceName, ...texts] : texts} />
			{commit && (
				<View className="-ml-0.5 flex-row items-center">
					<Text className="text-xs text-muted-foreground">{"at "}</Text>
					<AnchorLink
						href={commit.url}
						accessibilityLabel={`Open commit ${commit.label} on GitHub`}
						hitSlop={toTouchTargetHitSlop(20)}
					>
						<Text className="font-mono text-xs text-link">{commit.label}</Text>
					</AnchorLink>
				</View>
			)}
		</>
	),
	// the dashed lines between the sections, each block with the section's padding
	Sections: ({ children }) => (
		<View>
			<DashedDividers isPadded>{children}</DashedDividers>
		</View>
	),
	Section: ({ label, children }) => <TopicInfoSection label={label}>{children}</TopicInfoSection>,
	Text: ({ text, tone }) => (
		<Text selectable className={TEXT_TONE_CLASSES[tone]}>
			{text}
		</Text>
	),
	// the lines the permalink opens, in the standard link color
	Link: ({ label, href }) => (
		<AnchorLink href={href} accessibilityLabel={label} hitSlop={toTouchTargetHitSlop(20)} className="self-start">
			<Text className="text-sm text-link">{label}</Text>
		</AnchorLink>
	),
	Inline: ({ children }) => <View className="flex-row flex-wrap items-center gap-2">{children}</View>,
	Actions: ({ children }) => <View className="flex-row flex-wrap items-center justify-end gap-2">{children}</View>,
	// the buttons at the size of the Fix Prompt's Copy, which share its row
	Button: ({ label, onPress, isDisabled, variant }) => (
		<Button variant={variant} accessibilityLabel={label} disabled={isDisabled} onPress={onPress} className="self-start">
			<Text>{label}</Text>
		</Button>
	),
	RadioGroup: MOBILE_RADIO_GROUP_ELEMENTS,
	Rating: RatingWithFeedback,
	// the dismissal's confirmation in a sheet pushed over the popup's sheet, in place of the web's dialog
	DismissDialog: ({ title, description, onClose, children }) => (
		<Sheet title={title} onClose={onClose}>
			<Text className="text-sm text-muted-foreground">{description}</Text>
			<View className="mt-3 gap-3">{children}</View>
		</Sheet>
	),
}

/**
 * One finding's row, as a Topic finding's is: its number, its title, which is the popup's trigger for a screen reader,
 * and the line under it. A press anywhere else on the row opens the popup too, and the pills stop their own presses.
 * The list's top row always comes before the first row, so every row has its dashed line over it.
 */
export function InspectionFindingRow({
	rank,
	isFirst,
	title,
	isMuted,
	isHighlighted,
	metadata,
	heading,
	info,
}: ComponentProps<InspectionFindingsListElements["Row"]>) {
	// whether the popup is open, and the title it returns focus to
	const [isInfoOpen, setIsInfoOpen] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	return (
		<>
			{/* the number, then the title and the line under it, tinted while the player is on the finding's chapter */}
			<Pressable
				accessible={false}
				onPress={() => setIsInfoOpen(true)}
				className={cn(
					"flex-row items-start gap-2.5 px-3 py-3 active:bg-accent",
					// a dashed line between rows, none above the page's first under the counts
					!isFirst && "border-t border-dashed border-separator-strong",
					isHighlighted && "bg-muted/70",
				)}
			>
				<FindingRank rank={rank} />
				<View className="min-w-0 flex-1 gap-0.5">
					<FindingTitleButton
						title={title}
						isMuted={isMuted}
						numberOfLines={2}
						accessibilityHint="Opens the issue's fix and its actions"
						triggerRef={triggerRef}
						isInfoOpen={isInfoOpen}
						onOpen={() => setIsInfoOpen(true)}
					/>
					<View className="flex-row flex-wrap items-center gap-1.5">{metadata}</View>
				</View>
			</Pressable>
			{/* the popup, which returns focus to the title */}
			{isInfoOpen && (
				<InspectionFindingSheet heading={heading} triggerRef={triggerRef} onClose={() => setIsInfoOpen(false)}>
					{info}
				</InspectionFindingSheet>
			)}
		</>
	)
}
