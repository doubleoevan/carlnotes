import { z } from "zod"
import {
	recentUpdatesVideoMediaResponse,
	recentUpdatesVideoQuery,
	recentUpdatesVideoResponse,
} from "./recentUpdatesVideo"
// the social routes the app reaches: reactions, comment threads, the news, Topic Posts, the mention suggestions, and
// the open report count

import type { ApiRouteContract } from "./apiRouteContracts"
import { linkPreviewResponse } from "./chat"
import { commentMentionsSeenPayload, unseenCommentMentionsResponse } from "./commentMentions"
import { adminReportCountResponse } from "./reports"
import { idParam, multipartFile, okResponse, userIdParam } from "./routeShapes"
import {
	commentRepliesQuery,
	commentRepliesResponse,
	commentThreadQuery,
	commentThreadResponse,
	deleteCommentResponse,
	editCommentPayload,
	mentionSuggestionsQuery,
	mentionSuggestionsResponse,
	postCommentPayload,
	postCommentResponse,
	reactionSummaryQuery,
	reactionSummaryResponse,
	saveReactionPayload,
	shareCommentPayload,
	shareCommentResponse,
	sharedCommentsResponse,
} from "./social"
import { regenerateTopicImagePayload, regenerateTopicImageResponse, uploadTopicImageResponse } from "./topicImages"
import { featuredOrderPayload } from "./topicPayloads"
import { topicPostBodyImageUploadResponse } from "./topicPostBodyImages"
import { topicPostDiscussionRegeneratePayload, topicPostDiscussionRegenerateResponse } from "./topicPostDiscussions"
import {
	topicPostResponse,
	topicPostSavePayload,
	topicPostSaveResponse,
	topicPostsQuery,
	topicPostsResponse,
} from "./topicPosts"
import {
	profileTopicUpdatesQuery,
	topicUpdatesQuery,
	topicUpdatesRecapQuery,
	topicUpdatesResponse,
} from "./topicUpdates"
import { updatesRecapResponse } from "./updates"

// the social and report clients' routes, keyed as the client parity check names them
export const socialRouteContracts: Record<string, ApiRouteContract> = {
	"recentUpdatesVideoClient.fetchRecentUpdatesVideo#prepare": {
		method: "POST",
		path: "/api/recent-updates-video",
		body: { json: recentUpdatesVideoQuery },
		response: recentUpdatesVideoResponse,
	},
	"recentUpdatesVideoClient.fetchRecentUpdatesVideo#poll": {
		method: "GET",
		path: "/api/recent-updates-video",
		query: recentUpdatesVideoQuery,
		response: recentUpdatesVideoResponse,
	},
	"recentUpdatesVideoClient.fetchRecentUpdatesVideoMediaUrl": {
		method: "GET",
		path: "/api/recent-updates-video/media/:id/:part",
		params: z.object({ id: z.string(), part: z.enum(["film", "audio"]) }),
		query: recentUpdatesVideoQuery,
		response: recentUpdatesVideoMediaResponse,
	},
	"recentUpdatesVideoClient.sendRecentUpdatesVideoPlayed": {
		method: "POST",
		path: "/api/recent-updates-video/media/:id/played",
		params: idParam,
		body: { json: recentUpdatesVideoQuery },
		response: okResponse,
	},
	// the open report count on an admin's badges
	"reportClient.fetchOpenReportCount": {
		method: "GET",
		path: "/api/admin/reports/count",
		response: adminReportCountResponse,
	},
	"socialClient.deleteComment": {
		method: "DELETE",
		path: "/api/comments/:id",
		params: idParam,
		response: deleteCommentResponse,
	},
	"socialClient.editComment": {
		method: "PATCH",
		path: "/api/comments/:id",
		params: idParam,
		body: { json: editCommentPayload },
		response: postCommentResponse,
	},
	"socialClient.fetchCommentReplies": {
		method: "GET",
		path: "/api/comments/:id/replies",
		params: idParam,
		query: commentRepliesQuery,
		response: commentRepliesResponse,
	},
	"socialClient.fetchCommentThread": {
		method: "GET",
		path: "/api/comments",
		query: commentThreadQuery,
		response: commentThreadResponse,
	},
	// the user's unseen Comment Mentions, and their seen mark
	"commentMentionClient.fetchUnseenCommentMentions": {
		method: "GET",
		path: "/api/comment-mentions/unseen",
		response: unseenCommentMentionsResponse,
	},
	"commentMentionClient.sendCommentMentionsSeen": {
		method: "POST",
		path: "/api/comment-mentions/seen",
		body: { json: commentMentionsSeenPayload },
		response: okResponse,
	},
	// the news: the user's own, and a profile's
	"newsClient.fetchNews": {
		method: "GET",
		path: "/api/news",
		query: topicUpdatesQuery,
		response: topicUpdatesResponse,
	},
	"newsClient.fetchProfileNews": {
		method: "GET",
		path: "/api/profiles/:userId/news",
		params: userIdParam,
		query: profileTopicUpdatesQuery,
		response: topicUpdatesResponse,
	},
	"topicUpdatesClient.fetchHomeTopicUpdates": {
		method: "GET",
		path: "/api/home/topic-updates",
		query: topicUpdatesQuery,
		response: topicUpdatesResponse,
	},
	"topicUpdatesClient.fetchProfileTopicUpdates": {
		method: "GET",
		path: "/api/profiles/:userId/topic-updates",
		params: userIdParam,
		query: profileTopicUpdatesQuery,
		response: topicUpdatesResponse,
	},
	"topicUpdatesClient.fetchTopicUpdatesRecap": {
		method: "GET",
		path: "/api/topic-updates/recap",
		query: topicUpdatesRecapQuery,
		response: updatesRecapResponse,
	},
	"topicUpdatesClient.fetchTeamTopicUpdates": {
		method: "GET",
		path: "/api/teams/:teamId/topic-updates",
		params: z.object({ teamId: z.string() }),
		query: topicUpdatesQuery,
		response: topicUpdatesResponse,
	},
	// a Topic's Topic Posts, one post's read, and its author's writes
	"topicPostClient.createTopicPostDraft": {
		method: "POST",
		path: "/api/topics/:id/topic-posts",
		params: idParam,
		response: topicPostResponse,
	},
	"topicPostClient.deleteTopicPost": {
		method: "DELETE",
		path: "/api/topic-posts/:id",
		params: idParam,
		response: okResponse,
	},
	"topicPostClient.fetchTopicPost": {
		method: "GET",
		path: "/api/topic-posts/:id",
		params: idParam,
		response: topicPostResponse,
	},
	"topicPostClient.fetchTopicPostsPage": {
		method: "GET",
		path: "/api/topics/:id/topic-posts",
		params: idParam,
		query: topicPostsQuery,
		response: topicPostsResponse,
	},
	"topicPostClient.fetchTopicPostLinkPreview": {
		method: "GET",
		path: "/api/topic-posts/:id/link-preview",
		params: idParam,
		response: linkPreviewResponse,
	},
	"topicPostClient.publishTopicPost": {
		method: "POST",
		path: "/api/topic-posts/:id/publish",
		params: idParam,
		response: topicPostResponse,
	},
	"topicPostClient.sendTopicPostProfileOrder": {
		method: "PATCH",
		path: "/api/topic-posts/:id/profile-order",
		params: idParam,
		body: { json: featuredOrderPayload },
		response: okResponse,
	},
	"topicPostClient.sendTopicPostImageRegeneration": {
		method: "POST",
		path: "/api/topic-posts/:id/image/regenerate",
		params: idParam,
		body: { json: regenerateTopicImagePayload },
		response: regenerateTopicImageResponse,
	},
	"topicPostClient.sendTopicPostDiscussionRegeneration": {
		method: "POST",
		path: "/api/topic-posts/:id/discussion/regenerate",
		params: idParam,
		body: { json: topicPostDiscussionRegeneratePayload },
		response: topicPostDiscussionRegenerateResponse,
	},
	"topicPostClient.regenerateTopicPostSummary": {
		method: "POST",
		path: "/api/topic-posts/:id/summary/regenerate",
		params: idParam,
		response: okResponse,
	},
	"topicPostClient.uploadTopicPostImageBody": {
		method: "POST",
		path: "/api/topic-posts/:id/image",
		params: idParam,
		body: { multipart: multipartFile("image") },
		response: uploadTopicImageResponse,
	},
	"topicPostClient.uploadTopicPostBodyImage": {
		method: "POST",
		path: "/api/topic-posts/:id/body-images",
		params: idParam,
		body: { multipart: multipartFile("image") },
		response: topicPostBodyImageUploadResponse,
	},
	"topicPostClient.saveTopicPost": {
		method: "PUT",
		path: "/api/topic-posts/:id",
		params: idParam,
		body: { json: topicPostSavePayload },
		response: topicPostSaveResponse,
	},
	"socialClient.fetchMentionSuggestions": {
		method: "GET",
		path: "/api/usernames",
		query: mentionSuggestionsQuery,
		response: mentionSuggestionsResponse,
	},
	"socialClient.fetchReactionSummary": {
		method: "GET",
		path: "/api/reactions/summary",
		query: reactionSummaryQuery,
		response: reactionSummaryResponse,
	},
	"socialClient.fetchSharedComments": {
		method: "GET",
		path: "/api/topics/:id/shared-comments",
		params: idParam,
		response: sharedCommentsResponse,
	},
	"socialClient.postComment": {
		method: "POST",
		path: "/api/comments",
		body: { json: postCommentPayload },
		response: postCommentResponse,
	},
	"socialClient.saveReaction": {
		method: "PUT",
		path: "/api/reactions",
		body: { json: saveReactionPayload },
		response: reactionSummaryResponse,
	},
	"socialClient.shareComment": {
		method: "PUT",
		path: "/api/comments/:id/share",
		params: idParam,
		body: { json: shareCommentPayload },
		response: shareCommentResponse,
	},
}
