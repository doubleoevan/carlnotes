// the estimates that the scheduled sweep makes in its own process: the source reader gets smaller limits than on the
// inspections worker, the sweep makes one estimate at a time, and a quote includes the checks left undone
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionEstimates from "@carlnotes/db/inspectionEstimates"
import * as notes from "@carlnotes/db/inspectionFileNotes"
import { NEXT_COMMIT_FILES, stubPreviewedRepository, toLastRead } from "./inspectionReadPlanTestFixtures"
import { previewInspectionRead, previewInspectionReadHere } from "./inspectionReadPreview"
import * as inspectionSnapshot from "./inspectionSnapshot"
import * as inspectionSourceReader from "./inspectionSourceReader"
import { restoreReaderTestSettings, useFixtureBinary } from "./sourceReadTestFixtures"

// put the connection pool, the spies and the reader settings back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
	restoreReaderTestSettings()
})

test("the sweep gives the source reader smaller limits than the inspections worker does", async () => {
	useFixtureBinary()
	stubPreviewedRepository(toLastRead(), NEXT_COMMIT_FILES)
	const sourceReads = spyOn(inspectionSourceReader, "readInspectionSource")

	// the sweep reads a small selection itself, within 45 seconds and 512 MiB
	const sweepQuote = await previewInspectionRead("topic-1", null, { ownerFull: false })
	expect(sweepQuote).toMatchObject({ mode: "incremental", topicId: "topic-1" })
	expect(sourceReads.mock.calls.at(-1)?.[0]).toMatchObject({ timeLimitMs: 45_000, memoryLimitBytes: 536_870_912 })

	// the worker quotes the same read with the source reader's own limits
	const workerInput = { topicId: "topic-1", userId: null, ownerFull: false, includeFullInspection: false }
	expect((await previewInspectionReadHere(workerInput))?.quote).toEqual(sweepQuote as NonNullable<typeof sweepQuote>)
	expect(sourceReads.mock.calls.at(-1)?.[0]).toMatchObject({ timeLimitMs: undefined, memoryLimitBytes: undefined })
})

test("only a full read starts note reuse on a Topic with an ordinary baseline", async () => {
	useFixtureBinary()
	const lastRead = toLastRead()
	stubPreviewedRepository(lastRead, NEXT_COMMIT_FILES)
	const previewNotes = spyOn(notes, "previewFileNotes").mockResolvedValue(new Map())
	const request = { topicId: "topic-1", userId: "owner-1", ownerFull: false, includeFullInspection: false }

	// Leave the existing incremental selection and price alone.
	const preview = await previewInspectionReadHere(request)
	expect(preview?.quote.mode).toBe("incremental")
	expect(previewNotes).not.toHaveBeenCalled()

	// Price the optional full read separately without changing the incremental estimate.
	const both = await previewInspectionReadHere({ ...request, includeFullInspection: true })
	expect(both?.quote).toEqual(preview?.quote)
	expect(both?.fullInspection?.mode).toBe("full")
	expect(previewNotes).toHaveBeenCalledTimes(1)

	// Reuse the cache on an incremental selection after the first full read writes notes.
	stubPreviewedRepository({ ...lastRead, fileNoteVersion: 1, leadDecisions: {} }, NEXT_COMMIT_FILES)
	const nextPreview = spyOn(notes, "previewFileNotes").mockResolvedValue(new Map())
	const incremental = await previewInspectionReadHere(request)
	expect(incremental?.quote.mode).toBe("incremental")
	expect(nextPreview).toHaveBeenCalled()
})

test("a quote includes the checks that the last Inspection left undone, and reserves them", async () => {
	useFixtureBinary()
	stubPreviewedRepository(toLastRead(), NEXT_COMMIT_FILES)
	const request = { topicId: "topic-1", userId: null, ownerFull: false, includeFullInspection: false }
	const countUnchecked = spyOn(inspectionEstimates, "countUncheckedInspectionFindings").mockResolvedValue(0)
	const checkedQuotes = await previewInspectionReadHere(request)
	countUnchecked.mockResolvedValue(94)
	const uncheckedQuotes = await previewInspectionReadHere(request)

	// a recheck and a second check of each cost 9 cents, and the reservation holds twice the estimate
	const { estimateCents = 0, platformHoldCents = 0 } = checkedQuotes?.quote ?? {}
	expect(uncheckedQuotes?.quote.mode).toBe("incremental")
	expect(uncheckedQuotes?.quote.estimateCents).toBe(estimateCents + 846)
	expect(uncheckedQuotes?.quote.platformHoldCents).toBe(platformHoldCents + 2 * 846)
})

test("the sweep makes one estimate at a time", async () => {
	useFixtureBinary()
	stubPreviewedRepository(toLastRead(), NEXT_COMMIT_FILES)

	// note when an estimate takes its snapshot and when its source is read
	const estimateSteps: string[] = []
	spyOn(inspectionSnapshot, "readInspectionSnapshot").mockImplementation(async () => {
		estimateSteps.push("snapshot")
		return NEXT_COMMIT_FILES
	})

	// call the source reader through its spy
	const { readInspectionSource } = inspectionSourceReader
	spyOn(inspectionSourceReader, "readInspectionSource").mockImplementation(async (readerOptions) => {
		const sourceRead = await readInspectionSource(readerOptions)
		estimateSteps.push("source")
		return sourceRead
	})

	// ask for three estimates at once
	const sweepQuotes = await Promise.all(
		Array.from({ length: 3 }, () => previewInspectionRead("topic-1", null, { ownerFull: false })),
	)
	expect(sweepQuotes.every(Boolean)).toBe(true)
	expect(estimateSteps).toEqual(["snapshot", "source", "snapshot", "source", "snapshot", "source"])
})
