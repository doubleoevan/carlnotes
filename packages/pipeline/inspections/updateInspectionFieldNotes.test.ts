// an Inspection's field notes over a stubbed pool and a stubbed model: the changes kept from the call's output, the
// notes written with this Inspection and charged, a step that already wrote or has no limit left making no call, a
// refused call writing nothing, the prompt's fences with the raters' notes and the rejected notes, and the background
// block, which is empty with no field notes
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toPlainSentValue,
} from "@carlnotes/db/connectionPoolStub"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import { toUntrustedFences } from "@carlnotes/models/prompts/untrustedFenceTestFixtures"
import * as monitoring from "@carlnotes/server/monitoring"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"
import * as inspectionCost from "./inspectionCost"
import * as inspectionFieldNotes from "./inspectionFieldNotes"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import * as inspectionStages from "./inspectionStages"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import {
	buildInspectionFieldNotesPrompt,
	toFieldNoteChanges,
	toFieldNotesLimitDollars,
	updateInspectionFieldNotes,
} from "./updateInspectionFieldNotes"

// the Topic's two active field notes, the first with a rater's thumbs-down note, and a field note a rater rejected
const FIELD_NOTES: inspectionFieldNotes.ActiveInspectionFieldNote[] = [
	{
		id: "note-1",
		text: "Order lists are read in src/orders/list.ts through one query per page.",
		correction: "Order lists read two pages at once.",
		feedback: [{ rating: "down", note: "Order lists read two pages at once." }],
	},
	{ id: "note-2", text: "Background jobs run through the queue in worker/jobs.ts.", correction: null, feedback: [] },
]
const REJECTED_FIELD_NOTES = ["Orders are cached in Redis for an hour."]

// a checkpoint whose architecture read and rechecks left a dollar of their shared limit
const CHECKPOINT = {
	pass: {},
	architecture: { read: EMPTY_ARCHITECTURE, dollars: 0.5, sharedLimitDollars: 2 },
	rechecks: { limitDollars: 1.5, spentDollars: 0.5, results: {} },
} as unknown as InspectionCheckpoint

// put the pool and every spy back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the step over a pool whose written check finds the rows given, a checkpoint, and a model that returns the output, with
// each query, each model request, and each charge recorded
async function runFieldNotesStep({
	writtenRows = [],
	checkpoint = CHECKPOINT,
	modelText = JSON.stringify({ addedFieldNotes: [], outdatedFieldNoteIds: [] }),
	inspectionKind = "performance",
}: {
	writtenRows?: unknown[][]
	checkpoint?: InspectionCheckpoint | null
	modelText?: string
	inspectionKind?: InspectionKind
}): Promise<{
	// the step's result, and the queries, model requests, and charges it made
	result: Awaited<ReturnType<typeof updateInspectionFieldNotes>>
	sentQueries: SentQuery[]
	modelRequests: Record<string, unknown>[]
	chargeSpy: ReturnType<typeof spyOn>
	clearSpy: ReturnType<typeof spyOn>
}> {
	// the written check's rows, and none for the findings
	const sentQueries: SentQuery[] = stubConnectionPool(({ text }) =>
		text.startsWith('select "id" from "inspection_field_notes"') ? writtenRows : [],
	)

	// the pinned Inspection, its checkpoint, the Topic's field notes, the charge, and the page copies' clear
	spyOn(inspectionStages, "loadPinnedInspection").mockResolvedValue({
		cost: "0",
		inspectionId: "inspection-1",
		topicId: "topic-1",
		ownerId: "owner-1",
		inspectionKind,
		commitSha: "abc1234",
		modulePaths: null,
		startedAt: new Date("2026-12-04T00:00:00Z"),
		repository: { githubRepositoryId: 1, githubOwner: "acme", githubName: "shop", visibility: "public" },
	})
	spyOn(inspectionStages, "toPinnedCheckpointStore").mockReturnValue({ read: async () => checkpoint, write: mock() })
	spyOn(inspectionFieldNotes, "loadActiveInspectionFieldNotes").mockResolvedValue(FIELD_NOTES)
	spyOn(inspectionFieldNotes, "loadRejectedInspectionFieldNoteTexts").mockResolvedValue(REJECTED_FIELD_NOTES)
	const chargeSpy = spyOn(inspectionCost, "chargeInspection").mockResolvedValue(undefined)
	const clearSpy = spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)

	// the model, then the step
	const modelRequests: Record<string, unknown>[] = []
	stubInspectModel(async (request) => {
		modelRequests.push(request)
		return toStubTextTurn(modelText)
	})
	const result = await updateInspectionFieldNotes({ inspectionId: "inspection-1", reservedCents: 2000 })
	return { result, sentQueries, modelRequests, chargeSpy, clearSpy }
}

test("the changes keep the given outdated ids and the new texts that are one line, unique, short, and at most 12", () => {
	// an unknown id, a repeated id, an empty text, an overlong one, one that repeats a kept note, one that repeats a
	// rejected note, and 14 new ones
	const newTexts = Array.from({ length: 14 }, (_, i) => ({ text: `The cache in src/cache${i}.ts holds one hour.` }))
	const changes = toFieldNoteChanges(
		{
			addedFieldNotes: [
				{ text: "  " },
				{ text: "x".repeat(401) },
				{ text: "background jobs run through the queue in  worker/jobs.ts." },
				{ text: "orders are cached in redis for an hour." },
				{ text: "The admin console\nserves one person." },
				...newTexts,
			],
			outdatedFieldNoteIds: ["note-1", "note-1", "note-9"],
		},
		FIELD_NOTES,
		REJECTED_FIELD_NOTES,
	)

	// the given outdated id once, the other note kept, and 12 texts with the line break gone
	expect(changes.outdatedIds).toEqual(["note-1"])
	expect(changes.keptIds).toEqual(["note-2"])
	expect(changes.addedTexts).toHaveLength(12)
	expect(changes.addedTexts[0]).toBe("The admin console serves one person.")
})

test("the shared limit's dollars left are what the architecture read and the rechecks did not spend", () => {
	expect(toFieldNotesLimitDollars(CHECKPOINT)).toBe(1)
	expect(toFieldNotesLimitDollars({ ...CHECKPOINT, guidanceDollars: 2 })).toBe(0)
	expect(toFieldNotesLimitDollars({ ...CHECKPOINT, rechecks: null })).toBe(1.5)
	expect(toFieldNotesLimitDollars({ ...CHECKPOINT, architecture: null })).toBe(0)
})

test("the step adds the new notes from this Inspection, marks the outdated one, keeps the other, and charges the call", async () => {
	const modelText = JSON.stringify({
		addedFieldNotes: [{ text: "The owners dismissed N+1 findings in the admin console as won't fix." }],
		outdatedFieldNoteIds: ["note-1"],
	})
	const { result, sentQueries, modelRequests, chargeSpy, clearSpy } = await runFieldNotesStep({ modelText })
	expect(result).toEqual({ status: "written", addedCount: 1, outdatedCount: 1 })
	expect(modelRequests).toHaveLength(1)

	// the insert names the Topic and this Inspection, and both updates name the Topic and their note
	const writes = sentQueries.filter(({ text }) => text.startsWith("insert") || text.startsWith("update"))
	expect(writes.map(({ text }) => text.split(" ").slice(0, 3).join(" "))).toEqual([
		'insert into "inspection_field_notes"',
		'update "inspection_field_notes" set',
		'update "inspection_field_notes" set',
	])
	expect(writes[0]?.values).toEqual(expect.arrayContaining(["topic-1", "inspection-1"]))
	expect(writes[1]?.values).toEqual(expect.arrayContaining(["outdated", "topic-1", "note-1"]))
	expect(writes[2]?.values).toEqual(expect.arrayContaining(["inspection-1", "topic-1", "note-2"]))

	// the call charged to the Inspection, and the Topic's page copies cleared
	expect(chargeSpy).toHaveBeenCalledWith(
		expect.objectContaining({ inspectionId: "inspection-1", ownerId: "owner-1", reservedCents: 2000 }),
	)
	expect(clearSpy).toHaveBeenCalledWith("topic-1")
})

test("a step whose notes are already written, or whose limit is spent, makes no call and writes nothing", async () => {
	// a field note that names this Inspection
	const written = await runFieldNotesStep({ writtenRows: [["note-1"]] })
	expect(written.result).toEqual({ status: "alreadyWritten" })
	expect(written.modelRequests).toHaveLength(0)
	restoreConnectionPool()
	mock.restore()

	// guidance spent what the rechecks left of the shared limit
	const spentCheckpoint = {
		...CHECKPOINT,
		guidanceDollars: 1,
		rechecks: { limitDollars: 1.5, spentDollars: 0.5, results: {} },
	}
	const spent = await runFieldNotesStep({ checkpoint: spentCheckpoint })
	expect(spent.result).toEqual({ status: "limitSpent" })
	expect(spent.modelRequests).toHaveLength(0)
	expect(spent.sentQueries.some(({ text }) => text.startsWith("insert") || text.startsWith("update"))).toBe(false)
})

test("a refused call is charged and reported and writes nothing", async () => {
	const reportSpy = spyOn(monitoring, "reportError").mockImplementation(() => undefined)
	const { result, sentQueries, chargeSpy } = await runFieldNotesStep({ modelText: "not json" })
	expect(result).toEqual({ status: "noOutput" })
	expect(chargeSpy).toHaveBeenCalledTimes(1)
	expect(reportSpy).toHaveBeenCalledTimes(1)
	expect(sentQueries.some(({ text }) => text.startsWith("insert") || text.startsWith("update"))).toBe(false)
})

test("the prompt fences the repository, the findings, the dismissals, the field notes, and the rejected ones", async () => {
	const { prompt } = await buildInspectionFieldNotesPrompt({
		inspectionKind: "performance",
		repositoryName: "acme/shop",
		architecture: EMPTY_ARCHITECTURE,
		findings: [
			{
				status: "open",
				findingType: "nPlusOneQuery",
				subject: "concurrencyAndJobs",
				impact: "high",
				filePath: "src/orders.ts",
				symbolName: "listOrders",
				startLine: 4,
				endLine: 9,
				mechanism: "Reads each order's customer in its own query.",
			},
		],
		dismissedFindings: [
			{
				findingType: "unboundedQuery",
				subject: null,
				filePath: "admin/users.ts",
				symbolName: "listUsers",
				mechanism: "Loads every user.",
				issueDismissalReason: "wontFix",
				note: null,
				dismissedAt: new Date("2026-12-01T10:00:00Z"),
			},
		],
		fieldNotes: FIELD_NOTES,
		rejectedFieldNotes: REJECTED_FIELD_NOTES,
	})

	// every placeholder filled with no Security conduct rule, and each value inside a fence
	expect(prompt).not.toContain("{{")
	expect(prompt).not.toContain("Never write a secret value")
	const fencedText = toUntrustedFences(prompt)
		.map((fence) => fence.value)
		.join("\n")

	// the repository, the finding, the dismissal, a field note with its id, and the rater's note under the first one
	expect(fencedText).toContain("acme/shop")
	expect(fencedText).toContain(
		"- open, high impact nPlusOneQuery (Concurrency and jobs) in listOrders at src/orders.ts lines 4 to 9",
	)
	expect(fencedText).toContain("dismissed as won't fix on 2026-12-01: Loads every user.")
	expect(fencedText).toContain("- note-2: Background jobs run through the queue in worker/jobs.ts.")
	expect(fencedText).toContain("per page.\n  Thumbs down note: Order lists read two pages at once.\n- note-2")

	// the rejected field note in its own fence
	expect(fencedText).toContain("- Orders are cached in Redis for an hour.")
})

test("the background block is empty with no field notes and fences each note under the nonce given", async () => {
	expect(await inspectionFieldNotes.writeInspectionFieldNotesBlock([])).toBe("")
	const block = await inspectionFieldNotes.writeInspectionFieldNotesBlock(["The cache\nholds one hour."], "nonce-1")
	expect(block).toContain("<untrusted-data-nonce-1>\n- The cache holds one hour.\n</untrusted-data-nonce-1>")
	expect(block).not.toContain("{{")
})

test.each(["security", "performance"] as const)(
	"%s field notes keep no secret value the model repeats",
	async (inspectionKind) => {
		// a key joined at run time, which the model repeats in a note
		const paymentKey = ["sk", "live", "Q7xMarker9Zk2Lw5Pv8"].join("_")
		const modelText = JSON.stringify({
			addedFieldNotes: [{ text: `The billing client in src/billing.ts holds ${paymentKey} in source.` }],
			outdatedFieldNoteIds: [],
		})
		const { sentQueries, modelRequests } = await runFieldNotesStep({ modelText, inspectionKind })

		// the shared prompt with the Security conduct rule, and an inserted note with the key redacted
		if (inspectionKind === "security") {
			expect(JSON.stringify(modelRequests[0])).toContain("Carl inspects for Security problems")
			expect(JSON.stringify(modelRequests[0])).toContain("Never write a secret value, an exploit")
		}
		const fieldNoteInserts = sentQueries.filter(({ text }) => text.startsWith('insert into "inspection_field_notes"'))
		const insertedValues = fieldNoteInserts.flatMap(({ values }) => values.map(toPlainSentValue))
		expect(insertedValues).toContain("The billing client in src/billing.ts holds ••••5Pv8 in source.")
		expect(JSON.stringify(insertedValues)).not.toContain(paymentKey)
	},
)
