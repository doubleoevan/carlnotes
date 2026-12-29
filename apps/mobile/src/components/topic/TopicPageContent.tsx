import { authClient } from "@carlnotes/client/authClient"
import type { FetchTopicPageOptions } from "@carlnotes/client/topicClient"
import type { TopicFinding } from "@carlnotes/contracts/findings"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { InspectionRepositoryLine } from "@carlnotes/core/components/InspectionRepositoryLine"
import { PodcastEpisodeRemovalProvider } from "@carlnotes/core/components/PodcastEpisodeRemovalProvider"
import { type SkillTopicElements, SkillTopicSection } from "@carlnotes/core/components/SkillTopicSection"
import { useInspectionStatusPoll } from "@carlnotes/core/hooks/useInspectionStatusPoll"
import type { TopicFeedState } from "@carlnotes/core/hooks/useTopicFeedState"
import { toTopicTopicPostCardPages } from "@carlnotes/core/lib/cardSections"
import { toTopicDetails } from "@carlnotes/core/lib/detailsLine"
import { isInspectionTopic, toTopicPostsEmptyText, toTopicPostsTitle } from "@carlnotes/core/lib/inspectionTopicPage"
import { toEditImageDialogTitle } from "@carlnotes/core/lib/topicImageEditor"
import { cn } from "@carlnotes/nightshift/classNames"
import { type ComponentRef, useRef, useState } from "react"
import { Text as NativeText, RefreshControl, ScrollView, View } from "react-native"
import { copyText } from "@/clipboard"
import { AnchorLink } from "@/components/common/AnchorLink"
import { DetailsLine } from "@/components/common/DetailsLine"
import { PageUpdateCountBadge } from "@/components/common/UpdateCountBadge"
import { INSPECTION_REPOSITORY_LINE_ELEMENTS } from "@/components/inspection/InspectionRepositoryLine"
import { InspectionTopicSection } from "@/components/inspection/InspectionTopicSection"
import { Footer } from "@/components/layout/Footer"
import { SectionTargetContext } from "@/components/layout/SectionAnchor"
import { PodcastEpisodePlayer } from "@/components/podcast/PodcastEpisodePlayer"
import { TopicVideoSection } from "@/components/podcast/TopicVideoSection"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { ReactionRow } from "@/components/social/ReactionRow"
import { SocialSection } from "@/components/social/SocialSection"
import { TopicPostsSection } from "@/components/topicPost/TopicPostsSection"
import { useSectionTargetScroll } from "@/hooks/useSectionTargetScroll"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import { CollapsibleSection } from "./CollapsibleSection"
import { EditImageDialog } from "./EditImageDialog"
import { TopicByline } from "./TopicByline"
import { TopicCountsLine } from "./TopicCountsLine"
import { TopicFindingsSection } from "./TopicFindingsSection"
import { TopicHeaderImage } from "./TopicImageButton"
import { TopicInfoButton } from "./TopicInfo"
import { TopicActionBar } from "./TopicPageActions"
import { TopicPageCards } from "./TopicPageCards"
import { TopicScanButton } from "./TopicScanButton"
import { TopicTags } from "./TopicTags"

/**
 * Keeps the web Topic page's header, Findings, and cards in one native scroll area.
 */
export function TopicPageContent({
	topic,
	findings,
	state,
	onRefresh,
	onScanned,
	isPollEnabled,
}: {
	topic: TopicResponse
	findings: TopicFinding[]
	state: Pick<TopicFeedState, "handlers" | "pendingChanges" | "isReheating">
	onRefresh: () => void
	onScanned: (fetchTopicPageOptions?: FetchTopicPageOptions) => Promise<void>
	// whether the film's and the Inspection's polls may run, which the route turns off while its screen is covered
	isPollEnabled?: boolean
}) {
	// a visitor's press on a reaction or the composer opens sign-up, and an editor's press on the image opens its sheet
	const { data: session } = authClient().useSession()
	const [isImageDialogOpen, setIsImageDialogOpen] = useState(false)

	// the counts that the comment thread and the notes section report once they load, for the header's details line
	const [commentCount, setCommentCount] = useState<number | null>(null)
	const [noteCount, setNoteCount] = useState<number | null>(null)

	// an inspection Topic shows its repository and its Inspection Findings in place of its Scans and their Findings
	const isInspection = isInspectionTopic(topic)
	// the reads of an inspection Topic's Inspection under way, and one read of the screen once it stops
	const inspectionRepository = topic.inspectionRepository
	useInspectionStatusPoll({
		topicId: topic.id,
		isTopicPublic: topic.visibility === "public",
		isRunning: inspectionRepository?.inspectionStatus === "running",
		mediaStage: inspectionRepository?.mediaStage,
		onPoll: () => onScanned(),
		isEnabled: isPollEnabled,
	})

	// the scroll view that opens at a linked comment
	const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null)
	const { sectionTargetRef, scrollHandlers } = useSectionTargetScroll(scrollViewRef)
	return (
		<ScrollView
			ref={scrollViewRef}
			{...scrollHandlers}
			refreshControl={<RefreshControl refreshing={state.isReheating} onRefresh={onRefresh} />}
			contentContainerStyle={{ paddingBottom: 24 }}
		>
			<TopicActionBar topic={topic} onRefresh={onRefresh} onScanned={onScanned} />
			{/* the image with the title in the page's own type sizes beside it, then the tags, an inspection Topic's
			    repository line as the header's description, the byline, the reactions, and the details line of the
			    screen's counts under it at full width, as the web header shows them at phone width */}
			<View className="mx-4 my-4">
				<View className="flex-row items-start gap-4">
					<TopicHeaderImage
						inspectionKind={topic.inspectionKind}
						packageSkill={topic.packageSkill}
						image={topic.image}
						name={topic.name}
						editLabel={toEditImageDialogTitle({ kind: "topic", inspectionKind: topic.inspectionKind })}
						onEdit={topic.canEdit ? () => setIsImageDialogOpen(true) : undefined}
					/>
					<View className="min-w-0 flex-1">
						<TopicInfoButton topic={topic}>
							<NativeText
								accessibilityRole="header"
								style={toTypeRoleStyle("pageTitle")}
								className="shrink text-foreground"
							>
								{topic.name}
							</NativeText>
						</TopicInfoButton>
						{/* the chat mention and note count sits under the name, and its press opens the chat room */}
						<PageUpdateCountBadge topicId={topic.id} className="self-start" />
					</View>
				</View>
				{/* the tags under the image, wrapping from the left edge */}
				<TopicTags tags={topic.tags} />
				{/* an inspection Topic's repository line over the byline */}
				{inspectionRepository && (
					<View className="mt-1.5">
						<InspectionRepositoryLine
							inspectionRepository={inspectionRepository}
							elements={INSPECTION_REPOSITORY_LINE_ELEMENTS}
						/>
					</View>
				)}
				{/* the byline and the topic's reactions */}
				<View className={cn("flex-row flex-wrap items-center gap-x-3", isInspection ? "mt-1" : "mt-1.5")}>
					<TopicByline topic={topic} isPage />
					<ReactionRow
						target={{ kind: "topic", id: topic.id }}
						summary={topic.reactions}
						isSignedIn={Boolean(session)}
					/>
				</View>
				{/* the counts of the screen's sections, on their own line */}
				<DetailsLine
					className="mt-1"
					details={toTopicDetails({ topic, findingCount: findings.length, commentCount, noteCount })}
				/>
			</View>
			{/* full-width cards match the web's narrow reading column */}
			<View className="mx-4">
				{/* the film, then the podcast episode player */}
				<TopicVideoSection
					topic={topic}
					onVideoRenderingPoll={() => onScanned({ isPoll: true })}
					isVideoRenderingPollEnabled={isPollEnabled}
				/>
				<PodcastEpisodePlayer
					topic={topic}
					topicFeedHandlers={state.handlers}
					scanControl={!isInspection && <TopicScanButton topic={topic} onScanned={onScanned} />}
				/>
				<SkillTopicSection topic={topic} elements={SKILL_ELEMENTS} />
				{/* the Findings feed, or an inspection Topic's Inspection Findings in its place */}
				{isInspection ? (
					<InspectionTopicSection topic={topic} onReloadTopicPage={() => onScanned()} />
				) : (
					<CollapsibleSection
						title="Topic findings"
						titleAside={
							topic.newCount > 0 ? <Text className="text-sm font-semibold text-badge">{topic.newCount} new</Text> : null
						}
						hasClosedDivider
					>
						<TopicFindingsSection topic={topic} findings={findings} state={state} />
					</CollapsibleSection>
				)}
				{/* the topic's comment thread, whose first page came with the topic. the screen opens at a linked comment */}
				<SectionTargetContext value={sectionTargetRef}>
					<SocialSection
						target={{ kind: "topic", id: topic.id }}
						firstPage={topic.commentThread}
						isSignedIn={Boolean(session)}
						topicId={topic.id}
						isTopicOwner={topic.isTopicOwner}
						hasClosedDivider
						onCommentCountChange={setCommentCount}
					/>
				</SectionTargetContext>
				{/* the topic's Topic Posts, right below its comment thread */}
				{topic.topicPosts && (
					<TopicPostsSection
						topicId={topic.id}
						{...topic.topicPosts}
						title={toTopicPostsTitle(topic)}
						emptyText={toTopicPostsEmptyText(topic)}
						serverPages={toTopicTopicPostCardPages(topic)}
					/>
				)}
			</View>
			<PodcastEpisodeRemovalProvider key={JSON.stringify([topic.id, session?.user.id])}>
				<TopicPageCards topic={topic} onNoteCountChange={setNoteCount} onTopicMemoryRemoved={onRefresh} />
			</PodcastEpisodeRemovalProvider>
			<TopicCountsLine topic={topic} />
			<Footer />
			{/* the image sheet that an editor's press on the header image opens */}
			{isImageDialogOpen && (
				<EditImageDialog
					editableImage={{ kind: "topic", ...topic }}
					onImageChanged={onRefresh}
					onClose={() => setIsImageDialogOpen(false)}
				/>
			)}
		</ScrollView>
	)
}

const SKILL_ELEMENTS: SkillTopicElements = {
	Section: CollapsibleSection,
	Group: View,
	Text,
	Link: ({ href, children, label, onPress }) => (
		<AnchorLink onPress={onPress} href={href as `https://${string}`} accessibilityLabel={label ?? children}>
			<Text className="underline">{children}</Text>
		</AnchorLink>
	),
	Copy: ({ children, onPress }) => (
		<Button accessibilityLabel={children} variant="outline" onPress={onPress}>
			<Text>{children}</Text>
		</Button>
	),
	copy: copyText,
}
