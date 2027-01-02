// the topic routes the app reaches: topics, topic findings, viewer counts with a profile's, a team's, and a Topic
// Post's, notes, and the site search

import { z } from "zod"
import type { ApiRouteContract } from "./apiRouteContracts"
import { cardsPageQuery } from "./cardPages"
import { linkPreviewResponse } from "./chat"
import { teamBookmarksPage, teamBookmarksQuery } from "./findings"
import { homeQuery, homeResponse, podcastEpisodeCardsPage, yourTopicsPage } from "./home"
import {
	inviteAcceptResponse,
	inviteCreateResponse,
	pendingInviteEmailsPage,
	pendingInviteEmailsQuery,
} from "./invites"
import {
	note,
	noteBadgesQuery,
	noteBadgesResponse,
	noteBodyConflictResponse,
	noteBodyResponse,
	noteComment,
	noteCommentsResponse,
	noteResponse,
	notesResponse,
} from "./notes"
import {
	bookmarkPayload,
	consumedPayload,
	findingFeedbackPayload,
	findingRatingNoteResponse,
	findingRatingPayload,
	inviteCreatePayload,
	noteBodyPayload,
	noteCommentPayload,
	noteCreatePayload,
	noteUpdatePayload,
	subscriptionEmailPayload,
	subscriptionPayload,
	userInvitePayload,
} from "./payloads"
import {
	addableTopicsQuery,
	idParam,
	multipartFile,
	noteCommentsQuery,
	notesQuery,
	okResponse,
	stopScanResponse,
	topicAttachmentUploadResponse,
	topicCardsPageQuery,
	topicFeedQuery,
	topicPageQuery,
	userIdParam,
} from "./routeShapes"
import { scanNote } from "./scanSourceResults"
import { searchRequestPayload, searchResultsPage } from "./search"
import {
	regenerateTopicImagePayload,
	regenerateTopicImageResponse,
	topicImageRenderResponse,
	uploadTopicImageResponse,
} from "./topicImages"
import {
	repositoryJournalQuery,
	topicMemoriesPage,
	topicMemoriesQuery,
	topicMemoryFeedbackPayload,
	topicMemoryFeedbackResult,
} from "./topicMemories"
import {
	attachmentContextPayload,
	createReleasesTopicPayload,
	featuredOrderPayload,
	makeSkillPayload,
	makeSkillResponse,
	suggestSourcesPayload,
	updateTopicPayload,
} from "./topicPayloads"
import { topicPostCardsPage } from "./topicPosts"
import {
	addableTopicsResponse,
	manualScanResponse,
	relatedTopicsResponse,
	releasesTopicResponse,
	suggestSourcesResponse,
	topicCreateResponse,
	topicFeedResponse,
	topicResponse,
	topicScansPage,
	topicTagsPage,
	topicTagsQuery,
} from "./topics"
import { updatesOpenerResponse, updatesRecapResponse } from "./updates"
import { podcastEpisodeCounts, topicCounts, viewerCounts } from "./viewerCounts"

// the entries, in client module order
export const topicRouteContracts: Record<string, ApiRouteContract> = {
	// the Journal
	"topicMemoriesClient.fetchRepositoryTakeaways": {
		method: "GET",
		path: "/api/topics/:id/inspection-journal",
		params: idParam,
		query: repositoryJournalQuery,
		response: topicMemoriesPage,
	},
	"topicMemoriesClient.rateRepositoryTakeaway": {
		method: "PUT",
		path: "/api/topics/:id/inspection-journal/:memoryId/feedback",
		params: idParam.extend({ memoryId: z.string() }),
		body: { json: topicMemoryFeedbackPayload },
		response: topicMemoryFeedbackResult,
	},
	"topicMemoriesClient.fetchTopicMemories": {
		method: "GET",
		path: "/api/topics/:id/journal",
		params: idParam,
		query: topicMemoriesQuery,
		response: topicMemoriesPage,
	},
	"topicMemoriesClient.rateTopicMemory": {
		method: "PUT",
		path: "/api/topics/:id/journal/:memoryId/feedback",
		params: idParam.extend({ memoryId: z.string() }),
		body: { json: topicMemoryFeedbackPayload },
		response: topicMemoryFeedbackResult,
	},

	// topics
	"topicClient.fetchAddableTopics": {
		method: "GET",
		path: "/api/topics/addable",
		query: addableTopicsQuery,
		response: addableTopicsResponse,
	},
	"topicClient.fetchReleasesTopicId": { method: "GET", path: "/api/topics/releases", response: releasesTopicResponse },
	"topicClient.fetchRelatedTopics": {
		method: "GET",
		path: "/api/topics/:id/related-topics",
		params: idParam,
		response: relatedTopicsResponse,
	},
	"topicClient.fetchScanNote": { method: "GET", path: "/api/scans/:id", params: idParam, response: scanNote },
	"topicClient.fetchSourceSuggestions": {
		method: "POST",
		path: "/api/topics/suggest-sources",
		body: { json: suggestSourcesPayload },
		response: suggestSourcesResponse,
	},
	"topicClient.fetchTopicAttachment": { method: "GET", path: "/api/attachments/:id/download", params: idParam },
	"topicClient.fetchTopicTags": {
		method: "GET",
		path: "/api/topic-feed/tags",
		query: topicTagsQuery,
		response: topicTagsPage,
	},
	"topicClient.fetchTopicFeed": {
		method: "GET",
		path: "/api/topic-feed",
		query: topicFeedQuery,
		response: topicFeedResponse,
	},
	"topicClient.fetchTopicPage": {
		method: "GET",
		path: "/api/topics/:id",
		params: idParam,
		query: topicPageQuery,
		response: topicResponse,
	},
	"topicClient.fetchTopicPage#invites": {
		method: "GET",
		path: "/api/topics/:id/invite-emails",
		params: idParam,
		response: z.array(z.string()),
	},
	"topicClient.fetchTopicPage#inviteEmailPage": {
		method: "GET",
		path: "/api/topics/:id/invite-emails/page",
		params: idParam,
		query: pendingInviteEmailsQuery,
		response: pendingInviteEmailsPage,
	},
	"topicClient.fetchTopicScansPage": {
		method: "GET",
		path: "/api/topics/:id/scans",
		params: idParam,
		query: cardsPageQuery,
		response: topicScansPage,
	},
	"topicClient.removeTopicSource": {
		method: "DELETE",
		path: "/api/topics/:id/sources/:sourceId",
		params: z.object({ id: z.string(), sourceId: z.string() }),
	},
	"topicClient.sendAcceptInvite": {
		method: "POST",
		path: "/api/invite/:token",
		params: z.object({ token: z.string() }),
		response: inviteAcceptResponse,
	},
	"topicClient.sendAttachmentContext": {
		method: "PATCH",
		path: "/api/attachments/:id/context",
		params: idParam,
		body: { json: attachmentContextPayload },
		response: okResponse,
	},
	"topicClient.sendCreateTopic": {
		method: "POST",
		path: "/api/topics",
		body: { json: updateTopicPayload },
		response: topicCreateResponse,
	},
	"topicClient.sendCreateReleasesTopic": {
		method: "POST",
		path: "/api/topics/releases",
		body: { json: createReleasesTopicPayload },
		response: topicCreateResponse,
	},
	"topicClient.sendMakeSkill": {
		method: "POST",
		path: "/api/topic-findings/:id/skill",
		params: idParam,
		body: { json: makeSkillPayload },
		response: makeSkillResponse,
	},
	"topicClient.sendCreateTopicInvite": {
		method: "POST",
		path: "/api/topics/:id/invites",
		params: idParam,
		body: { json: inviteCreatePayload },
		response: inviteCreateResponse,
	},
	"topicClient.sendDeleteAttachment": {
		method: "DELETE",
		path: "/api/attachments/:id",
		params: idParam,
		response: okResponse,
	},
	"topicClient.sendDeleteSubscription": {
		method: "DELETE",
		path: "/api/topics/:id/subscription",
		params: idParam,
		response: okResponse,
	},
	"topicClient.sendDeleteTopic": { method: "DELETE", path: "/api/topics/:id", params: idParam, response: okResponse },
	"topicClient.sendTopicProfileOrder": {
		method: "PATCH",
		path: "/api/topics/:id/profile-order",
		params: idParam,
		body: { json: featuredOrderPayload },
		response: okResponse,
	},
	"updatesClient.fetchUpdatesRecap": {
		method: "GET",
		path: "/api/updates/recap",
		response: updatesRecapResponse,
	},
	// the recap's first route, which the 0.1.0 mobile app reads until that release retires
	"updatesClient.fetchUpdatesOpener": {
		method: "GET",
		path: "/api/updates/opener",
		response: updatesOpenerResponse,
	},
	"updatesClient.fetchProfileUpdatesRecap": {
		method: "GET",
		path: "/api/profiles/:userId/recap",
		params: userIdParam,
		response: updatesRecapResponse,
	},
	"topicClient.sendManualScan": {
		method: "POST",
		path: "/api/topics/:id/scan",
		params: idParam,
		response: manualScanResponse,
	},
	"topicClient.sendStopScan": {
		method: "POST",
		path: "/api/topics/:id/scan/stop",
		params: idParam,
		response: stopScanResponse,
	},
	"topicClient.sendSubscriptionEmail": {
		method: "POST",
		path: "/api/topics/:id/subscription-email",
		params: idParam,
		body: { json: subscriptionEmailPayload },
		response: okResponse,
	},
	"topicClient.sendTopicSubscription": {
		method: "POST",
		path: "/api/topics/:id/subscription",
		params: idParam,
		body: { json: subscriptionPayload },
		response: okResponse,
	},
	"topicClient.sendUpdateTopic": {
		method: "PATCH",
		path: "/api/topics/:id",
		params: idParam,
		body: { json: updateTopicPayload },
		response: okResponse,
	},
	"topicClient.sendUserInvite": {
		method: "POST",
		path: "/api/topics/:id/invites/user",
		params: idParam,
		body: { json: userInvitePayload },
		response: inviteCreateResponse,
	},
	"topicClient.sendUserInvite#team": {
		method: "POST",
		path: "/api/teams/:id/invites/user",
		params: idParam,
		body: { json: userInvitePayload },
		response: inviteCreateResponse,
	},
	"topicClient.uploadTopicAttachmentBody": {
		method: "POST",
		path: "/api/topics/:id/attachments",
		params: idParam,
		body: { multipart: multipartFile("file") },
		response: topicAttachmentUploadResponse,
	},

	// the home page and a topic's image
	"homeClient.fetchHome": { method: "GET", path: "/api/home", query: homeQuery, response: homeResponse },
	"homeClient.fetchYourTopicsPage": {
		method: "GET",
		path: "/api/home/your-topics",
		query: topicCardsPageQuery,
		response: yourTopicsPage,
	},
	"homeClient.fetchNewestFilmsPage": {
		method: "GET",
		path: "/api/home/newest-films",
		query: cardsPageQuery,
		response: podcastEpisodeCardsPage,
	},
	"homeClient.fetchNewestPodcastEpisodesPage": {
		method: "GET",
		path: "/api/home/newest-podcast-episodes",
		query: cardsPageQuery,
		response: podcastEpisodeCardsPage,
	},
	"homeClient.fetchNewestTopicPostsPage": {
		method: "GET",
		path: "/api/home/newest-topic-posts",
		query: cardsPageQuery,
		response: topicPostCardsPage,
	},
	"topicImageClient.sendTopicImageRegeneration": {
		method: "POST",
		path: "/api/topics/:id/image/regenerate",
		params: idParam,
		body: { json: regenerateTopicImagePayload },
		response: regenerateTopicImageResponse,
	},
	"topicImageClient.fetchTopicImageRender": {
		method: "GET",
		path: "/api/topic-image-renders/:id",
		params: idParam,
		response: topicImageRenderResponse,
	},
	"topicImageClient.uploadTopicImageBody": {
		method: "POST",
		path: "/api/topics/:id/image",
		params: idParam,
		body: { multipart: multipartFile("image") },
		response: uploadTopicImageResponse,
	},

	// topic findings
	"topicFindingClient.fetchTeamBookmarks": {
		method: "GET",
		path: "/api/topic-findings/:id/team-bookmarks",
		params: idParam,
		query: teamBookmarksQuery,
		response: teamBookmarksPage,
	},
	"topicFindingClient.fetchTopicFindingLinkPreview": {
		method: "GET",
		path: "/api/topic-findings/:id/link-preview",
		params: idParam,
		response: linkPreviewResponse,
	},
	"topicFindingClient.sendFindingFeedback": {
		method: "POST",
		path: "/api/topic-findings/:id/feedback",
		params: idParam,
		body: { json: findingFeedbackPayload },
		response: okResponse,
	},
	"topicFindingClient.sendTopicFindingBookmark": {
		method: "POST",
		path: "/api/topic-findings/:id/bookmark",
		params: idParam,
		body: { json: bookmarkPayload },
		response: okResponse,
	},
	"topicFindingClient.sendTopicFindingConsumed": {
		method: "POST",
		path: "/api/topic-findings/:id/consume",
		params: idParam,
		body: { json: consumedPayload },
		response: okResponse,
	},
	"topicFindingClient.sendTopicFindingOpened": {
		method: "POST",
		path: "/api/topic-findings/:id/view",
		params: idParam,
		response: okResponse,
	},
	"topicFindingClient.sendTopicFindingRating": {
		method: "POST",
		path: "/api/topic-findings/:id/rating",
		params: idParam,
		body: { json: findingRatingPayload },
		response: okResponse,
	},
	"topicFindingClient.fetchTopicFindingRatingNote": {
		method: "GET",
		path: "/api/topic-findings/:id/rating",
		params: idParam,
		response: findingRatingNoteResponse,
	},

	// viewer counts
	"viewerCountsClient.fetchPodcastEpisodeCounts": {
		method: "GET",
		path: "/api/counts/episodes/:id",
		params: idParam,
		response: podcastEpisodeCounts,
	},
	"viewerCountsClient.fetchTopicCounts": {
		method: "GET",
		path: "/api/counts/topics/:id",
		params: idParam,
		response: topicCounts,
	},
	"viewerCountsClient.sendTopicView": { method: "POST", path: "/api/topics/:id/view", params: idParam },
	"viewerCountsClient.fetchProfileViewerCounts": {
		method: "GET",
		path: "/api/counts/profiles/:userId",
		params: userIdParam,
		response: viewerCounts,
	},
	"viewerCountsClient.fetchTeamViewerCounts": {
		method: "GET",
		path: "/api/counts/teams/:id",
		params: idParam,
		response: viewerCounts,
	},
	"viewerCountsClient.sendProfileView": { method: "POST", path: "/api/profiles/:userId/view", params: userIdParam },
	"viewerCountsClient.sendTeamView": { method: "POST", path: "/api/teams/:id/view", params: idParam },
	"viewerCountsClient.fetchTopicPostViewerCounts": {
		method: "GET",
		path: "/api/counts/topicPosts/:id",
		params: idParam,
		response: viewerCounts,
	},
	"viewerCountsClient.sendTopicPostView": { method: "POST", path: "/api/topicPosts/:id/view", params: idParam },
	"viewerCountsClient.sendTopicPostLinkClick": {
		method: "POST",
		path: "/api/topicPosts/:id/link-click",
		params: idParam,
	},

	// notes, on a topic and on a team
	"noteClient.createNote": {
		method: "POST",
		path: "/api/topics/:id/notes",
		params: idParam,
		body: { json: noteCreatePayload },
		response: note,
	},
	"noteClient.createNote#team": {
		method: "POST",
		path: "/api/teams/:id/notes",
		params: idParam,
		body: { json: noteCreatePayload },
		response: note,
	},
	"noteClient.deleteNote": { method: "DELETE", path: "/api/notes/:id", params: idParam, response: okResponse },
	"noteClient.deleteNoteComment": {
		method: "DELETE",
		path: "/api/notes/:id/comments/:commentId",
		params: z.object({ id: z.string(), commentId: z.string() }),
		response: okResponse,
	},
	"noteClient.fetchNote": { method: "GET", path: "/api/notes/:id", params: idParam, response: noteResponse },
	"noteClient.fetchNoteBadges": {
		method: "GET",
		path: "/api/note-badges",
		query: noteBadgesQuery,
		response: noteBadgesResponse,
	},
	"noteClient.fetchNoteComments": {
		method: "GET",
		path: "/api/notes/:id/comments",
		params: idParam,
		query: noteCommentsQuery,
		response: noteCommentsResponse,
	},
	"noteClient.fetchNotes": {
		method: "GET",
		path: "/api/topics/:id/notes",
		params: idParam,
		query: notesQuery,
		response: notesResponse,
	},
	"noteClient.fetchNotes#team": {
		method: "GET",
		path: "/api/teams/:id/notes",
		params: idParam,
		query: notesQuery,
		response: notesResponse,
	},
	"noteClient.postNoteComment": {
		method: "POST",
		path: "/api/notes/:id/comments",
		params: idParam,
		body: { json: noteCommentPayload },
		response: noteComment,
	},
	"noteClient.saveNoteBody": {
		method: "PUT",
		path: "/api/notes/:id/body",
		params: idParam,
		body: { json: noteBodyPayload },
		response: noteBodyResponse,
	},
	"noteClient.saveNoteBody#conflict": {
		method: "PUT",
		path: "/api/notes/:id/body",
		params: idParam,
		body: { json: noteBodyPayload },
		response: noteBodyConflictResponse,
	},
	"noteClient.sendNoteRead": { method: "POST", path: "/api/notes/:id/read", params: idParam, response: okResponse },
	"noteClient.updateNote": {
		method: "PATCH",
		path: "/api/notes/:id",
		params: idParam,
		body: { json: noteUpdatePayload },
		response: okResponse,
	},

	// search
	"searchClient.searchSite": {
		method: "GET",
		path: "/api/search",
		query: searchRequestPayload,
		response: searchResultsPage,
	},
}
