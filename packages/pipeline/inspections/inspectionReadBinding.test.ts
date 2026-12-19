// the read binding tests. a read pinned as incremental that lost its baseline keeps its confirmed mode, and reads the
// selection that its first attempt pinned once
import { afterEach, expect, test } from "bun:test"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toPlainSentValue,
	toSelectionRow,
} from "@carlnotes/db/connectionPoolStub"
import { inspectionSteps } from "@carlnotes/db/schema/inspections"
import {
	hasPinnedReadLostBaseline,
	loadFindingReadInputs,
	pinInspectionRead,
	pinInspectionReadSelection,
} from "./inspectionReadBinding"
import type { InspectionReadPlan } from "./inspectionReadHistory"
import type { PinnedInspectionRow } from "./pinnedInspection"
import { TEST_PINNED_READ } from "./sourceReadTestFixtures"

// put the connection pool back
afterEach(() => {
	restoreConnectionPool()
})

test("an incremental read whose baseline became unusable keeps its confirmed mode, and any other change is rejected", async () => {
	// a pass that was confirmed as an incremental read and the full read that a new replica plans for the pass
	const pinnedIncrementalRead = { readAlias: "inspection-findings", readMode: "incremental" } as PinnedInspectionRow
	const fullReadPlan = { aiModelAlias: "inspection-findings", decision: { mode: "full" as const } }

	// only a pinned incremental read over an unusable baseline lost its baseline
	expect(hasPinnedReadLostBaseline(pinnedIncrementalRead, { isBaselineUnusable: true })).toBe(true)
	expect(hasPinnedReadLostBaseline(pinnedIncrementalRead, { isBaselineUnusable: false })).toBe(false)
	expect(hasPinnedReadLostBaseline({ ...pinnedIncrementalRead, readMode: "full" }, { isBaselineUnusable: true })).toBe(
		false,
	)
	expect(hasPinnedReadLostBaseline({ ...pinnedIncrementalRead, readAlias: null }, { isBaselineUnusable: true })).toBe(
		false,
	)

	// the read that lost its baseline is accepted with a full plan. another model or mode is rejected
	await expect(
		pinInspectionRead(pinnedIncrementalRead, { ...fullReadPlan, isBaselineUnusable: true }),
	).resolves.toBeUndefined()
	await expect(pinInspectionRead(pinnedIncrementalRead, fullReadPlan)).rejects.toThrow("Inspection estimate changed")
	await expect(
		pinInspectionRead(pinnedIncrementalRead, {
			...fullReadPlan,
			aiModelAlias: "another-model",
			isBaselineUnusable: true,
		}),
	).rejects.toThrow("Inspection estimate changed")
})

// the selection of a pinned read's first attempt, and the full plan of an attempt without a baseline
const INCREMENTAL_READ_DECISION = {
	mode: "incremental" as const,
	paths: ["src/orders.ts", "src/routes.ts"],
	excerpts: new Map([["src/routes.ts", "1-40"]]),
}
const LOST_BASELINE_READ_PLAN = {
	decision: { mode: "full" as const, paths: [], excerpts: undefined },
	isBaselineUnusable: true,
} as unknown as InspectionReadPlan

test("the pinned selection is written once and comes back unchanged, and with none pinned the read is interrupted", async () => {
	// the step that the stubbed table holds once the selection is written
	let storedSelection: unknown
	const sentQueries = stubConnectionPool(({ text, values }: SentQuery) => {
		// keep the selection that the insert writes
		if (text.startsWith('insert into "inspection_steps"')) {
			storedSelection = values
				.map(toPlainSentValue)
				.find((sentValue) => typeof sentValue === "object" && sentValue !== null)
		}
		// return the stored selection to a select query on the steps table
		const isStepSelectQuery = text.startsWith("select") && text.includes('from "inspection_steps"')
		return isStepSelectQuery && storedSelection
			? [toSelectionRow({ payload: inspectionSteps.payload }, { payload: storedSelection })]
			: []
	})

	// a read that lost its baseline before any attempt pinned a selection is interrupted on its plan's own inputs
	expect(await loadFindingReadInputs(TEST_PINNED_READ, LOST_BASELINE_READ_PLAN)).toEqual({
		readMode: "full",
		selectedPaths: undefined,
		excerpts: undefined,
		isBaselineLost: true,
		isIncrementalReadInterrupted: true,
	})

	// a full plan pins nothing. an incremental plan pins its paths and excerpts in one step that a retry leaves alone
	await pinInspectionReadSelection(TEST_PINNED_READ, {
		decision: { ...INCREMENTAL_READ_DECISION, mode: "full" },
	} as InspectionReadPlan)
	await pinInspectionReadSelection(TEST_PINNED_READ, {
		decision: INCREMENTAL_READ_DECISION,
	} as unknown as InspectionReadPlan)
	const selectionWriteQueries = sentQueries.filter(({ text }) => text.startsWith('insert into "inspection_steps"'))
	expect(selectionWriteQueries).toHaveLength(1)
	expect(selectionWriteQueries[0]?.text).toContain("on conflict do nothing")
	expect(selectionWriteQueries[0]?.values).toContain("read-selection")

	// the read that lost its baseline then reads the pinned selection in incremental mode
	expect(await loadFindingReadInputs(TEST_PINNED_READ, LOST_BASELINE_READ_PLAN)).toEqual({
		readMode: "incremental",
		selectedPaths: INCREMENTAL_READ_DECISION.paths,
		excerpts: INCREMENTAL_READ_DECISION.excerpts,
		isBaselineLost: true,
		isIncrementalReadInterrupted: false,
	})

	// a read that kept its baseline reads its own plan and reads no step
	const sentQueryCountBeforeKeptRead = sentQueries.length
	const keptBaselineReadPlan = {
		decision: INCREMENTAL_READ_DECISION,
		isBaselineUnusable: false,
	} as unknown as InspectionReadPlan
	expect(await loadFindingReadInputs(TEST_PINNED_READ, keptBaselineReadPlan)).toEqual({
		readMode: "incremental",
		selectedPaths: INCREMENTAL_READ_DECISION.paths,
		excerpts: INCREMENTAL_READ_DECISION.excerpts,
		isBaselineLost: false,
		isIncrementalReadInterrupted: false,
	})
	expect(sentQueries).toHaveLength(sentQueryCountBeforeKeptRead)
})
