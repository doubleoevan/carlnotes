// the path a page is reported as, which never includes an id or a topic's name
import { expect, test } from "bun:test"
import { toReportedPath } from "./reportedPath"

test("API telemetry preserves the collection and removes Post and Scan identifiers", () => {
	// distinguish the two collections even when the request includes private data
	expect(toReportedPath("/api/topicPosts/post-1/view?private")).toBe("/api/topicPosts/:id/view")
	expect(toReportedPath("/api/scans/scan-1")).toBe("/api/scans/:id")
})

test("shared Specials and published docs keep their public paths", () => {
	// distinguish the fixed page from a Team dashboard
	expect(toReportedPath("/teams/specials/?page=private")).toBe("/teams/specials")
	expect(toReportedPath("/teams/secret/specials")).toBe("/teams/:teamId/specials")

	// retain only public page names and drop accidental private links
	expect(toReportedPath("/docs/")).toBe("/docs")
	expect(toReportedPath("/docs/index")).toBe("/docs")
	expect(toReportedPath("/docs/account/notifications/?email=private")).toBe("/docs/account/notifications")
	expect(toReportedPath("/docs/account/private/")).toBe("/unknown")
	expect(toReportedPath("/docs/quickstart/private")).toBe("/unknown")
})

// both clients route notes beneath their parent and may attach private query text
test("note routes and query strings never include private identities", () => {
	expect(toReportedPath("/topics/private-topic/notes/private-note?draft=secret#selection")).toBe(
		"/topics/:id/notes/:noteId",
	)
	expect(toReportedPath("/topics/private-topic/private-name/notes/private-note")).toBe(
		"/topics/:id/:slug/notes/:noteId",
	)
	expect(toReportedPath("/teams/private-team/notes/private-note")).toBe("/teams/:teamId/notes/:noteId")
	expect(toReportedPath("/sign-in?token=secret")).toBe("/sign-in")
})

// a topic id in the path would make one report row per topic, and would attach that topic to a signed-out visitor
test("an id segment reports as its route's shape", () => {
	expect(toReportedPath("/topics/bffe43c2-f706-4f92-88bd-df0c9fd8f9e8")).toBe("/topics/:id")
	expect(toReportedPath("/profiles/MUS2ooDu0NOPZ4HcwbnokUOofwr4tMWa")).toBe("/profiles/:userId")
	expect(toReportedPath("/teams/team-1")).toBe("/teams/:teamId")
	expect(toReportedPath("/invite/a-long-invite-token")).toBe("/invite/:token")
	expect(toReportedPath("/api/topic-transfers/transfer-secret/accept")).toBe("/api/topic-transfers/:id/accept")
})

// a path with no id reports as it is, including the index of a route with ids, such as /teams
test("a path with no id is reported unchanged", () => {
	expect(toReportedPath("/")).toBe("/")
	expect(toReportedPath("/teams")).toBe("/teams")
	expect(toReportedPath("/activity")).toBe("/activity")
	expect(toReportedPath("/mcp/consent")).toBe("/mcp/consent")
})

// anything after the id keeps its place, so a deeper route still reads as one page
test("a segment after the id is kept", () => {
	expect(toReportedPath("/teams/team-1/settings")).toBe("/teams/:teamId/settings")
})

// a topic's slug is its name, and a private topic's name never reaches the report
test("a topic's slug is reported by its shape", () => {
	expect(toReportedPath("/topics/bffe43c2/getting-a-literary-agent")).toBe("/topics/:id/:slug")
	expect(toReportedPath("/topics/bffe43c2")).toBe("/topics/:id")
})

// discard arbitrary segments from unknown paths
test("unknown paths use a fixed name", () => {
	expect(toReportedPath("/constructor/x")).toBe("/unknown")
	expect(toReportedPath("/toString/x")).toBe("/unknown")
})

// a feed token opens a listener's private feed, so no report may include a feed token
test("a podcast feed token reports as its route's shape", () => {
	expect(toReportedPath("/podcast-feeds/Zm9vYmFyLXRva2Vu.xml")).toBe("/podcast-feeds/:token")
})

test("a topic widget's path reports its id by the topic route's shape", () => {
	expect(toReportedPath("/embed/topics/topic-1")).toBe("/embed/topics/:id")
	expect(toReportedPath("/embed/topics/topic-1?theme=dark")).toBe("/embed/topics/:id")
})

test("a calendar feed token reports as its route's shape", () => {
	expect(toReportedPath("/api/calendar-feeds/Zm9vYmFyLXRva2Vu.ics")).toBe("/api/calendar-feeds/:tokenFile")
	expect(toReportedPath("/api/calendar-feeds/Zm9vYmFyLXRva2Vu.ics?x=1")).not.toContain("Zm9v")
})
