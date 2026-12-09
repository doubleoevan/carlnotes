// the podcast episode routes the app reaches. the film routes' keys must not change, because the frozen api contract
// keys them by client function

import type { ApiRouteContract } from "./apiRouteContracts"
import { cardsPageQuery } from "./cardPages"
import { podcastEpisodeCard } from "./home"
import { podcastEpisodeListenPayload, ratingPayload } from "./payloads"
import {
	nextUnplayedPodcastEpisodeResponse,
	podcastEpisode,
	podcastEpisodeAudio,
	podcastFeedUrlResponse,
	seasonPodcastEpisodes,
	topicVideoFile,
	updatePodcastEpisodePayload,
} from "./podcast"
import { podcastEpisodePageResponse } from "./podcastEpisodePage"
import {
	idParam,
	multipartFile,
	nextUnplayedPodcastEpisodeQuery,
	okResponse,
	podcastEpisodeChapterParam,
	podcastEpisodePageParam,
	seasonPodcastEpisodesQuery,
} from "./routeShapes"
import {
	regenerateTopicImagePayload,
	regenerateTopicImageResponse,
	uploadTopicImageResponse,
	uploadTopicVideoImageResponse,
} from "./topicImages"
import { featuredOrderPayload, topicPodcastPayload } from "./topicPayloads"

// the entries, in client module order
export const podcastRouteContracts: Record<string, ApiRouteContract> = {
	// podcast episodes
	"podcastEpisodeClient.fetchNextUnplayedPodcastEpisode": {
		method: "GET",
		path: "/api/episodes/next-unplayed",
		query: nextUnplayedPodcastEpisodeQuery,
		response: nextUnplayedPodcastEpisodeResponse,
	},
	"podcastEpisodeClient.fetchPodcastEpisode": {
		method: "GET",
		path: "/api/episodes/:id",
		params: idParam,
		response: podcastEpisode,
	},
	"podcastEpisodeClient.fetchPodcastEpisodeAudio": {
		method: "GET",
		path: "/api/episodes/:id/audio.mp3",
		params: idParam,
		response: podcastEpisodeAudio,
	},
	"podcastEpisodeClient.fetchPodcastEpisodePage": {
		method: "GET",
		path: "/api/topics/:id/episodes/:season/:episodeNumber",
		params: podcastEpisodePageParam,
		response: podcastEpisodePageResponse,
	},
	"podcastEpisodeClient.fetchPodcastFeedUrl": {
		method: "GET",
		path: "/api/topics/:id/podcast-feed",
		params: idParam,
		response: podcastFeedUrlResponse,
	},
	"podcastEpisodeClient.fetchSeasonPodcastEpisodes": {
		method: "GET",
		path: "/api/topics/:id/episodes",
		params: idParam,
		query: seasonPodcastEpisodesQuery,
		response: seasonPodcastEpisodes,
	},
	"podcastEpisodeClient.fetchTopicVideoCards": {
		method: "GET",
		path: "/api/topics/:id/films",
		params: idParam,
		query: cardsPageQuery,
		response: podcastEpisodeCard.array(),
	},
	"podcastEpisodeClient.fetchTopicPodcastEpisodeVideo": {
		method: "GET",
		path: "/api/episodes/:id/video.mp4",
		params: idParam,
		response: topicVideoFile,
	},
	"podcastEpisodeClient.sendPodcastEpisodeChapterRating": {
		method: "POST",
		path: "/api/episodes/:id/chapters/:position/rating",
		params: podcastEpisodeChapterParam,
		body: { json: ratingPayload },
		response: okResponse,
	},
	"podcastEpisodeClient.sendPodcastEpisodeImageRegeneration": {
		method: "POST",
		path: "/api/episodes/:id/image/regenerate",
		params: idParam,
		body: { json: regenerateTopicImagePayload },
		response: regenerateTopicImageResponse,
	},
	"podcastEpisodeClient.sendTopicPodcastEpisodeVideoImageRegeneration": {
		method: "POST",
		path: "/api/episodes/:id/video/image/regenerate",
		params: idParam,
		body: { json: regenerateTopicImagePayload },
		response: regenerateTopicImageResponse,
	},
	"podcastEpisodeClient.uploadTopicPodcastEpisodeVideoImageBody": {
		method: "POST",
		path: "/api/episodes/:id/video/image",
		params: idParam,
		body: { multipart: multipartFile("image") },
		response: uploadTopicVideoImageResponse,
	},
	"podcastEpisodeClient.sendPodcastEpisodeListen": {
		method: "POST",
		path: "/api/episodes/:id/listen",
		params: idParam,
		body: { json: podcastEpisodeListenPayload },
		response: okResponse,
	},
	"podcastEpisodeClient.sendPodcastEpisodeUpdate": {
		method: "PATCH",
		path: "/api/episodes/:id",
		params: idParam,
		body: { json: updatePodcastEpisodePayload },
		response: okResponse,
	},
	"podcastEpisodeClient.sendPodcastEpisodeProfileOrder": {
		method: "PATCH",
		path: "/api/podcast-episodes/:id/profile-order",
		params: idParam,
		body: { json: featuredOrderPayload },
		response: okResponse,
	},
	"podcastEpisodeClient.sendTopicPodcastEpisodeVideoProfileOrder": {
		method: "PATCH",
		path: "/api/podcast-episodes/:id/video/profile-order",
		params: idParam,
		body: { json: featuredOrderPayload },
		response: okResponse,
	},
	"podcastEpisodeClient.sendRemovePodcastEpisode": {
		method: "DELETE",
		path: "/api/episodes/:id",
		params: idParam,
		response: okResponse,
	},
	"podcastEpisodeClient.sendResetPodcastFeed": {
		method: "POST",
		path: "/api/topics/:id/podcast-feed/reset",
		params: idParam,
		response: podcastFeedUrlResponse,
	},
	"podcastEpisodeClient.sendTopicPodcast": {
		method: "PUT",
		path: "/api/topics/:id/podcast",
		params: idParam,
		body: { json: topicPodcastPayload },
		response: okResponse,
	},
	"podcastEpisodeClient.uploadPodcastEpisodeImageBody": {
		method: "POST",
		path: "/api/episodes/:id/image",
		params: idParam,
		body: { multipart: multipartFile("image") },
		response: uploadTopicImageResponse,
	},
}
