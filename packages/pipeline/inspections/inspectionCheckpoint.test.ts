// a stored checkpoint is encrypted in object storage and reads back as it was written, a checkpoint stored before
// checkpoints were encrypted still reads, and a checkpoint that names no Inspection reads as absent
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import {
	createStoredCheckpointStore,
	type InspectionCheckpoint,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import * as inspectionCost from "./inspectionCost"
import { toTestCheckpointStore } from "./repositoryReaderTestFixtures"

// one Topic's checkpoint at one commit, and a checkpoint whose pass holds a repository's text
const CHECKPOINT_OPTIONS = {
	topicId: "topic-1",
	commitSha: "abc123",
	modulePaths: null,
	charge: { inspectionId: "inspection-1", billedUserId: "owner-1", reservedCents: 500 },
}
const CHECKPOINT: InspectionCheckpoint = {
	pass: {
		...toFreshInspectionFindingPass(2),
		messages: [{ role: "user", content: "export function listOrders() {}" }],
	},
	architecture: null,
	rechecks: null,
}

// the objects stored by key, in memory
let storedObjects: Map<string, Uint8Array>
beforeEach(() => {
	storedObjects = new Map()
	spyOn(store, "attachmentExists").mockImplementation(async (key) => storedObjects.has(key))
	spyOn(store, "getAttachmentBytes").mockImplementation(async (key) => storedObjects.get(key) ?? new Uint8Array())
	spyOn(store, "uploadAttachment").mockImplementation(async (key, bytes) => {
		storedObjects.set(key, bytes)
	})

	// no charge, and no row write
	spyOn(inspectionCost, "chargeInspection").mockResolvedValue(undefined)
	stubConnectionPool()
})

// put the connection pool and every spy back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("a written checkpoint is stored encrypted and reads back as it was written", async () => {
	// the write stores one object under the Topic's key, with the marker and none of the repository's text
	const checkpointStore = createStoredCheckpointStore(CHECKPOINT_OPTIONS)
	await checkpointStore.write(CHECKPOINT, 0.1)
	const [[checkpointKey, storedBytes] = ["", new Uint8Array()]] = storedObjects
	expect(checkpointKey.startsWith("inspections/checkpoints/topic-1/abc123/")).toBe(true)
	expect(Buffer.from(storedBytes).subarray(0, "enc2:".length).toString()).toBe("enc2:")
	expect(Buffer.from(storedBytes).includes(Buffer.from("listOrders"))).toBe(false)

	// the read returns the checkpoint
	expect(await checkpointStore.read()).toEqual({ ...CHECKPOINT, inspectionId: "inspection-1" })
	const fresh = createStoredCheckpointStore({
		...CHECKPOINT_OPTIONS,
		charge: { ...CHECKPOINT_OPTIONS.charge, inspectionId: "second" },
	})
	expect(await fresh.read()).toBeNull()
})

test("a checkpoint stored before checkpoints were encrypted reads as it is", async () => {
	// the checkpoint written, then stored again as its plain json
	const checkpointStore = createStoredCheckpointStore(CHECKPOINT_OPTIONS)
	await checkpointStore.write(CHECKPOINT, 0.1)
	const [checkpointKey = ""] = storedObjects.keys()
	const plainCheckpoint = { ...CHECKPOINT, inspectionId: "inspection-1" }
	storedObjects.set(checkpointKey, new TextEncoder().encode(JSON.stringify(plainCheckpoint)))
	expect(await checkpointStore.read()).toEqual(plainCheckpoint)
})

test("a checkpoint that names no Inspection reads as absent, so a new Inspection reads the repository", async () => {
	// a checkpoint of the same commit whose pass ended, stored with no Inspection id
	const checkpointStore = createStoredCheckpointStore(CHECKPOINT_OPTIONS)
	await checkpointStore.write(CHECKPOINT, 0.1)
	const [checkpointKey = ""] = storedObjects.keys()
	const endedPass = { ...CHECKPOINT.pass, ending: { status: "finished" as const, riskPlaces: [] } }
	const legacyCheckpoint = { ...CHECKPOINT, pass: endedPass }
	storedObjects.set(checkpointKey, new TextEncoder().encode(JSON.stringify(legacyCheckpoint)))

	// the read finds no checkpoint to resume
	expect(await checkpointStore.read()).toBeNull()
})

test("a paid five-subject pass stays partial for downstream retries of the same Inspection", async () => {
	// A detached in-progress pass has no compatible session index.
	const previous = createStoredCheckpointStore(CHECKPOINT_OPTIONS)
	const current = createStoredCheckpointStore({ ...CHECKPOINT_OPTIONS, inspectionKind: "performance" })
	await previous.write(CHECKPOINT, 0)
	expect(await current.read()).toBeNull()

	// A completed pass preserves the paid work while withholding grades for the added subjects.
	const pass = { ...CHECKPOINT.pass, ending: { status: "finished" as const, riskPlaces: [] } }
	const completed = await (await toTestCheckpointStore({ pass })).read()
	if (!completed) {
		throw new Error("Missing fixture checkpoint")
	}
	// resume the saved pass
	await previous.write(completed, 0)
	const resumed = await current.read()
	// check the restored checkpoint fields
	expect(resumed?.pass.ending?.status).toBe("partial")
	expect(resumed?.pass.unfinishedSubjects).toEqual(["aiCalls", "capacityAndDeploys"])
	expect(resumed?.pass.nonce).toBe(pass.nonce)

	// A new Inspection of the same commit starts fresh.
	const fresh = createStoredCheckpointStore({
		...CHECKPOINT_OPTIONS,
		inspectionKind: "performance",
		charge: { ...CHECKPOINT_OPTIONS.charge, inspectionId: "other" },
	})
	expect(await fresh.read()).toBeNull()
	await current.write(completed, 0)
	expect((await current.read())?.pass.ending?.status).toBe("finished")
})
