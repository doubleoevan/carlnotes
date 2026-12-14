// chat room clear tests: a member who is not a leader gets a 404 with nothing deleted, and a leader's clear deletes the
// rows first and returns before the shared files' objects are deleted

import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import { Hono } from "hono"
import * as authorization from "../authorization"
import type { AppEnv } from "../currentUser"
import * as members from "../team/members"
import { toSignedInApp } from "../testSession"
import * as roomAccess from "./roomAccess"
import * as roomAttachments from "./roomAttachments"
import { clearChatRoom } from "./roomDeletes"

// the shared files' keys that the clear deletes
const OBJECT_KEYS = ["teams/team-1/room-attachments/a1/notes.pdf", "teams/team-1/room-attachments/a2/photo.png"]

// team-1's chat room, the shared files' keys, a stubbed object delete, and each query sent
let sentQueries: SentQuery[]
let deleteStoredObjectsSpy: ReturnType<typeof spyOn<typeof store, "deleteStoredObjects">>
beforeEach(() => {
	sentQueries = stubConnectionPool()
	spyOn(roomAccess, "loadChatRoom").mockResolvedValue({ topic: null, teamId: "team-1" })
	spyOn(roomAttachments, "deleteChatRoomAttachmentRows").mockResolvedValue(OBJECT_KEYS)
	deleteStoredObjectsSpy = spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
})

// put the connection pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// clear team-1's own chat room as user-1, and return the response's status
async function clearTeamChatRoom(): Promise<number> {
	const app = toSignedInApp(
		new Hono<AppEnv>().delete("/teams/team-1/room/messages", (context) => clearChatRoom(context, null, "team-1")),
		"user-1",
	)
	const clearResponse = await app.request("/teams/team-1/room/messages", { method: "DELETE" })
	return clearResponse.status
}

test("a member who is neither a leader nor an admin gets a 404 and nothing is deleted", async () => {
	// a member who is not an admin
	spyOn(members, "toTeamRole").mockResolvedValue("member")
	spyOn(authorization, "loadUserAccess").mockResolvedValue({ isAdmin: false } as never)

	// the clear is rejected before any row or object is deleted
	expect(await clearTeamChatRoom()).toBe(404)
	expect(sentQueries.some(({ text }) => text.startsWith("delete"))).toBe(false)
	expect(deleteStoredObjectsSpy).not.toHaveBeenCalled()
})

test("a leader's clear deletes the rows, then returns before the objects are deleted", async () => {
	// a leader, and object deletes that never finish
	spyOn(members, "toTeamRole").mockResolvedValue("leader")
	deleteStoredObjectsSpy.mockReturnValue(new Promise<void>(() => {}))

	// the clear returns, with the chat messages and the summary deleted and the objects' delete started
	expect(await clearTeamChatRoom()).toBe(200)
	expect(sentQueries.filter(({ text }) => text.startsWith("delete")).map(({ text }) => text.split(" ")[2])).toEqual([
		'"room_messages"',
		'"room_summaries"',
	])
	expect(deleteStoredObjectsSpy.mock.calls).toEqual([[OBJECT_KEYS]])
})
