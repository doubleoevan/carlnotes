// a film's position among the home films: the admin's write, the list, and its route

import type { HomePodcastEpisode } from "@carlnotes/contracts/podcast"
import type { PodcastEpisodePageResponse } from "@carlnotes/contracts/podcastEpisodePage"
import { featuredOrderPayload } from "@carlnotes/contracts/topicPayloads"
import { db, isPublicAndShown } from "@carlnotes/db"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { and, asc, eq, isNotNull } from "drizzle-orm"
import { Hono } from "hono"
import { toAllowedUserId } from "../authorization"
import type { AppEnv } from "../currentUser"
import { HOME_SECTION_FULL, type HomeOrderResult, writeHomeOrder } from "../topic/homeOrder"
import { toHomePodcastEpisode, toHomePodcastEpisodeColumns } from "./podcastEpisodeHomeOrder"

// the film's podcast episode, the position an admin chose, and whether the caller clears the home's caches itself
type SetTopicVideoHomeOrderOptions = { podcastEpisodeId: string; position: number; shouldDeferCacheClear?: boolean }

// set a film's position among the home films, with the home podcasts' rules: position 0 clears any film's position,
// another position inserts it there and pushes the rest down, and a position past the end appends. only the ready film
// of a published podcast episode of a public shown topic can be featured on the home page
async function setTopicVideoHomeOrder({
	podcastEpisodeId,
	position,
	shouldDeferCacheClear = false,
}: SetTopicVideoHomeOrderOptions): Promise<HomeOrderResult> {
	// the film with its podcast episode's status and its topic, if the topic is public and shown
	const [filmRow] = await db
		.select({
			id: topicVideos.id,
			status: topicVideos.status,
			podcastEpisodeStatus: podcastEpisodes.status,
			publicTopicId: topics.id,
		})
		.from(topicVideos)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
		.leftJoin(topics, and(eq(topics.id, podcastEpisodes.topicId), isPublicAndShown))
		.where(eq(topicVideos.podcastEpisodeId, podcastEpisodeId))
	if (!filmRow) {
		return "missing"
	}

	// a film still rendering, a failed one, and a hidden topic's film cannot be featured but can be cleared
	return writeHomeOrder({
		homeOrderTable: topicVideos,
		homeOrderRowId: filmRow.id,
		position,
		isFeaturable:
			filmRow.status === "ready" && filmRow.podcastEpisodeStatus === "published" && Boolean(filmRow.publicTopicId),
		shouldDeferCacheClear,
	})
}

// load the home films in their order, each named by its podcast episode, with its topic's name and its page
async function loadHomeTopicVideos(): Promise<HomePodcastEpisode[]> {
	// the featured films with their podcast episodes and topics, in their order
	const homeOrderRows = await db
		.select(toHomePodcastEpisodeColumns(topicVideos.homeOrder))
		.from(topicVideos)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(isNotNull(topicVideos.homeOrder))
		.orderBy(asc(topicVideos.homeOrder))

	// each featured film as the home shows its podcast episode
	return homeOrderRows.map(toHomePodcastEpisode)
}

/**
 * Returns where this podcast episode's film sits among the home films, and the list itself. Only an admin sees
 * either.
 */
export async function toHomeTopicVideos(
	podcastEpisodeId: string,
	isAdmin: boolean,
): Promise<Pick<PodcastEpisodePageResponse, "topicPodcastEpisodeVideoHomeOrder" | "homeTopicPodcastEpisodeVideos">> {
	// anyone else sees neither
	if (!isAdmin) {
		return { topicPodcastEpisodeVideoHomeOrder: null, homeTopicPodcastEpisodeVideos: null }
	}

	// the list, and this podcast episode's place in it
	const homeTopicVideos = await loadHomeTopicVideos()
	const homeTopicVideo = homeTopicVideos.find((homeItem) => homeItem.id === podcastEpisodeId)
	return {
		topicPodcastEpisodeVideoHomeOrder: homeTopicVideo?.homeOrder ?? null,
		homeTopicPodcastEpisodeVideos: homeTopicVideos,
	}
}

// the home films' order route, admin only. the id is the film's podcast episode
export const topicVideoHomeOrderRoute = new Hono<AppEnv>().patch(
	"/podcast-episodes/:id/video/home-order",
	zValidator("json", featuredOrderPayload),
	async (context) => {
		// reject a signed-out visitor, and anyone but an admin
		const adminUserId = await toAllowedUserId(context, "admin:setHomeOrder")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}

		// position zero clears the film's order, and the rejection names the rule
		const podcastEpisodeId = context.req.param("id")
		const { position } = context.req.valid("json")
		const homeOrderResult = await setTopicVideoHomeOrder({ podcastEpisodeId, position })

		// a missing film and a film that may not be featured are rejected
		// Report the section limit separately from visibility restrictions.
		if (homeOrderResult === "full") {
			return context.json(HOME_SECTION_FULL, 409)
		}
		// Distinguish missing rows from ineligible rows.
		if (homeOrderResult === "missing") {
			return context.json({ error: "not found" }, 404)
		}
		if (homeOrderResult === "notPublic") {
			return context.json({ error: "only a ready film of a public topic can be featured on the home page" }, 409)
		}

		// report the change by ids only
		trackEvent("episode_video_home_order_change", adminUserId, { podcastEpisodeId, position })
		return context.json({ ok: true })
	},
)
