import { type FindingSearchRow, type SearchRow, toSearchResultKind } from "@carlnotes/contracts/search"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { TopicImageUrls } from "@carlnotes/contracts/topicImages"
import { toPublishedResultDetails } from "@carlnotes/core/components/PublishedResultRow"
import { toTopicKindLabel } from "@carlnotes/core/lib/inspectionTopicPage"
import type { LucideIcon } from "lucide-react"
import { TeamAvatar } from "@/components/branding/TeamAvatar"
import { UserAvatar } from "@/components/branding/UserAvatar"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { PublishedResultDetails } from "./PublishedResultRow"
import { SEARCH_RESULT_KIND_ICON } from "./searchFilterOptions"
import { TopicSearchResultDetails } from "./TopicSearchResultDetails"

/**
 * A row that links to its own page: every kind but a finding, whose row opens its note like the feed's.
 */
export type LinkedSearchRow = Exclude<SearchRow, FindingSearchRow>

// a row's icon on its line, at the size of a finding's favicon
const SEARCH_ROW_ICON_CLASS = "size-[18px] shrink-0"

type SearchRowLineProps = { searchRow: LinkedSearchRow }

/**
 * A row's line: its icon where a finding's favicon goes, then its details.
 */
export function SearchRowLine({ searchRow }: SearchRowLineProps) {
	if (searchRow.kind === "podcastEpisode" || searchRow.kind === "topicPost") {
		return <PublishedResultDetails {...toPublishedResultDetails(searchRow)} />
	}
	return (
		<>
			<SearchRowIcon searchRow={searchRow} />
			<SearchRowDetails searchRow={searchRow} />
		</>
	)
}

// a row's icon: a topic's, a podcast episode's, or a Topic Post's image, its kind's icon, or a team's or profile's avatar
type OtherSearchRow = Exclude<LinkedSearchRow, { kind: "podcastEpisode" | "topicPost" }>

function SearchRowIcon({ searchRow }: { searchRow: OtherSearchRow }) {
	switch (searchRow.kind) {
		case "topic":
			return (
				<SearchRowImage
					searchRow={searchRow}
					image={searchRow.topic.image}
					Icon={SEARCH_RESULT_KIND_ICON[toSearchResultKind(searchRow)]}
					label={toTopicKindLabel(searchRow.topic.inspectionKind, searchRow.topic.packageSkill)}
				/>
			)
		case "team":
			return <TeamAvatar team={searchRow.team} className={SEARCH_ROW_ICON_CLASS} />
		case "user":
			return (
				<UserAvatar
					userId={searchRow.user.userId}
					username={searchRow.user.username}
					avatarVersion={searchRow.user.avatarVersion}
					className={SEARCH_ROW_ICON_CLASS}
				/>
			)
	}
}

// a row's image, which opens the row's page as its title does, or its kind's icon for a row with no image
function SearchRowImage({
	searchRow,
	image,
	Icon,
	label,
}: {
	searchRow: Extract<LinkedSearchRow, { kind: "topic" }>
	image: TopicImageUrls | null
	Icon: LucideIcon
	label: string
}) {
	return image ? (
		<TopicImageLink
			packageSkill={searchRow.topic.packageSkill}
			image={image}
			size="thumbnail"
			name={searchRow.name}
			path={searchRow.path}
		/>
	) : (
		<KindIcon Icon={Icon} label={label} />
	)
}

// a row's details: its kind, its age, its count, the topic it is in, and a podcast episode's Video and play pills
function SearchRowDetails({ searchRow }: { searchRow: OtherSearchRow }) {
	switch (searchRow.kind) {
		// a topic, its viewers and followers, and its latest podcast episode's pill
		case "topic":
			return (
				<TopicSearchResultDetails
					packageSkill={searchRow.topic.packageSkill}
					inspectionKind={searchRow.topic.inspectionKind}
					viewerCount={searchRow.count ?? 0}
					subscriberCount={searchRow.subscriberCount}
					latestPodcastEpisode={searchRow.topic.latestPodcastEpisode}
					videoSurface="search"
				/>
			)
		case "team":
			return (
				<DotSeparatedTexts
					texts={["Team", toCountLabel(searchRow.topicCount, "topic"), toCountLabel(searchRow.memberCount, "member")]}
				/>
			)
		// a profile names its kind alone
		case "user":
			return <>Café</>
	}
}

// a kind's icon, named for a screen reader
function KindIcon({ Icon, label }: { Icon: LucideIcon; label: string }) {
	return <Icon className={SEARCH_ROW_ICON_CLASS} aria-label={label} />
}
