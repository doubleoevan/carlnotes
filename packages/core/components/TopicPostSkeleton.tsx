// a Topic Post page's loading state: its top row, its header, a link Topic Post's article card, its discussion's card,
// its takes, a written Topic Post's body, and its comment thread, in the loaded page's own layout elements
import { cn } from "@carlnotes/nightshift/classNames"
import type { ComponentType, ReactNode } from "react"
import type { PageSkeletonElements } from "./PageSkeleton"
import type { TopicPostActionBarElements } from "./TopicPostActionBar"
import type { TopicPostPageElements } from "./TopicPostPage"

// the loaded Topic Post page's own top row, header, byline row, and discussion card, which its loading state is laid
// out in
export type TopicPostSkeletonPageElements = Pick<TopicPostPageElements, "Header" | "BylineRow"> & {
	actionBarElements: Pick<TopicPostActionBarElements, "Row" | "ButtonSkeleton">
	discussionElements: Pick<TopicPostPageElements["discussionElements"], "Card" | "Row">
	// the cards of a link Topic Post's article, of the takes, and of the body, in the classes the loaded page's own cards
	// use
	LinkCard: ComponentType<{ children: ReactNode }>
	TakesCard: ComponentType<{ children: ReactNode }>
	BodyCard: ComponentType<{ children: ReactNode }>
	// the comment thread section's title and its card, as the comment thread draws them
	CommentThreadSection: ComponentType<{ children: ReactNode }>
}

// the lines a Topic Post's body and Carl's Take reserve
const BODY_LINE_KEYS = ["first", "second", "third", "fourth", "fifth", "sixth"]
const TAKE_LINE_KEYS = ["first", "second", "third", "fourth"]

/**
 * Reserves a Topic Post's page in its own layout with the top row, the header, a link Topic Post's article card, the
 * discussion card, the takes, a written Topic Post's body, and the comment thread.
 */
export function TopicPostSkeleton({
	elements,
	pageElements: {
		Header,
		BylineRow,
		actionBarElements,
		discussionElements,
		LinkCard,
		TakesCard,
		BodyCard,
		CommentThreadSection,
	},
	isLinkTopicPost,
}: {
	elements: PageSkeletonElements
	pageElements: TopicPostSkeletonPageElements
	isLinkTopicPost: boolean
}) {
	const { Stack, Row, Shape, HeaderImage, HeaderTitle } = elements
	const { Row: ActionBarRow, ButtonSkeleton } = actionBarElements
	return (
		<>
			{/* the top row: the Topic's button at the left, and Share or Publish at the right */}
			<ActionBarRow left={<ButtonSkeleton />} right={<ButtonSkeleton />} />
			{/* a link Topic Post's header has no image */}
			<Header image={!isLinkTopicPost && <HeaderImage />} title={<HeaderTitle />}>
				{/* the byline, and the reactions after it */}
				<BylineRow>
					<Stack className="w-full sm:w-auto">
						<Row className="h-6 gap-2">
							<Shape className="size-6 shrink-0 rounded-full" />
							<Shape className="h-3.5 w-56 max-w-full" />
						</Row>
					</Stack>
					<Row className="h-8">
						<Shape className="h-5 w-36" />
					</Row>
				</BylineRow>
				{/* the details line */}
				<Row className="mt-1 h-5">
					<Shape className="h-3 w-56 max-w-full" />
				</Row>
			</Header>
			{/* a link Topic Post's article card: the article's image, then its site, its title, and its description */}
			{isLinkTopicPost && (
				<LinkCard>
					<Shape className="aspect-[3/2] max-h-72 w-full rounded-none" />
					<Stack className="gap-0.5 px-3 py-2">
						<Row className="h-4 gap-1.5">
							<Shape className="size-3 shrink-0" />
							<Shape className="h-2.5 w-24" />
						</Row>
						<Row className="mt-0.5 h-5">
							<Shape className="h-3.5 w-64 max-w-full" />
						</Row>
						<Row className="h-4">
							<Shape className="h-3 w-80 max-w-full" />
						</Row>
					</Stack>
				</LinkCard>
			)}
			{/* the discussion's card: its name and its line, which wraps on a phone, with the play button at the right */}
			<discussionElements.Card>
				<discussionElements.Row isWrapping={false}>
					<Stack className="min-w-0 shrink grow basis-52">
						<Row className="h-[23px]">
							<Shape className="h-4 w-48 max-w-full" />
						</Row>
						<Row className="h-5">
							<Shape className="h-3 w-40 max-w-full" />
						</Row>
						<Row className="h-5 sm:hidden">
							<Shape className="h-3 w-24" />
						</Row>
					</Stack>
					<Shape className="size-11 shrink-0 rounded-full" />
				</discussionElements.Row>
			</discussionElements.Card>
			{/* Carl's Take: his avatar and the heading, then the take's lines, before a link Topic Post's author's take */}
			<TakesCard>
				<Stack>
					<TakeHeadingSkeleton elements={elements} />
					{/* two lines from sm up, and four on a phone */}
					{TAKE_LINE_KEYS.map((lineKey, i) => (
						<Row key={lineKey} className={cn("h-[26px]", i > 1 && "sm:hidden")}>
							<Shape className={toTakeLineClass(i)} />
						</Row>
					))}
				</Stack>
				{isLinkTopicPost && (
					<Stack>
						<TakeHeadingSkeleton elements={elements} />
						<Row className="h-5">
							<Shape className="h-3.5 w-2/3" />
						</Row>
					</Stack>
				)}
			</TakesCard>
			{/* a written Topic Post's body, its lines at the body's own line height */}
			{!isLinkTopicPost && (
				<BodyCard>
					<Stack>
						{BODY_LINE_KEYS.map((lineKey, i) => (
							<Row key={lineKey} className="h-[23px]">
								<Shape className={i === BODY_LINE_KEYS.length - 1 ? "h-3.5 w-2/3" : "h-3.5 w-full"} />
							</Row>
						))}
					</Stack>
				</BodyCard>
			)}
			{/* the comment thread: the section's title, then its card with the comment button over one comment */}
			<CommentThreadSection>
				<Stack className="gap-3">
					<Shape className="h-8 w-24 rounded-md" />
					<Stack className="gap-1">
						<Row className="h-6 gap-2">
							<Shape className="size-6 shrink-0 rounded-full" />
							<Shape className="h-3 w-28" />
						</Row>
						<Row className="h-5">
							<Shape className="h-3.5 w-2/3" />
						</Row>
						<Row className="h-5">
							<Shape className="h-3 w-12" />
						</Row>
					</Stack>
				</Stack>
			</CommentThreadSection>
		</>
	)
}

// a line of Carl's Take: the second line ends the take from sm up, and the fourth ends it on a phone
function toTakeLineClass(lineIndex: number): string {
	if (lineIndex === 1) {
		return "h-4 w-full sm:w-2/3"
	}
	return lineIndex === TAKE_LINE_KEYS.length - 1 ? "h-4 w-2/3" : "h-4 w-full"
}

// a take's heading: its author's avatar and the take's name
function TakeHeadingSkeleton({ elements: { Row, Shape } }: { elements: PageSkeletonElements }) {
	return (
		<Row className="mb-2 h-6 gap-2">
			<Shape className="size-6 shrink-0 rounded-full" />
			<Shape className="h-3 w-24" />
		</Row>
	)
}
