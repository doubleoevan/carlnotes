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
	decision: { mode: "full" as const, reasons: ["baseline"], paths: [], excerpts: undefined },
	isBaselineUnusable: true,
} as unknown as InspectionReadPlan

test("the pinned selection is written once and comes back unchanged, and with none pinned the full read continues", async () => {
	// the step that the stubbed table holds once the selection is written
	let storedSelection: unknown
	const sentQueries = stubConnectionPool(({ text, values }: SentQuery) => {
		// Simulate a running incremental read in both lock scenarios.
		if (text.includes('from "inspections"') && text.includes("for update")) {
			return [["read-1"]]
		}
		// keep the selection that the insert writes
		if (text.startsWith('insert into "inspection_steps"')) {
			storedSelection = values
				.map(toPlainSentValue)
				.find((sentValue) => typeof sentValue === "object" && sentValue !== null)
		}
		// Confirm the full plan before the first finding step.
		if (text.startsWith('update "inspections"')) {
			expect(values).toContain("full")
			expect(JSON.stringify(values)).toContain("baseline")
			return [["read-1"]]
		}
		// return the stored selection to a select query on the steps table
		const isStepSelectQuery = text.startsWith("select") && text.includes('from "inspection_steps"')
		return isStepSelectQuery && storedSelection
			? [toSelectionRow({ payload: inspectionSteps.payload }, { payload: storedSelection })]
			: []
	})

	// a read that lost its baseline before any attempt pinned a selection continues on the new full plan
	expect(await loadFindingReadInputs(TEST_PINNED_READ, LOST_BASELINE_READ_PLAN)).toEqual({
		readMode: "full",
		selectedPaths: undefined,
		excerpts: undefined,
		isBaselineLost: false,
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
	})
	expect(sentQueries).toHaveLength(sentQueryCountBeforeKeptRead)
})

// a degraded attempt's own plan, whose map with no imports selected fewer neighbors
const DEGRADED_READ_PLAN = {
	aiModelAlias: "inspection-findings",
	decision: { mode: "incremental" as const, paths: ["src/orders.ts"], excerpts: undefined },
	isBaselineUnusable: false,
	readerFailure: new Error("Source reader cannot run"),
} as unknown as InspectionReadPlan

test("a degraded read keeps its baseline, its Inspection's pinned mode and the selection that an earlier attempt pinned", async () => {
	// a read pinned as full accepts the degraded plan's other mode and reads every file
	const pinnedFullRead = { ...TEST_PINNED_READ, readMode: "full" } as PinnedInspectionRow
	await expect(pinInspectionRead(pinnedFullRead, DEGRADED_READ_PLAN)).resolves.toBeUndefined()
	await pinInspectionReadSelection(pinnedFullRead, DEGRADED_READ_PLAN)
	await expect(pinInspectionRead(pinnedFullRead, { ...DEGRADED_READ_PLAN, readerFailure: undefined })).rejects.toThrow(
		"Inspection estimate changed",
	)
	expect(await loadFindingReadInputs(pinnedFullRead, DEGRADED_READ_PLAN)).toEqual({
		readMode: "full",
		selectedPaths: undefined,
		excerpts: undefined,
		isBaselineLost: false,
	})

	// a first attempt with nothing pinned reads its own plan
	let storedSelection: unknown
	stubConnectionPool(({ text }: SentQuery) =>
		text.startsWith("select") && text.includes('from "inspection_steps"') && storedSelection
			? [toSelectionRow({ payload: inspectionSteps.payload }, { payload: storedSelection })]
			: [],
	)
	expect(await loadFindingReadInputs(TEST_PINNED_READ, DEGRADED_READ_PLAN)).toEqual({
		readMode: "incremental",
		selectedPaths: ["src/orders.ts"],
		excerpts: undefined,
		isBaselineLost: false,
	})

	// a later attempt reads the selection that the healthy attempt pinned, with no baseline gap
	storedSelection = { paths: INCREMENTAL_READ_DECISION.paths, excerpts: [...INCREMENTAL_READ_DECISION.excerpts] }
	expect(await loadFindingReadInputs(TEST_PINNED_READ, DEGRADED_READ_PLAN)).toEqual({
		readMode: "incremental",
		selectedPaths: INCREMENTAL_READ_DECISION.paths,
		excerpts: INCREMENTAL_READ_DECISION.excerpts,
		isBaselineLost: false,
	})

	// a healthy attempt after a degraded one reads its own plan against the same baseline
	const healthyReadPlan = {
		...DEGRADED_READ_PLAN,
		decision: INCREMENTAL_READ_DECISION,
		readerFailure: undefined,
	} as unknown as InspectionReadPlan
	await expect(pinInspectionRead(TEST_PINNED_READ, healthyReadPlan)).resolves.toBeUndefined()
	expect(await loadFindingReadInputs(TEST_PINNED_READ, healthyReadPlan)).toEqual({
		readMode: "incremental",
		selectedPaths: INCREMENTAL_READ_DECISION.paths,
		excerpts: INCREMENTAL_READ_DECISION.excerpts,
		isBaselineLost: false,
	})

	// a degraded read that also lost its baseline reads the pinned selection with a baseline gap
	const degradedReadPlanWithoutBaseline = { ...DEGRADED_READ_PLAN, isBaselineUnusable: true }
	expect(await loadFindingReadInputs(TEST_PINNED_READ, degradedReadPlanWithoutBaseline)).toEqual({
		readMode: "incremental",
		selectedPaths: INCREMENTAL_READ_DECISION.paths,
		excerpts: INCREMENTAL_READ_DECISION.excerpts,
		isBaselineLost: true,
	})
})

test("a degraded retry without a baseline or pinned selection continues as a full read", async () => {
	// simulate a running inspection before the first selection
	const plan = { ...DEGRADED_READ_PLAN, isBaselineUnusable: true }
	const queries = stubConnectionPool(({ text }: SentQuery) =>
		text.includes("for update") || text.startsWith('update "inspections"') ? [["read-1"]] : [],
	)
	await pinInspectionReadSelection(TEST_PINNED_READ, plan)
	const inputs = await loadFindingReadInputs(TEST_PINNED_READ, plan)
	// bind the full plan without persisting the degraded map's smaller selection
	expect(inputs).toMatchObject({ readMode: "full", isBaselineLost: false })
	expect(inputs.selectedPaths).toBeUndefined()
	expect(queries.some(({ text }) => text.startsWith('insert into "inspection_steps"'))).toBe(false)
	expect(queries.some(({ text, values }) => text.startsWith('update "inspections"') && values.includes("full"))).toBe(
		true,
	)
})

test("an expired incremental attempt cannot pin after a retry binds a full read", async () => {
	// A locked row no longer matches the running incremental mode.
	const queries = stubConnectionPool(() => [])
	await expect(
		pinInspectionReadSelection(TEST_PINNED_READ, {
			decision: INCREMENTAL_READ_DECISION,
		} as unknown as InspectionReadPlan),
	).rejects.toThrow("Inspection selection changed")
	// Never insert a selection from the expired attempt.
	const lock = queries.find(({ text }) => text.includes("for update"))
	expect(lock?.values).toContain("incremental")
	expect(queries.some(({ text }) => text.startsWith('insert into "inspection_steps"'))).toBe(false)
})

test("a selection committed during the full retry prevents the mode change", async () => {
	// Simulate an empty first lookup followed by the competing committed selection.
	const queries = stubConnectionPool(({ text }: SentQuery) => (text.includes("for update") ? [["read-1"]] : []))
	await expect(loadFindingReadInputs(TEST_PINNED_READ, LOST_BASELINE_READ_PLAN)).rejects.toThrow(
		"Inspection selection changed",
	)
	// Inspect the new statement snapshot under the row lock.
	const lock = queries.findIndex(({ text }) => text.includes("for update"))
	const update = queries.findIndex(({ text }) => text.startsWith('update "inspections"') && text.includes("not exists"))
	expect(lock).toBeGreaterThanOrEqual(0)
	expect(update).toBeGreaterThan(lock)
})

test("a full retry reopens only the incremental cursor covered by the durable mode switch", async () => {
	const pinned = { ...TEST_PINNED_READ, readMode: "full" as const, readReasons: ["baseline"] }
	// Simulate a crash after the binding changed and before the first full step was written.
	stubConnectionPool(({ text }: SentQuery) =>
		text.includes('from "inspection_steps"')
			? [toSelectionRow({ payload: inspectionSteps.payload }, { payload: { throughStep: 3 } })]
			: [],
	)
	expect((await loadFindingReadInputs(pinned, LOST_BASELINE_READ_PLAN, 3)).shouldRestartFullRead).toBe(true)
	expect((await loadFindingReadInputs(pinned, LOST_BASELINE_READ_PLAN, 4)).shouldRestartFullRead).toBeUndefined()
	expect(await loadFindingReadInputs(pinned, DEGRADED_READ_PLAN, 3)).toMatchObject({
		readMode: "full",
		shouldRestartFullRead: true,
	})
})
