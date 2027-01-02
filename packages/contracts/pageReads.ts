// the page reads: one read per page that holds the page's head and everything its first screen shows
import { z } from "zod"
import { cardsPageQuery, optionalCardsPageNumber, pagedQuery } from "./cardPages"
import { dashboardResponse } from "./dashboards"
import { pageHead } from "./pageHead"
import { profileUserState, topicPostUserState } from "./pageUserStates"
import { podcastEpisodePageResponse } from "./podcastEpisodePage"
import { profileResponse } from "./profilePage"
import { profileQuery, profileWithTeamsQuery } from "./profiles"
import { topicCardsPageQuery } from "./routeShapes"
import { topicPostResponse } from "./topicPosts"
import { topicAccessResponse, topicGateResponse, topicResponse } from "./topics"
import { topicUpdatesResponse } from "./topicUpdates"

// a profile's page read: the head, the profile, the first page of the week's news, null if the news read failed, and
// the user state for a signed-in reader who shares the visitors' copy, null for anyone else
export const profilePageRead = z.object({
	head: pageHead,
	profile: profileResponse,
	profileTopicUpdates: topicUpdatesResponse.nullable().optional(),
	news: topicUpdatesResponse.nullable(),
	userState: profileUserState.nullable(),
})

export type ProfilePageRead = z.infer<typeof profilePageRead>

// a profile page read's query: the audience an admin reads someone else's profile as, the paged flag that the profile
// read ignores, and the zero-based page of the person's Topic Posts it holds
export const profilePageReadQuery = profileWithTeamsQuery.extend({
	...pagedQuery.shape,
	topicPostsPage: optionalCardsPageNumber,
})

// the query of one later page of a person's Topic Posts or topic table, in the audience the profile is read as
export const profilePageQuery = profileQuery.extend(cardsPageQuery.shape)

// the query of one later page of a person's topic cards, of one topic kind if it names one, in the audience the profile
// is read as
export const profileTopicCardsQuery = profileQuery.extend(topicCardsPageQuery.shape)

// a topic's page read: the head, and the page if the reader may open the topic, or the gate of an invite topic. a
// private topic's read holds its head alone. isTopicWidgetShown is true for a public topic whose owner is under no admin
// block, and a client from before the topic widget leaves it unread
export const topicPageRead = z.object({
	head: pageHead,
	topic: topicResponse.nullable(),
	topicGate: topicGateResponse.nullable(),
	inspectionRecovery: topicAccessResponse.shape.inspectionRecovery,
	isTopicWidgetShown: z.boolean().optional(),
})

export type TopicPageRead = z.infer<typeof topicPageRead>

// a podcast episode's page read: the head, and the page if the reader may listen to the podcast episode, or the gate
// of its invite topic. a private topic's podcast episode has its head alone
export const podcastEpisodePageRead = z.object({
	head: pageHead,
	podcastEpisodePage: podcastEpisodePageResponse.nullable(),
	topicGate: topicGateResponse.nullable(),
})

export type PodcastEpisodePageRead = z.infer<typeof podcastEpisodePageRead>

// a Topic Post's page read: the head of a published post, null for a draft, the post if the reader may read it, null
// for a post of a topic the reader may not open, and the user state for a signed-in reader who shares the
// visitors' copy, null for anyone else
export const topicPostPageRead = z.object({
	head: pageHead.nullable(),
	topicPost: topicPostResponse.nullable(),
	userState: topicPostUserState.nullable(),
})

export type TopicPostPageRead = z.infer<typeof topicPostPageRead>

// the part of a Dashboard page that is the user's own: whether they read the full snapshot
const dashboardUserState = z.object({ hasFullAccess: z.boolean() })

export type DashboardUserState = z.infer<typeof dashboardUserState>

// a Dashboard's page read: the head, and the default selection's snapshot with its series at the reader's access, and
// the user state, null for a visitor
export const dashboardPageRead = z.object({
	head: pageHead,
	dashboard: dashboardResponse,
	userState: dashboardUserState.nullable(),
})

export type DashboardPageRead = z.infer<typeof dashboardPageRead>
