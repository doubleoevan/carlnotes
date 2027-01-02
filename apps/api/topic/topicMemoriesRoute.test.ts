import { afterEach, expect, test } from "bun:test"
import { topicMemoriesQuery, topicMemoryFeedbackPayload } from "@carlnotes/contracts/topicMemories"
import {
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	stubConnectionPool,
	toPlainSentValue,
	toStoredText,
	toTableRow,
} from "@carlnotes/db/connectionPoolStub"
import { canRateTopicMemories } from "@carlnotes/db/findingPermissions"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { topics } from "@carlnotes/db/schema/topics"
import { PRIVATE_FEED } from "@carlnotes/pipeline/inspections/privateFeedTestFixtures"
import { createServerPlaceholders } from "@carlnotes/pipeline/inspections/serverPlaceholders"
import type { Hono } from "hono"
import type { AppEnv } from "../currentUser"
import { toJsonRequest, toSignedInApp } from "../testSession"
import { readTopicMemories, topicMemoriesRoute } from "./topicMemoriesRoute"

afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
})

// any user can share a public Topic with a team they lead, so a share gives no authority over what Carl remembers
test("only the Topic's owner and a leader of its owning team may rate its memories", async () => {
	// the owning team's active members: the owner, a leader, and a plain member
	const owningTeamRoles: Record<string, string> = { "owner-1": "leader", "lead-1": "leader", "member-1": "member" }
	const queries = stubConnectionPool(({ text, values }) =>
		text.includes('from "team_members"')
			? Object.entries(owningTeamRoles).filter(([userId]) => values.includes(userId))
			: [],
	)
	const teamTopic = { ownerId: "owner-1", teamId: "team-1" }
	const toRaters = (userIds: (string | null)[]): Promise<boolean[]> =>
		Promise.all(userIds.map((userId) => canRateTopicMemories(userId, teamTopic)))

	// the owner and the owning team's leader rate, and a member, a share team's leader, and a visitor do not
	expect(await toRaters(["owner-1", "lead-1", "member-1", "share-lead-1", null])).toEqual([
		true,
		true,
		false,
		false,
		false,
	])

	// a Topic on no team is its owner's alone, and the read never asks for a share
	expect(await canRateTopicMemories("share-lead-1", { ownerId: "owner-1", teamId: null })).toBe(false)
	expect(queries.some(({ text }) => text.includes('"team_topics"'))).toBe(false)
})

test("a leader stops rating once the Topic's owner has left the owning team", async () => {
	stubConnectionPool(({ text }) => (text.includes('from "team_members"') ? [["lead-1", "leader"]] : []))
	expect(await canRateTopicMemories("lead-1", { ownerId: "owner-1", teamId: "team-1" })).toBe(false)
})

test("feedback validation rejects control characters before storage", () => {
	expect(topicMemoryFeedbackPayload.safeParse({ rating: "down", note: "A\u0000B" }).success).toBe(false)
})

test("a page number past the first twenty pages parses from the query string", () => {
	expect(topicMemoriesQuery.parse({ page: "21" })).toEqual({ page: 21 })
})

test("a private Topic's Journal never queries topic memories for a visitor", async () => {
	const queries = stubConnectionPool(() => [["topic-1", "owner-1", "private", null, "topic"]])
	expect(await readTopicMemories({ topicId: "topic-1", userId: null, page: 1 })).toBeNull()
	expect(queries.some(({ text }) => text.includes('from "topic_memories"'))).toBe(false)
})

test("a visitor can read a public Topic's Journal with no rating controls", async () => {
	stubConnectionPool(({ text }) =>
		text.startsWith('select "id", "owner_id", "visibility"') ? [["topic-1", "owner-1", "public", null, "topic"]] : [],
	)
	expect(await readTopicMemories({ topicId: "topic-1", userId: null, page: 1 })).toEqual({
		items: [],
		pageCount: 0,
		canRate: false,
		topicKind: "topic",
	})
})

test("MCP withholds private topic memories from an admin who has no Topic membership", async () => {
	const queries = stubConnectionPool(() => [])
	expect(
		await readTopicMemories({ topicId: "topic-1", userId: "admin-1", page: 1, requiresPrivateMembership: true }),
	).toBeNull()
	expect(queries).toHaveLength(1)
	expect(queries[0]?.text).toContain('"team_members"."is_active"')

	// the Topic's own row is read only if the Topic is not private or the caller holds a role on it
	expect(queries[0]?.text).toMatch(/"topics"\."id" = \$\d+ and \("topics"\."visibility" <> \$\d+ or /)
	expect(queries[0]?.values).toContain("private")
})

// the Journal's routes as a signed-in user's requests, with the rate limiters' Redis stubbed
function toUserApp(userId: string): Hono<AppEnv> {
	stubRedisClient()
	return toSignedInApp(topicMemoriesRoute, userId)
}

test("a private Topic's Journal is not found for a signed-in user with no role on it", async () => {
	// the Topic is private and the caller is neither its owner nor on its team
	const queries = stubConnectionPool(({ text }) => {
		if (text.startsWith('select "id", "owner_id", "visibility"')) {
			return [["topic-1", "owner-1", "private", null, "topic"]]
		}
		return text.includes('"budget_override_cents" from "users"') ? [FREE_USER_ACCESS_ROW] : []
	})
	const response = await toUserApp("stranger-1").request("/topics/topic-1/journal")

	// a hidden Topic reads as a missing one, no topic memory is read, and the response is never shared
	expect(response.status).toBe(404)
	expect(response.headers.get("cache-control")).toBe("private, no-store")
	expect(queries.some(({ text }) => text.includes('from "topic_memories"'))).toBe(false)
})

test("a plain member of the owning team may not rate a topic memory", async () => {
	// a private Topic on a team whose owner and one plain member are active
	const queries = stubConnectionPool(({ text }) => {
		if (text.includes('from "topics"')) {
			return text.startsWith('select "id", "owner_id", "visibility"')
				? [["topic-1", "owner-1", "private", "team-1"]]
				: [toTableRow(topics, { id: "topic-1", ownerId: "owner-1", visibility: "private", teamId: "team-1" })]
		}
		// the member's access row is a free plan's
		if (text.includes('"budget_override_cents" from "users"')) {
			return [FREE_USER_ACCESS_ROW]
		}
		// the role read returns the caller's role alone, and the edit rule reads the owner's membership beside it
		if (text.includes('from "team_members"')) {
			return text.includes('"user_id"')
				? [
						["owner-1", "leader"],
						["member-1", "member"],
					]
				: [["member"]]
		}
		return []
	})
	const app = toUserApp("member-1")
	const feedback = toJsonRequest({ rating: "down" }, "PUT")
	const response = await app.request("/topics/topic-1/journal/memory-1/feedback", feedback)

	// the write is rejected before any topic memory or rating is touched
	expect(response.status).toBe(403)
	expect(queries.some(({ text }) => text.includes('"topic_memory_feedback"'))).toBe(false)
	expect(queries.some(({ text }) => text.startsWith('update "topic_memories"'))).toBe(false)
})

test("a visitor's rating is rejected before any read", async () => {
	stubRedisClient()
	const queries = stubConnectionPool(() => [])
	const feedback = toJsonRequest({ rating: "up" }, "PUT")
	const response = await topicMemoriesRoute.request("/topics/topic-1/journal/memory-1/feedback", feedback)
	expect(response.status).toBe(401)
	expect(queries).toEqual([])
})

test("a rating with a note past the limit or with no rating field is rejected as a bad request", async () => {
	// a note of 401 characters, then a body with no rating
	const queries = stubConnectionPool(() => [])
	const app = toUserApp("owner-1")
	const path = "/topics/topic-1/journal/memory-1/feedback"
	for (const body of [{ rating: "down", note: "x".repeat(401) }, { note: "no rating" }]) {
		expect((await app.request(path, toJsonRequest(body, "PUT"))).status).toBe(400)
	}
	expect(queries).toEqual([])
})

// a public inspection Topic owned by owner-1, as the Journal's Topic read and the feedback write's lock read it
const INSPECTION_TOPIC_ROW = ["topic-1", "owner-1", "public", null, "inspection"]
const INSPECTION_TOPIC = {
	id: "topic-1",
	ownerId: "owner-1",
	visibility: "public",
	topicKind: "inspection",
	inspectionKind: "performance",
} as const

// the table in the query for the names of private servers that a Topic's findings store
const SERVER_NAMES_QUERY = 'from "inspection_server_names"'

// stub an inspection Topic with one active field note that a rater corrected
function stubFieldNote(fieldNoteText: string): ReturnType<typeof stubConnectionPool> {
	return stubConnectionPool(({ text }) => {
		if (text.startsWith('select "id", "owner_id", "visibility"')) {
			return [INSPECTION_TOPIC_ROW]
		}

		// the field note and its count, and the owner's access
		if (text.includes('"readable_field_notes"')) {
			const fieldNoteRow = [
				"field-note-1",
				toStoredText(fieldNoteText),
				toStoredText("Jobs run through worker/queue.ts."),
				"2026-12-02T00:00:00Z",
				"2026-12-01T00:00:00Z",
				2,
				null,
				null,
			]
			return text.includes("count(") ? [[1]] : [fieldNoteRow]
		}

		// the names that two findings of the Topic store, one for each part of the feed's address
		if (text.includes(SERVER_NAMES_QUERY)) {
			return Object.entries(PRIVATE_FEED.serverNames).map(([serverPlaceholder, serverName]) => [
				serverPlaceholder,
				toStoredText(serverName),
			])
		}
		return text.includes('"budget_override_cents" from "users"') ? [FREE_USER_ACCESS_ROW] : []
	})
}

test("an inspection Topic's Journal is its Binder's field notes, with no rating controls for a visitor", async () => {
	// one active field note about a private feed that a rater corrected, first written by an Inspection whose podcast
	// episode is number 2. the text also names a server that no finding holds
	const npmServerPlaceholder = createServerPlaceholders(1).toServerPlaceholder("private-server", "npm.acme.example")
	const queries = stubFieldNote(
		`Jobs restore from ${PRIVATE_FEED.placeholderAddress} and https://${npmServerPlaceholder}/jobs in worker/jobs.ts.`,
	)

	// read the corrected field note with the feed's real address. a visitor gets no rating controls
	expect(await readTopicMemories({ topicId: "topic-1", userId: null, page: 1 })).toEqual({
		items: [
			{
				id: "field-note-1",
				kind: "correction",
				text: `Jobs restore from ${PRIVATE_FEED.realAddress} and your private package server in worker/jobs.ts.`,
				factDate: null,
				person: null,
				firstScanAt: "2026-12-01T00:00:00.000Z",
				episodeNumber: 2,
				rating: null,
				note: null,
			},
		],
		pageCount: 1,
		canRate: false,
		topicKind: "inspection",
	})

	// Restrict the newest spelling lookup to the placeholders this page mentions.
	const lookup = queries.find(({ text }) => text.includes(SERVER_NAMES_QUERY))
	expect(lookup?.text).toContain("distinct on")
	expect(lookup?.values).toEqual(
		expect.arrayContaining(["topic-1", npmServerPlaceholder, ...Object.keys(PRIVATE_FEED.serverNames)]),
	)
	expect(lookup?.text).toContain('"last_seen_at" desc')

	// only active field notes are read, and no topic memory is
	const fieldNotesQuery = queries.find(({ text }) => text.includes('"readable_field_notes"'))
	expect(fieldNotesQuery?.values).toEqual(expect.arrayContaining(["topic-1", "active"]))
	expect(queries.some(({ text }) => text.includes('from "topic_memories"'))).toBe(false)
})

test("a page of field notes that names no private server reads no server names", async () => {
	const poolQueries = stubFieldNote("Jobs run in worker/jobs.ts.")
	const memoriesPage = await readTopicMemories({ topicId: "topic-1", userId: null, page: 1 })
	expect(memoriesPage?.items).toMatchObject([{ id: "field-note-1", text: "Jobs run in worker/jobs.ts." }])
	expect(poolQueries.some((poolQuery) => poolQuery.text.includes(SERVER_NAMES_QUERY))).toBe(false)
})

test("the owner's thumbs on a field note save to its feedback, and a bare thumbs-down rejects it", async () => {
	// the owner's inspection Topic, with one active field note
	const queries = stubConnectionPool(({ text }) => {
		if (text.includes('from "topics"')) {
			return text.startsWith('select "id", "owner_id", "visibility"')
				? [INSPECTION_TOPIC_ROW]
				: [toTableRow(topics, INSPECTION_TOPIC)]
		}

		// the field note's active row, and the owner's access
		if (text.startsWith('select "id" from "inspection_field_notes"')) {
			return [["field-note-1"]]
		}
		return text.includes('"budget_override_cents" from "users"') ? [["user", "enterprise", null]] : []
	})

	// a thumbs-up with a note, then a thumbs-down with no note
	const app = toUserApp("owner-1")
	for (const body of [{ rating: "up", note: "Right file." }, { rating: "down" }]) {
		const response = await app.request("/topics/topic-1/journal/field-note-1/feedback", toJsonRequest(body, "PUT"))
		expect(response.status).toBe(200)
	}

	// both thumbs save to the field note's feedback, never a topic memory's
	const feedbackWrites = queries.filter(({ text }) => text.startsWith('insert into "inspection_field_note_feedback"'))
	expect(feedbackWrites.map(({ values }) => values.slice(0, 4).map(toPlainSentValue))).toEqual([
		["field-note-1", "owner-1", "up", "Right file."],
		["field-note-1", "owner-1", "down", null],
	])
	expect(queries.some(({ text }) => text.includes('"topic_memory_feedback"'))).toBe(false)

	// only the bare thumbs-down rejects the field note
	const rejections = queries.filter(({ text }) => text.startsWith('update "inspection_field_notes"'))
	expect(rejections).toHaveLength(1)
	expect(rejections[0]?.values).toEqual(expect.arrayContaining(["rejected", "field-note-1"]))
})

test("a field note id that is not active on the Topic is not found and writes nothing", async () => {
	// the owner's inspection Topic, with no active field note of that id
	const queries = stubConnectionPool(({ text }) => {
		if (text.includes('from "topics"')) {
			return text.startsWith('select "id", "owner_id", "visibility"')
				? [INSPECTION_TOPIC_ROW]
				: [toTableRow(topics, INSPECTION_TOPIC)]
		}
		return text.includes('"budget_override_cents" from "users"') ? [["user", "enterprise", null]] : []
	})

	// the owner's thumb on the field note
	const response = await toUserApp("owner-1").request(
		"/topics/topic-1/journal/field-note-9/feedback",
		toJsonRequest({ rating: "down" }, "PUT"),
	)

	// no rating is stored, and no field note changes
	expect(response.status).toBe(404)
	expect(queries.some(({ text }) => text.startsWith("insert"))).toBe(false)
	expect(queries.some(({ text }) => text.startsWith("update"))).toBe(false)
})

test("the owner's cleared thumb deletes their field note feedback and leaves the field note active", async () => {
	// the owner's inspection Topic, with one active field note
	const queries = stubConnectionPool(({ text }) => {
		if (text.includes('from "topics"')) {
			return text.startsWith('select "id", "owner_id", "visibility"')
				? [INSPECTION_TOPIC_ROW]
				: [toTableRow(topics, INSPECTION_TOPIC)]
		}

		// the field note's active row, and the owner's access
		if (text.startsWith('select "id" from "inspection_field_notes"')) {
			return [["field-note-1"]]
		}
		return text.includes('"budget_override_cents" from "users"') ? [["user", "enterprise", null]] : []
	})

	// the owner's thumb on the field note
	const response = await toUserApp("owner-1").request(
		"/topics/topic-1/journal/field-note-1/feedback",
		toJsonRequest({ rating: null }, "PUT"),
	)

	// the owner's row is deleted, and nothing is inserted or rejected
	expect(response.status).toBe(200)
	const deletes = queries.filter(({ text }) => text.startsWith('delete from "inspection_field_note_feedback"'))
	expect(deletes.map(({ values }) => values)).toEqual([["field-note-1", "owner-1"]])
	expect(queries.some(({ text }) => text.startsWith("insert") || text.startsWith("update"))).toBe(false)
})
