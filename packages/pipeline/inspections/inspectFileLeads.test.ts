import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as proxy from "@carlnotes/models/litellmProxy"
import { findInspectionFindings } from "./findInspectionFindings"
import {
	createMemoryCheckpointStore,
	type InspectionCheckpoint,
	type InspectionCheckpointStore,
} from "./inspectionCheckpoint"
import { stubInspectModel, toStubTextTurn, toStubUsage } from "./inspectionModelTestStub"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { type FileRequest, toFileReply, toFileRequest } from "./parallelFileTestFixtures"
import { readSnapshotSource } from "./readAvailableSource"
import { restoreReaderTestSettings, useFixtureBinary } from "./sourceReadTestFixtures"

afterEach(() => {
	mock.restore()
	restoreReaderTestSettings()
})

test("five ended leads in a hundred keep their subject complete, and seven leave it incomplete", async () => {
	for (const [endedLeadCount, coverage, ending] of [
		[5, "read", "finished"],
		[7, "incomplete", "partial"],
	] as const) {
		const { usage, passEnding, requests } = await judgeHundredLeads(endedLeadCount)
		expect(usage).toMatchObject({ dueLeads: 100, unresolvedLeads: endedLeadCount, resolvedLeads: 100 - endedLeadCount })
		expect(usage.bySubject?.databaseQueries?.coverage).toBe(coverage)
		expect(passEnding).toBe(ending)
		// Count every session that ended in one of the files that are judged side by side.
		expect(usage.endedLeadSessions).toEqual({ "other/missingId": endedLeadCount })
		expect(requests.filter(({ kind }) => kind === "session")).toHaveLength(endedLeadCount * 6)
	}
})

test("a restarted pass continues each session at its saved count and starts no ended one again", async () => {
	// Keep the saved state as text, as a stored checkpoint is.
	let savedCheckpoint = ""
	const checkpointStore: InspectionCheckpointStore = {
		read: async () => (savedCheckpoint ? JSON.parse(savedCheckpoint) : null),
		write: async (checkpoint) => {
			savedCheckpoint = JSON.stringify(checkpoint)
		},
	}
	// Stop at the session request after the twentieth, and finish from the saved state.
	const requests: FileRequest[] = []
	const countSessionRequests = (): number => requests.filter(({ kind }) => kind === "session").length
	const stopOnce = (): void => {
		if (countSessionRequests() === 21) {
			throw Error("Restarted")
		}
	}
	// Go on from the saved state after the stop.
	await expect(judgeHundredLeads(7, { checkpointStore, requests, onRequest: stopOnce })).rejects.toThrow("Restarted")
	const { usage } = await judgeHundredLeads(7, { checkpointStore, requests })
	// Expect six answered requests for each of the seven leads, and the stopped one again.
	expect(countSessionRequests()).toBe(43)
	expect(usage.endedLeadSessions).toEqual({ "other/missingId": 7 })
})

test("a pass that the version without limits saved ends every stuck session of its files", async () => {
	// Stop the pass while the first files have an open session.
	let savedCheckpoint = ""
	const checkpointStore: InspectionCheckpointStore = {
		read: async () => (savedCheckpoint ? toOlderCheckpoint(savedCheckpoint) : null),
		write: async (checkpoint) => {
			savedCheckpoint = JSON.stringify(checkpoint)
		},
	}
	const stopAtSecondSessionRequest = ({ kind }: FileRequest): void => {
		if (kind === "session" && savedCheckpoint.includes('"leadSession"')) {
			throw Error("Restarted")
		}
	}
	const onRequest = stopAtSecondSessionRequest
	await expect(judgeHundredLeads(7, { checkpointStore, onRequest })).rejects.toThrow("Restarted")

	// Expect six more answers for each session, and an incomplete subject.
	const { requests, usage, passEnding } = await judgeHundredLeads(7, { checkpointStore })
	expect(requests.filter(({ kind }) => kind === "session")).toHaveLength(42)
	expect(usage.endedLeadSessions).toEqual({ "other/missingId": 7 })
	expect(usage).toMatchObject({ dueLeads: 100, unresolvedLeads: 7, resolvedLeads: 93 })
	expect(passEnding).toBe("partial")
})

// Rewrite the open sessions of a saved pass as the version without limits kept them after hundreds of responses: no
// count, and a correction that names no rule.
function toOlderCheckpoint(savedCheckpoint: string): InspectionCheckpoint {
	const checkpoint: InspectionCheckpoint = JSON.parse(savedCheckpoint)
	const { pass } = checkpoint
	const openSessions = Object.values(pass.openFileJudgments ?? {}).filter(({ leadSession }) => leadSession)
	expect(openSessions.length).toBeGreaterThan(0)
	pass.step += 900
	for (const openSession of openSessions) {
		// Keep only that version's fields and its last message.
		const { identity, evidence } = openSession.leadSession ?? {}
		const correction = { verificationFailure: "invalidDecision", repeated: true, correctionStep: pass.step }
		const leadSession = { identity, evidence, lastFailure: "0".repeat(64), corrected: true }
		const messages = [openSession.messages[0], { role: "user", content: JSON.stringify(correction) }]
		Object.assign(openSession, { leadSession, messages })
	}
	return checkpoint
}

type JudgeOptions = {
	checkpointStore?: InspectionCheckpointStore
	requests?: FileRequest[]
	onRequest?: (request: FileRequest) => void
}

// Read and judge a hundred files with one lead each. The model never decides on the leads of the first files and rejects
// every other lead.
async function judgeHundredLeads(
	undecidedLeadCount: number,
	{ checkpointStore = createMemoryCheckpointStore(), requests = [], onRequest = () => {} }: JudgeOptions = {},
): Promise<Awaited<ReturnType<typeof findInspectionFindings>> & { requests: FileRequest[] }> {
	useFixtureBinary()
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-fable-5-2")
	stubInspectModel(async (body) => {
		const request = toFileRequest(structuredClone(body))
		requests.push(request)
		onRequest(request)
		// Answer the reads of the files as their fixtures do.
		const { kind, file } = request
		if (kind === "other" || kind === "fileRead") {
			return { ...toStubTextTurn(String(toFileReply(request))), usage: toStubUsage() }
		}
		const lines = [{ path: `src/${file}.ts`, line: 1 }]
		const isUndecided = Number(file.replace("orders", "")) <= undecidedLeadCount
		return toStubTextTurn(JSON.stringify(isUndecided ? [] : [{ id: 0, reason: "The list has a fixed size", lines }]))
	})

	// Give each file one query in a loop.
	const orderNames = Array.from({ length: 100 }, (_, i) => `orders${i + 1}`)
	const snapshotFiles = new Map(
		orderNames.map((name) => [`src/${name}.ts`, `export const ${name} = list.map((order) => db.query(order))`]),
	)
	const pass = await findInspectionFindings({
		useFileNotes: true,
		fixturePair: { notes: new Map() },
		inspectionKind: "performance",
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		sourceRead: await readSnapshotSource({ snapshotFiles, inspectionKind: "performance" }),
		treeEntries: [...snapshotFiles].map(([path, text]) => ({ path, size: text.length })),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 53000,
		checkpointStore,
	})
	return { ...pass, requests }
}
