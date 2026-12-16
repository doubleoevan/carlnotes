import type { PlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { toTestTeamPage } from "@carlnotes/contracts/teamTestFixtures"
import {
	STORY_PODCAST_DASHBOARD,
	STORY_TEAM_DASHBOARD_HEADER,
	STORY_TOPIC_DASHBOARD,
	toStoryPlatformDashboard,
} from "@carlnotes/core/lib/dashboardStories"
import { data, PROFILE, PROFILE_HEAD, USER_ID } from "./-browserLoadFixtures"

export const rowTitle = "A finding about public coffee"
export const recap =
	"Carl found something for the morning reader. Fresh coffee and a few new ideas drew people back to the café yesterday."
const news = {
	newsEvents: [
		{
			id: "news-1",
			kind: "finding" as const,
			occurredAt: "2026-11-20T12:00:00Z",
			topicId: "topic-1",
			topicName: "Coffee",
			image: null,
			path: "/topics/topic-1/coffee?finding=f1",
			findingId: "f1",
			podcastEpisodeId: null,
			topicPostId: null,
			listenerCount: null,
			actor: null,
			title: rowTitle,
			text: null,
			reactionType: null,
			reactionCount: null,
			commentAuthor: null,
		},
	],
	podcastEpisodes: [],
	total: 1,
	cursor: "today",
}
// define the profile and team paths
export const profilePath = `/profiles/${USER_ID}`
export const teamPath = "/teams/team-coffee-lab"
function subjectFixture(path: string) {
	// select a dashboard for this subject
	const dashboard = path.includes("teamDashboard")
		? { ...STORY_TOPIC_DASHBOARD, ...STORY_TEAM_DASHBOARD_HEADER, aiSummary: null, series: null }
		: path.includes("podcastDashboard")
			? STORY_PODCAST_DASHBOARD
			: STORY_TOPIC_DASHBOARD
	return path.endsWith("/page") ? { head: PROFILE_HEAD, dashboard, userState: null } : dashboard
}

export function fixture(path: string) {
	const [, window, selection] = /^\/api\/platform-dashboard\/(week|day)\/(\w+)$/.exec(path) ?? []
	if (window && selection) {
		const page = toStoryPlatformDashboard(window as PlatformDashboardWindow)
		if (selection === "page") {
			return page
		}
		// Distinct counts and titles identify the two independent media selections.
		return {
			version: page.version,
			series: {
				...page.series,
				bars: page.series.bars.map((bar) => ({
					...bar,
					title: `${selection} ${bar.title}`,
					count: selection === "video" ? 2 : 3,
				})),
			},
		}
	}
	// serve profile and team pages
	if (path === `/api${profilePath}/page`) {
		return { head: PROFILE_HEAD, profile: PROFILE, news, profileTopicUpdates: news, userState: null }
	}
	if (path === `/api${teamPath}/page`) {
		return toTestTeamPage({ role: null, head: PROFILE_HEAD, teamTopicUpdates: news, topics: [] })
	}
	// resolve dashboard requests by subject
	if (path.startsWith("/api/dashboards/")) {
		return subjectFixture(path)
	}
	// provide recap and news fixtures
	if (path === "/api/topic-updates/recap") {
		return { recap }
	}
	if (path.endsWith("topic-updates") || path.endsWith("/news")) {
		return news
	}
	// handle session and remaining fixture lookups
	if (path === "/api/auth/get-session") {
		return null
	}
	return data[path] ?? {}
}
