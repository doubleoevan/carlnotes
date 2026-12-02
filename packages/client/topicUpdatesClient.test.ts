import { afterEach, expect, test } from "bun:test"
import { fetchNews, fetchProfileNews } from "./newsClient"
import { fetchHomeTopicUpdates, fetchProfileTopicUpdates, fetchTeamTopicUpdates } from "./topicUpdatesClient"

const realFetch = globalThis.fetch
afterEach(() => {
	globalThis.fetch = realFetch
})

test("released and current clients read their own wire paths and accept rows cached before reel availability", async () => {
	const paths: string[] = []
	const page = { newsEvents: [], podcastEpisodes: [], cursor: "cursor", total: 0 }
	globalThis.fetch = (async (url) => {
		paths.push(new URL(String(url), "http://localhost").pathname)
		return Response.json(page)
	}) as typeof fetch
	const query = { window: "week", page: 1 } as const
	for (const read of [
		() => fetchNews(query),
		() => fetchProfileNews("person", query),
		() => fetchHomeTopicUpdates(query),
		() => fetchProfileTopicUpdates("person", query),
		() => fetchTeamTopicUpdates("team", query),
	]) {
		expect(await read()).toEqual(page)
	}
	expect(paths).toEqual([
		"/api/news",
		"/api/profiles/person/news",
		"/api/home/topic-updates",
		"/api/profiles/person/topic-updates",
		"/api/teams/team/topic-updates",
	])
})
