// a podcast episode's position among the home podcast episodes: the admin's write, the list, and its route

import type { HomePodcastEpisode } from "@carlnotes/contracts/podcast"
import type { PodcastEpisodePageResponse } from "@carlnotes/contracts/podcastEpisodePage"
import { toPodcastEpisodePath } from "@carlnotes/contracts/seo"
import { featuredOrderPayload } from "@carlnotes/contracts/topicPayloads"
import { db, isPublicAndShown } from "@carlnotes/db"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { zValidator } from "@hono/zod-validator"
import { and, asc, eq, isNotNull } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { Hono } from "hono"
import { toAllowedUserId } from "../authorization"
import type { AppEnv } from "../currentUser"
import { HOME_SECTION_FULL, type HomeOrderResult, writeHomeOrder } from "../topic/homeOrder"

// the podcast episode, the position an admin chose, and whether the caller clears the home's caches itself
type SetPodcastEpisodeHomeOrderOptions = {
	podcastEpisodeId: string
	position: number
	shouldDeferCacheClear?: boolean
}

/**
 * Sets a podcast episode's position among the home podcast episodes, with the topic rules: position 0 clears any
 * podcast episode's position, another position inserts it there and pushes the rest down, and a position past the end
 * appends. Only a published podcast episode of a public shown topic can be featured on the home page.
 */
export async function setPodcastEpisodeHomeOrder({
	podcastEpisodeId,
	position,
	shouldDeferCacheClear = false,
}: SetPodcastEpisodeHomeOrderOptions): Promise<HomeOrderResult> {
	// the podcast episode's status and topic
	const [podcastEpisode] = await db
		.select({ status: podcastEpisodes.status, topicId: podcastEpisodes.topicId })
		.from(podcastEpisodes)
		.where(eq(podcastEpisodes.id, podcastEpisodeId))
	if (!podcastEpisode) {
		return "missing"
	}

	// the topic, if it is public and shown
	const [publicTopic] = podcastEpisode.topicId
		? await db
				.select({ id: topics.id })
				.from(topics)
				.where(and(eq(topics.id, podcastEpisode.topicId), isPublicAndShown))
		: []

	// a draft, a removed podcast episode, and a hidden topic's podcast episode cannot be featured but can be cleared
	return writeHomeOrder({
		homeOrderTable: podcastEpisodes,
		homeOrderRowId: podcastEpisodeId,
		position,
		isFeaturable: podcastEpisode.status === "published" && Boolean(publicTopic),
		shouldDeferCacheClear,
	})
}

// load the home podcast episodes in their order, each with its topic's name and its page
async function loadHomePodcastEpisodes(): Promise<HomePodcastEpisode[]> {
	// the featured rows with their topics, in their order
	const homeOrderRows = await db
		.select(toHomePodcastEpisodeColumns(podcastEpisodes.homeOrder))
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(isNotNull(podcastEpisodes.homeOrder))
		.orderBy(asc(podcastEpisodes.homeOrder))
	return homeOrderRows.map(toHomePodcastEpisode)
}

/**
 * Returns the columns a home podcast episode or a home film reads, ordered by the column that holds its featured position.
 */
// biome-ignore lint/nursery/useExplicitReturnType: drizzle's column types are generated, and naming them here would break on an upgrade
export function toHomePodcastEpisodeColumns(homeOrderColumn: AnyPgColumn) {
	return {
		id: podcastEpisodes.id,
		title: podcastEpisodes.title,
		season: podcastEpisodes.season,
		episodeNumber: podcastEpisodes.episodeNumber,
		// the topic, which names the episode's page
		topicId: topics.id,
		topicName: topics.name,
		homeOrder: homeOrderColumn,
	}
}

// a featured row as the home shows it. the columns are nullable, and a published episode, the only kind featured, has them
// all
export type HomePodcastEpisodeRow = {
	id: string
	title: string | null
	season: number | null
	episodeNumber: number | null
	// the topic, which names the episode's page, and the position the featured row holds
	topicId: string
	topicName: string
	homeOrder: number | null
}

/**
 * Returns a featured row as the home shows it, with the path that opens its podcast episode's page.
 */
export function toHomePodcastEpisode(homeOrderRow: HomePodcastEpisodeRow): HomePodcastEpisode {
	return {
		id: homeOrderRow.id,
		title: homeOrderRow.title ?? homeOrderRow.topicName,
		topicName: homeOrderRow.topicName,
		pagePath: toPodcastEpisodePath(
			{ id: homeOrderRow.topicId, name: homeOrderRow.topicName },
			{ season: homeOrderRow.season ?? 0, episodeNumber: homeOrderRow.episodeNumber ?? 0 },
		),
		homeOrder: homeOrderRow.homeOrder ?? 0,
	}
}

/**
 * Where this podcast episode sits among the home podcast episodes, and the list itself. Only an admin
 * sees either.
 */
export async function toHomePodcastEpisodes(
	homeOrder: number | null,
	isAdmin: boolean,
): Promise<Pick<PodcastEpisodePageResponse, "homeOrder" | "homePodcastEpisodes">> {
	// anyone else sees neither
	if (!isAdmin) {
		return { homeOrder: null, homePodcastEpisodes: null }
	}
	return { homeOrder, homePodcastEpisodes: await loadHomePodcastEpisodes() }
}

// the home podcasts' order route, admin only
export const podcastEpisodeHomeOrderRoute = new Hono<AppEnv>().patch(
	"/podcast-episodes/:id/home-order",
	zValidator("json", featuredOrderPayload),
	async (context) => {
		// reject a signed-out visitor, and anyone but an admin
		const adminUserId = await toAllowedUserId(context, "admin:setHomeOrder")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}

		// position zero clears the episode's order, and the rejection names the rule
		const homeOrderResult = await setPodcastEpisodeHomeOrder({
			podcastEpisodeId: context.req.param("id"),
			position: context.req.valid("json").position,
		})
		// Report the section limit separately from visibility restrictions.
		if (homeOrderResult === "full") {
			return context.json(HOME_SECTION_FULL, 409)
		}
		// Distinguish missing rows from ineligible rows.
		if (homeOrderResult === "missing") {
			return context.json({ error: "not found" }, 404)
		}
		return homeOrderResult === "ranked"
			? context.json({ ok: true })
			: context.json({ error: "only a published episode of a public topic can be featured on the home page" }, 409)
	},
)
