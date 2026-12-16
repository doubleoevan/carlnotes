import { expect, test } from "bun:test"
import type { NoteBodySaveResult } from "@carlnotes/contracts/notes"
import { toTestNote } from "@carlnotes/contracts/noteTestFixtures"
import { parseNoteDrafts, toNoteDraftKey } from "@carlnotes/core/lib/noteDrafts"
import { toNoteDraftStore } from "./noteDraftStore"
import { NOTE_DRAFT_CONTEXT, toNoteDraftStorage } from "./noteDraftTestFixtures"

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1))

test("rapid offline edits survive restoration at their original base and are isolated by account", async () => {
	// restore the offline store and open a draft
	const storage = toNoteDraftStorage()
	const store = toNoteDraftStore({ accountId: "alice", storage, canDispatch: () => false })
	await store.restore()
	const controller = store.open(toTestNote(), NOTE_DRAFT_CONTEXT)
	// schedule consecutive saves and inspect the persisted drafts
	controller?.scheduleSave("first")
	controller?.scheduleSave("latest")
	await store.settleStorage()
	expect(parseNoteDrafts(storage.values.get(toNoteDraftKey("alice")) ?? null, "alice")[0]?.draft).toMatchObject({
		html: "latest",
		version: 3,
		revision: 2,
	})
	controller?.retire()

	// restore drafts in a fresh runtime and keep each account's storage separate
	const restored = toNoteDraftStore({ accountId: "alice", storage, canDispatch: () => false })
	const otherAccount = toNoteDraftStore({ accountId: "bob", storage, canDispatch: () => false })
	await Promise.all([restored.restore(), otherAccount.restore()])
	expect(restored.getRecoveredNote("note-1")).toMatchObject({ html: "latest", version: 3 })
	expect(otherAccount.getSnapshot().notes).toEqual([])
})

test("ordered writes coalesce and retirement drains them before deleting the account", async () => {
	// block storage writes until the test releases them
	const storage = toNoteDraftStorage()
	const gate = Promise.withResolvers<void>()
	const originalWrite = storage.setItem
	storage.setItem = async (key, value) => {
		await gate.promise
		await originalWrite(key, value)
	}
	// restore the store and open a note
	const store = toNoteDraftStore({ accountId: "alice", storage, canDispatch: () => false })
	await store.restore()
	const controller = store.open(toTestNote(), NOTE_DRAFT_CONTEXT)
	// queue edits before retirement
	controller?.scheduleSave("one")
	controller?.scheduleSave("two")
	controller?.scheduleSave("three")
	// try another edit during retirement and release the writes
	const retiring = store.retire()
	controller?.scheduleSave("too late")
	gate.resolve()
	await retiring
	// inspect the final writes and store state
	expect(storage.writes).toHaveLength(1)
	expect(storage.values.has(toNoteDraftKey("alice"))).toBe(false)
	expect(store.getSnapshot().notes).toEqual([])
})

test("storage failure retains words and reports that device persistence failed", async () => {
	// prepare storage with a switchable write failure
	const storage = toNoteDraftStorage()
	let shouldFail = true
	const originalWrite = storage.setItem
	storage.setItem = async (key, value) => {
		// simulate a full disk while writes are disabled
		if (shouldFail) {
			throw new Error("disk full")
		}
		await originalWrite(key, value)
	}
	// restore the store and schedule a draft save
	const store = toNoteDraftStore({ accountId: "alice", storage, canDispatch: () => false })
	await store.restore()
	const controller = store.open(toTestNote(), NOTE_DRAFT_CONTEXT)
	controller?.scheduleSave("kept in memory")
	// inspect recovery state after the failed write
	await store.settleStorage()
	expect(store.getSnapshot().hasStorageError).toBe(true)
	expect(store.getRecoveredNote("note-1")?.html).toBe("kept in memory")

	// a later edit retries storage and clears the warning only after acknowledgement
	shouldFail = false
	controller?.scheduleSave("durable now")
	await store.settleStorage()
	expect(store.getSnapshot().hasStorageError).toBe(false)
	expect(parseNoteDrafts(storage.values.get(toNoteDraftKey("alice")) ?? null, "alice")[0]?.draft.html).toBe(
		"durable now",
	)
	controller?.retire()
})

test("an acknowledged older revision cannot erase a newer durable edit", async () => {
	const storage = toNoteDraftStorage()
	const first = Promise.withResolvers<NoteBodySaveResult>()
	const second = Promise.withResolvers<NoteBodySaveResult>()
	const sent: { html: string; version: number }[] = []
	const store = toNoteDraftStore({
		accountId: "alice",
		storage,
		canDispatch: () => true,
		saveBody: async (_id, body) => {
			sent.push(body)
			return sent.length === 1 ? first.promise : second.promise
		},
	})
	// start a draft save
	await store.restore()
	const controller = store.open(toTestNote(), NOTE_DRAFT_CONTEXT)
	controller?.scheduleSave("first")
	controller?.flushSave()
	// edit again before the first save resolves
	controller?.scheduleSave("newest")
	first.resolve({ status: "saved", version: 4 })
	await tick()
	// check that the newer draft stays pending at the acknowledged version
	await store.settleStorage()
	expect(store.getSnapshot().notes[0]?.draft).toMatchObject({ html: "newest", version: 4, hasPendingChanges: true })
	expect(sent).toEqual([
		{ html: "first", version: 3 },
		{ html: "newest", version: 4 },
	])
	second.resolve({ status: "saved", version: 5 })
	await tick()
	await store.settleStorage()
	expect(store.getSnapshot().notes).toEqual([])
	expect(parseNoteDrafts(storage.values.get(toNoteDraftKey("alice")) ?? null, "alice")).toEqual([])
})

test("reconnect shares the open controller and persists a closed-note conflict without rebasing", async () => {
	const storage = toNoteDraftStorage()
	let isOnline = false
	const sent: number[] = []
	const store = toNoteDraftStore({
		accountId: "alice",
		storage,
		canDispatch: () => isOnline,
		readNote: async () => toTestNote({ version: 9, html: "someone else's words" }),
		saveBody: async (_id, body) => {
			sent.push(body.version)
			return { status: "conflict", version: 9, lastEditorUsername: "bob" }
		},
	})
	// open the same note after an offline edit
	await store.restore()
	const controller = store.open(toTestNote(), NOTE_DRAFT_CONTEXT)
	controller?.scheduleSave("my words")
	expect(store.open(toTestNote(), NOTE_DRAFT_CONTEXT)).toBe(controller)
	// retry pending work concurrently after reconnecting
	isOnline = true
	await Promise.all([store.retryPending(), store.retryPending()])
	await tick()
	// inspect the sends and snapshot
	await store.settleStorage()
	expect(sent).toEqual([3])
	expect(store.getSnapshot().notes[0]?.draft).toMatchObject({ html: "my words", version: 3, conflict: { version: 9 } })
	// retry another edit before retiring the controller
	controller?.scheduleSave("more of my words")
	await store.retryPending()
	expect(sent).toEqual([3])
	controller?.retire()
})

test("revoked permission removes forbidden text and fences late controller callbacks", async () => {
	const storage = toNoteDraftStorage()
	let isOnline = false
	const store = toNoteDraftStore({
		accountId: "alice",
		storage,
		canDispatch: () => isOnline,
		readNote: async () => null,
	})
	// schedule an offline edit
	await store.restore()
	const controller = store.open(toTestNote(), NOTE_DRAFT_CONTEXT)
	controller?.scheduleSave("private words")
	// retry online and schedule another save
	isOnline = true
	await store.retryPending()
	controller?.scheduleSave("late words")
	// compare the settled snapshot and persisted drafts
	await store.settleStorage()
	expect(store.getSnapshot().notes).toEqual([])
	expect(store.getSnapshot().unavailableIds.has("note-1")).toBe(true)
	expect(parseNoteDrafts(storage.values.get(toNoteDraftKey("alice")) ?? null, "alice")).toEqual([])
})

test("unknown storage schemas preserve the original bytes and block destructive replacement", async () => {
	// seed storage with an unknown schema
	const storage = toNoteDraftStorage()
	storage.values.set(toNoteDraftKey("alice"), '{"schema":99,"notes":[]}')
	const store = toNoteDraftStore({ accountId: "alice", storage, canDispatch: () => true })
	await store.restore()
	// check the restored state and try to open a note
	expect(store.getSnapshot().hasStorageError).toBe(true)
	expect(store.open(toTestNote(), NOTE_DRAFT_CONTEXT)).toBeNull()
	// flush and verify the original value
	store.flush()
	await store.settleStorage()
	expect(storage.values.get(toNoteDraftKey("alice"))).toBe('{"schema":99,"notes":[]}')
})

test("a clean reopen adopts the server baseline while pending metadata survives subsequent edits", async () => {
	const storage = toNoteDraftStorage()
	const store = toNoteDraftStore({ accountId: "alice", storage, canDispatch: () => false })
	await store.restore()
	const controller = store.open(toTestNote(), NOTE_DRAFT_CONTEXT)
	const reopened = store.open(toTestNote({ html: "saved on web", version: 8 }), NOTE_DRAFT_CONTEXT)
	expect(reopened).toBe(controller)
	expect(reopened?.getDraft()).toMatchObject({ html: "saved on web", version: 8, hasPendingChanges: false })

	// metadata updates must also apply to a later persistence callback from the same controller
	store.updateMetadata("note-1", { name: "Renamed", visibility: "public" })
	reopened?.scheduleSave("new local words")
	await store.settleStorage()
	expect(store.getRecoveredNote("note-1")).toMatchObject({
		name: "Renamed",
		visibility: "public",
		html: "new local words",
		version: 8,
	})
	await store.retire()
})

test("a new session prevents dispatch even before the old controller retires", async () => {
	const storage = toNoteDraftStorage()
	let account = "alice"
	let requests = 0
	const store = toNoteDraftStore({
		accountId: "alice",
		storage,
		canDispatch: () => account === "alice",
		saveBody: async () => {
			requests += 1
			return { status: "saved", version: 4 }
		},
	})
	// queue an edit for the initial account
	await store.restore()
	const controller = store.open(toTestNote(), NOTE_DRAFT_CONTEXT)
	controller?.scheduleSave("last words")
	// switch accounts before flushing
	account = "bob"
	controller?.flushSave()
	await tick()
	// check requests and the local draft
	expect(requests).toBe(0)
	expect(controller?.getDraft().html).toBe("last words")
	// retire the store and inspect storage
	await store.retire()
	expect(storage.values.has(toNoteDraftKey("alice"))).toBe(false)
})

// closing a clean editor must release its body while another mounted editor still owns its controller
test("closed clean controllers are evicted after their last screen releases them", async () => {
	// open the same note twice
	const store = toNoteDraftStore({ accountId: "alice", storage: toNoteDraftStorage(), canDispatch: () => false })
	await store.restore()
	const first = store.open(toTestNote(), NOTE_DRAFT_CONTEXT)
	expect(store.open(toTestNote(), NOTE_DRAFT_CONTEXT)).toBe(first)
	// release the open handles in stages
	store.release("note-1")
	expect(store.open(toTestNote(), NOTE_DRAFT_CONTEXT)).toBe(first)
	store.release("note-1")
	store.release("note-1")
	// reopen the note and compare controllers
	const reopened = store.open(toTestNote({ html: "fresh server text" }), NOTE_DRAFT_CONTEXT)
	expect(reopened).not.toBe(first)
	expect(reopened?.getDraft().html).toBe("fresh server text")
	await store.retire()
})

// a pending controller survives closing and reopening, then leaves memory after its acknowledgement
test("closed pending controllers survive until saving finishes", async () => {
	const save = Promise.withResolvers<NoteBodySaveResult>()
	const store = toNoteDraftStore({
		accountId: "alice",
		storage: toNoteDraftStorage(),
		canDispatch: () => true,
		saveBody: () => save.promise,
	})
	// queue an edit before releasing the note
	await store.restore()
	const first = store.open(toTestNote(), NOTE_DRAFT_CONTEXT)
	first?.scheduleSave("pending words")
	store.release("note-1")
	// reopen the pending controller and finish its save
	expect(store.open(toTestNote(), NOTE_DRAFT_CONTEXT)).toBe(first)
	store.release("note-1")
	save.resolve({ status: "saved", version: 4 })
	await tick()
	// check the snapshot and reopen the clean note
	expect(store.getSnapshot().notes).toEqual([])
	const reopened = store.open(toTestNote({ html: "pending words", version: 4 }), NOTE_DRAFT_CONTEXT)
	expect(reopened).not.toBe(first)
	expect(reopened?.getDraft().html).toBe("pending words")
	await store.retire()
})
