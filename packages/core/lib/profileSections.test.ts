// profile section tests: a rank dialog's featured rows are the first cards, only a public topic's rows may be featured,
// only the person's own action menu offers the featured items, the card sections end with one Topic Posts section, and
// a profile that holds one page of its topics reads the others
import { expect, test } from "bun:test"
import type { OwnerTopic } from "@carlnotes/contracts/activity"
import type {
	ProfilePodcastEpisodeCard,
	ProfileResponse,
	ProfileTopicCard,
	ProfileTopicPostCard,
} from "@carlnotes/contracts/profilePage"
import type { Topic } from "@carlnotes/contracts/profiles"
import { toTopicTableCount } from "./cardSections"
import {
	PROFILE_SECTIONS,
	toProfileOwnTopicTablePages,
	toProfilePodcastEpisodeRankItems,
	toProfileRankDialogItems,
	toProfileRankedNouns,
	toProfileTopicPostCardPages,
	toProfileTopicPostRankItems,
	toProfileTopicRankItems,
	toProfileTopicTablePages,
	toRankChoiceItems,
	toRankChoicesSection,
} from "./profileSections"
import {
	HOME_RANK_OPTION_LABELS,
	PROFILE_RANK_OPTION_LABELS,
	toHomeRankDialogLabels,
	toProfileRankDialogLabels,
} from "./rankDialog"

// a topic card with its name, whether its topic is public, and whether the person owns it
function toProfileTopicCard(id: string, isPublic: boolean, isOwned = true): ProfileTopicCard {
	return {
		id,
		name: `Topic ${id}`,
		path: `/topics/${id}`,
		image: null,
		tags: [],
		owner: null,
		teamLink: null,
		reactionCount: 0,
		latestPodcastEpisode: null,
		isPublic,
		isOwned,
	}
}

test("the featured topics are the first cards, and a private topic or a team topic is no candidate", () => {
	const profileTopicRankItems = toProfileTopicRankItems({
		profileTopics: [
			toProfileTopicCard("a", true),
			toProfileTopicCard("b", true),
			toProfileTopicCard("c", false),
			toProfileTopicCard("d", true, false),
		],
		pinnedTopicCount: 1,
	})
	expect(profileTopicRankItems.featuredItems).toEqual([{ id: "a", label: "Topic a" }])
	expect(profileTopicRankItems.candidateItems.map((candidateItem) => candidateItem.id)).toEqual(["a", "b"])
})

test("the rows from the pages of choices hold each choice once, the featured ones first", () => {
	const toRankChoice = (id: string, isFeatured: boolean) => ({
		id,
		name: `Post ${id}`,
		topicName: "Coffee",
		isFeatured,
	})
	const rankChoiceItems = toRankChoiceItems("posts", [
		{ rankChoices: [toRankChoice("a", true), toRankChoice("b", false)], nextPage: 1 },
		{ rankChoices: [toRankChoice("b", false), toRankChoice("c", false)], nextPage: null },
	])
	expect(rankChoiceItems.featuredItems).toEqual([{ id: "a", label: "Post a · Coffee" }])
	expect(rankChoiceItems.candidateItems.map((candidateItem) => candidateItem.id)).toEqual(["a", "b", "c"])
	expect(rankChoiceItems.limit).toBe(12)
})

test("the choices are read by the page unless the profile holds the whole section", () => {
	// a profile with one card of the topics and of the posts, and how many there are in all
	const toProfile = (totalCount: number) => {
		const position = { page: 0, totalCount }
		return {
			profileTopics: [{}],
			profileTopicsPage: position,
			profileTopicPosts: [{}],
			profileTopicPostsPage: position,
		} as unknown as ProfileResponse
	}
	expect(toRankChoicesSection("topics", undefined)).toBe("topics")
	expect(toRankChoicesSection("topics", toProfile(2))).toBe("topics")
	expect(toRankChoicesSection("posts", toProfile(2))).toBe("posts")
	expect(toRankChoicesSection("posts", toProfile(1))).toBeNull()
	expect(toRankChoicesSection("films", undefined)).toBeNull()
})

// a podcast episode card or a film card with its title, whether its topic is public, and whether the person owns its
// topic. the tests read only the fields below
const toProfilePodcastEpisodeCard = (
	id: string,
	isTopicPublic: boolean,
	isTopicOwned = true,
): ProfilePodcastEpisodeCard =>
	({
		podcastEpisode: { id, title: `Episode ${id}` },
		topic: { id: `topic-${id}`, name: "Home espresso", path: "/topics/t", image: null },
		isTopicPublic,
		isTopicOwned,
	}) as ProfilePodcastEpisodeCard

// a profile with no card in any section
const EMPTY_PROFILE_CARDS = {
	profileTopics: [],
	pinnedTopicCount: 0,
	profileTopicPodcastEpisodeVideos: [],
	pinnedTopicPodcastEpisodeVideoCount: 0,
	profilePodcastEpisodes: [],
	pinnedPodcastEpisodeCount: 0,
	profileTopicPosts: [],
	pinnedTopicPostCount: 0,
}

test("a podcast episode is named by its title and its topic, and only an owned public topic's is a candidate", () => {
	const profilePodcastEpisodeRankItems = toProfilePodcastEpisodeRankItems({
		profilePodcastEpisodes: [
			toProfilePodcastEpisodeCard("1", true),
			toProfilePodcastEpisodeCard("2", false),
			toProfilePodcastEpisodeCard("3", true, false),
		],
		pinnedPodcastEpisodeCount: 0,
	})
	expect(profilePodcastEpisodeRankItems.featuredItems).toEqual([])
	expect(profilePodcastEpisodeRankItems.candidateItems).toEqual([{ id: "1", label: "Episode 1 · Home espresso" }])
})

test("the films dialog holds twelve featured items, the featured films first, and only a public topic's film is a candidate", () => {
	// one featured film, then a private topic's film and a public topic's
	const profileRankDialogItems = toProfileRankDialogItems("films", {
		...EMPTY_PROFILE_CARDS,
		profileTopicPodcastEpisodeVideos: [
			toProfilePodcastEpisodeCard("1", true),
			toProfilePodcastEpisodeCard("2", false),
			toProfilePodcastEpisodeCard("3", true),
		],
		pinnedTopicPodcastEpisodeVideoCount: 1,
	})
	expect(profileRankDialogItems.limit).toBe(12)
	expect(profileRankDialogItems.featuredItems).toEqual([{ id: "1", label: "Episode 1 · Home espresso" }])
	expect(profileRankDialogItems.candidateItems.map((candidateItem) => candidateItem.id)).toEqual(["1", "3"])

	// the dialog's words say films
	expect(toProfileRankDialogLabels("films")).toMatchObject({
		title: "Featured films",
		emptyText: "No featured films yet.",
		addLabel: "Add a film",
	})
})

test("only the person's own action menu offers the featured items, Featured films right before Featured podcasts", () => {
	const ownOptionLabels = toProfileRankedNouns(true).map((rankedNoun) => PROFILE_RANK_OPTION_LABELS[rankedNoun])
	expect(ownOptionLabels).toEqual(["Signature topics", "Signature films", "Signature podcasts", "Signature posts"])
	expect(toProfileRankedNouns(false)).toEqual([])
})

// a Topic Post card with its title and whether its topic is public. the tests read only the fields below
const toProfileTopicPostCard = (id: string, isTopicPublic: boolean): ProfileTopicPostCard =>
	({ id, title: `Post ${id}`, topicName: "Home espresso", isTopicPublic }) as ProfileTopicPostCard

test("the featured Topic Posts are the first cards, and every post of a public topic is a candidate", () => {
	// the cards hold the featured post, then every other post newest first
	const profileTopicPostRankItems = toProfileTopicPostRankItems({
		profileTopicPosts: [
			toProfileTopicPostCard("1", true),
			toProfileTopicPostCard("3", false),
			toProfileTopicPostCard("2", true),
		],
		pinnedTopicPostCount: 1,
	})
	expect(profileTopicPostRankItems.featuredItems).toEqual([{ id: "1", label: "Post 1 · Home espresso" }])
	expect(profileTopicPostRankItems.candidateItems.map((candidateItem) => candidateItem.id)).toEqual(["1", "2"])
})

test("a profile's card sections end with the Topic Posts, with no second Topic Post section", () => {
	expect(Object.keys(PROFILE_SECTIONS)).toEqual([
		"profileTopics",
		"profileTopicPodcastEpisodeVideos",
		"profilePodcastEpisodes",
		"profileTopicPosts",
	])
	expect(PROFILE_SECTIONS.profileTopicPosts.title).toBe("Signature posts")
})

test("the profile posts dialog limits the section to twelve and words itself for posts, on a profile and on the home", () => {
	const profileRankDialogItems = toProfileRankDialogItems("posts", EMPTY_PROFILE_CARDS)
	expect(profileRankDialogItems).toEqual({ featuredItems: [], candidateItems: [], limit: 12 })

	// a post keeps its section name through the dialog and the removal confirmation
	const profile = toProfileRankDialogLabels("posts")
	expect(profile.title).toBe(PROFILE_RANK_OPTION_LABELS.posts)
	expect(profile.emptyText).toBe("No signature posts yet.")
	expect(profile.addLabel).toBe("Add a post")
	expect(profile.removeConfirmTitle).toBe("Remove from Signature posts?")
	expect(profile.toRemoveLabel("Coffee")).toBe("Remove Coffee from Signature posts")
	expect(profile.toRemoveConfirmText("Coffee")).toBe("Coffee will leave Signature posts.")

	// the home dialog names the same section as the admin's menu
	const home = toHomeRankDialogLabels("posts")
	expect(home.title).toBe(HOME_RANK_OPTION_LABELS.posts)
	expect(home.emptyText).toBe("No staff pick posts yet.")
	expect(home.removeConfirmTitle).toBe("Remove from Staff pick posts?")
	expect(home.toRemoveLabel("Coffee")).toBe("Remove Coffee from Staff pick posts")
	expect(home.toRemoveConfirmText("Coffee")).toBe("Coffee will leave Staff pick posts.")
})

test("a complete embedded post list pages locally and a partial profile requests subsequent pages", () => {
	// include a seventh topic post beyond the first six cards
	const profileTopicPosts = Array.from({ length: 7 }, (_, i) => toProfileTopicPostCard(String(i), true))
	const profile = { userId: "owner", profileTopicPosts, profileTopicPostsPage: { page: 0, totalCount: 7 } }
	expect(toProfileTopicPostCardPages(profile, undefined)).toBeUndefined()
	expect(
		toProfileTopicPostCardPages({ ...profile, profileTopicPosts: profileTopicPosts.slice(0, 6) }, undefined)?.loadedPage
			.rows,
	).toHaveLength(6)
})

test("a profile that holds one page of its topics table reads its other pages, and counts every topic", () => {
	// fifty topics of the table's sixty, and the owner's rows of them
	const topics = Array.from({ length: 50 }, (_, i) => ({ id: String(i) }) as Topic)
	const ownTopics = Array.from({ length: 50 }, (_, i) => ({ id: String(i) }) as OwnerTopic)
	const profile = { userId: "owner", topics, topicsPage: { page: 0, totalCount: 60 } }
	expect(toProfileTopicTablePages(profile)?.loadedPage).toEqual({ rows: topics, page: 0, totalCount: 60 })
	expect(toProfileOwnTopicTablePages(profile, ownTopics)?.loadedPage.rows).toBe(ownTopics)
	expect(toTopicTableCount(profile)).toBe(60)

	// a table that holds every topic pages them by itself
	const wholeProfile = { ...profile, topicsPage: { page: 0, totalCount: 50 } }
	expect(toProfileTopicTablePages(wholeProfile)).toBeUndefined()
	expect(toProfileOwnTopicTablePages(wholeProfile, ownTopics)).toBeUndefined()
	expect(toTopicTableCount({ topics })).toBe(50)
})
