import type { TopicFinding } from "@carlnotes/contracts/findings"
import { PLANS_PATH } from "@carlnotes/contracts/plans"
import { SITE_URL } from "@carlnotes/contracts/site"
import {
	type NumberedTopicFindingListComponents,
	type NumberedTopicFindingListProps,
	NumberedTopicFindingList as SharedTopicFindingList,
} from "@carlnotes/core/components/NumberedTopicFindingList"
import {
	TopicScanFailure as SharedTopicScanFailure,
	type TopicScanFailureComponents,
} from "@carlnotes/core/components/TopicScanFailure"
import {
	TopicScanRecap as SharedTopicScanRecap,
	type TopicScanRecapComponents,
} from "@carlnotes/core/components/TopicScanRecap"
import { isAllowedNoteUrl, toSafeNoteMarkdown } from "@carlnotes/core/lib/safeNoteMarkdown"
import type { PurchaseOffers } from "@carlnotes/core/lib/storefrontPurchaseRules"
import { type ScanRecapFields, toNotesMarkdown } from "@carlnotes/core/lib/topicScanRecap"
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
import { fontFamilies } from "@carlnotes/nightshift/typography"
import { ExternalLink } from "lucide-react-native"
import { astToNative } from "markdown-to-jsx/native"
import { Text as NativeText, type TextProps, View } from "react-native"
import { useCSSVariable } from "uniwind"
import { SpeechPlaybackButton } from "@/components/chat/SpeechPlaybackButton"
import { AnchorLink, openExternalLink } from "@/components/common/AnchorLink"
import { ScrollBox } from "@/components/common/ScrollBox"
import { type SourceRemoval, SourceResultsChart } from "@/components/common/SourceResultsChart"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { toTypeRoleStyle } from "@/typeRoleStyles"

/**
 * Presents the web's bounded diary, Source footnotes, duration, and permitted cost inside a native sheet.
 */
export function TopicScanRecap({
	scan,
	isHistory,
	findings,
	topic,
	sourceRemoval,
}: {
	scan: ScanRecapFields
	isHistory?: boolean
	findings: TopicFinding[]
	topic: { id: string; name: string; prompt: string; findings: TopicFinding[] }
	sourceRemoval?: SourceRemoval
}) {
	// a budget failure's Upgrade where the store sells the user a plan, and the recap's markdown to copy
	const { canPurchase } = usePurchaseOffers()
	const copyMarkdown = toNotesMarkdown({
		topicId: topic.id,
		topicName: topic.name,
		prompt: topic.prompt,
		note: scan.scanSummary,
		findings,
		origin: SITE_URL,
	})
	return (
		<View>
			{scan.status === "failed" && <TopicScanFailure error={scan.error} canPurchase={canPurchase} />}
			<SharedTopicScanRecap
				scan={scan}
				isHistory={isHistory}
				findings={findings}
				allowedUrls={new Set(topic.findings.map((finding) => finding.url))}
				copyMarkdown={copyMarkdown}
				sourceRemoval={sourceRemoval}
				components={SCAN_RECAP_COMPONENTS}
			/>
		</View>
	)
}

// native text and scrolling adapt the shared diary to its sheet
const SCAN_RECAP_COMPONENTS: TopicScanRecapComponents = {
	ScrollBox,
	SafeNoteText,
	TopicFindingList: NumberedTopicFindingList,
	SourceResultsChart,
	Placeholder: ({ children }) => <Text className="text-sm">{children}</Text>,
	Footer: ({ duration, costLabel }) => (
		<View className="mt-3 flex-row flex-wrap justify-between gap-3">
			<Text className="text-xs text-muted-foreground">{duration ? `${duration} taken` : ""}</Text>
			{costLabel !== null && <Text className="text-xs text-muted-foreground">cost: {costLabel}</Text>}
		</View>
	),
}

// Preserve the renderer's native link styling and checked press handler.
function SkillSourceLink({ children, ...props }: TextProps) {
	return (
		<NativeText {...props}>
			{children}
			{"\u00a0"}
			<Icon as={ExternalLink} className="size-3 text-link" accessible={false} />
		</NativeText>
	)
}

/**
 * Render safe Markdown with links to stored Findings and published Skill sources.
 */
export function SafeNoteText({
	note,
	allowedUrls,
	variant = "recap",
	onOpenLink,
}: {
	note: string
	allowedUrls?: ReadonlySet<string>
	variant?: "recap" | "article"
	onOpenLink?: () => void
}) {
	// use Nightshift's active colors and display headings for model-written notes
	const foreground = useCSSVariable("--color-foreground")
	const separator = useCSSVariable("--color-separator")
	const linkColor = useCSSVariable("--color-link")
	const textStyle = {
		...toTypeRoleStyle("body"),
		color: typeof foreground === "string" ? foreground : undefined,
		lineHeight: 22.75,
	}
	const headingStyle = {
		...textStyle,
		fontFamily: fontFamilies.display.name,
		fontWeight: "400" as const,
		marginTop: 10,
		marginBottom: 4,
	}
	return astToNative(toSafeNoteMarkdown(note, allowedUrls), {
		disableParsingRawHTML: true,
		forceBlock: true,
		styles: {
			text: textStyle,
			paragraph: variant === "article" ? { ...textStyle, marginTop: 6, marginBottom: 6 } : { marginVertical: 6 },
			link: { color: typeof linkColor === "string" ? linkColor : undefined, textDecorationLine: "underline" },
			// Match the web guide's code size, marker inset and space between list items.
			...(variant === "article" && {
				codeInline: { fontSize: textStyle.fontSize },
				listUnordered: { marginBottom: 0, gap: 4 },
				listItemBullet: { minWidth: 16 },
			}),
			strong: { fontWeight: "600" },
			heading1: headingStyle,
			heading2:
				variant === "article"
					? { ...textStyle, ...toTypeRoleStyle("bodyLarge"), fontWeight: "700", marginTop: 16, marginBottom: 0 }
					: headingStyle,
			heading3: headingStyle,
			heading4: headingStyle,
			heading5: headingStyle,
			heading6: headingStyle,
			thematicBreak: { borderColor: typeof separator === "string" ? separator : undefined, marginVertical: 10 },
		},
		// The native renderer passes the URL to onLinkPress. Its anchor component receives no href.
		onLinkPress: (href) => {
			if (isAllowedNoteUrl(href, allowedUrls)) {
				onOpenLink?.()
				void openExternalLink(href)
			}
		},
		overrides: {
			a: {
				...(variant === "article" && { component: SkillSourceLink }),
				props: { accessibilityRole: "link" },
			},
			img: { component: () => null },
		},
	})
}

/**
 * Shows the scan's numbered Finding links, sources, and relevance explanations.
 */
export function NumberedTopicFindingList(props: NumberedTopicFindingListProps) {
	return <SharedTopicFindingList {...props} components={TOPIC_FINDING_LIST_COMPONENTS} />
}

// platform list elements keep the shared Topic Finding composition readable and accessible
const TOPIC_FINDING_LIST_COMPONENTS: NumberedTopicFindingListComponents = {
	List: ({ children }) => <View className="mt-3 gap-2.5">{children}</View>,
	Row: ({ children }) => <View>{children}</View>,
	Link: ({ href, title, children }) => (
		<AnchorLink href={href} accessibilityLabel={`Open ${title}`} className="min-h-11 justify-center active:opacity-75">
			<Text className="text-sm text-link">{children}</Text>
		</AnchorLink>
	),
	Source: ({ children, topicFindingNotePlayback }) => (
		<View className="flex-row items-center gap-1">
			{children ? <Text className="shrink text-xs text-muted-foreground">{children}</Text> : null}
			{topicFindingNotePlayback && <SpeechPlaybackButton {...topicFindingNotePlayback} />}
		</View>
	),
	Explanation: ({ children }) => (
		<Text selectable className="mt-0.5 text-sm leading-relaxed">
			{children}
		</Text>
	),
}

/**
 * Shares the web's actionable failure feedback between the diary and Topic roast.
 */
export function TopicScanFailure({
	error,
	canPurchase,
}: { error: string | null } & Pick<PurchaseOffers, "canPurchase">) {
	return (
		<View className="mb-3">
			<SharedTopicScanFailure
				error={error}
				upgradePath={canPurchase ? PLANS_PATH : undefined}
				components={SCAN_FAILURE_COMPONENTS}
			/>
		</View>
	)
}

// inline links and native button targets adapt the shared recovery actions
const SCAN_FAILURE_COMPONENTS: TopicScanFailureComponents = {
	Message: ({ isPaused, children }) => (
		<Text className={isPaused ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{children}</Text>
	),
	Budget: ({ children }) => <View className="gap-2">{children}</View>,
	UpgradeLine: ({ children }) => <View className="flex-row flex-wrap items-center gap-1">{children}</View>,
	Text: ({ children }) => <Text className="text-sm text-destructive">{children}</Text>,
	Link: ({ href, isButton, children }) =>
		isButton ? (
			<Button asChild size="sm" accessibilityLabel={String(children)}>
				<AnchorLink href={`${SITE_URL}${href}`} accessibilityLabel={String(children)}>
					<Text>{children}</Text>
				</AnchorLink>
			</Button>
		) : (
			<AnchorLink href={`${SITE_URL}${href}`} accessibilityLabel={String(children)} asChild>
				<Text className="text-sm text-link underline">{children}</Text>
			</AnchorLink>
		),
}
