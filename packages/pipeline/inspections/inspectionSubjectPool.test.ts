import { expect, test } from "bun:test"
import { type InspectionFindingPassCheckpoint, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { runInspectionSubjectPool } from "./inspectionSubjectPool"
import { initializeSubjectUsage } from "./inspectionSubjectUsage"

const inspectionSubjects = ["databaseQueries", "hotPathIo", "memoryAndAllocation", "aiCalls"] as const
function startFindingPass(): InspectionFindingPassCheckpoint {
	const pass = toFreshInspectionFindingPass(10)
	pass.activeSubjects = [...inspectionSubjects]
	const files = new Map([
		["large", "1234567"],
		["small", "1"],
	])
	initializeSubjectUsage(
		pass,
		files,
		new Map(inspectionSubjects.map((subject, index) => [subject, [index ? "small" : "large"]])),
	)
	return pass
}

test("warm one turn, bound the pool, merge concurrent checkpoints and redistribute unused funds", async () => {
	const allocatedDollars: number[] = []
	let activeWorkerCount = 0
	let peakWorkerCount = 0
	let checkpointCount = 0
	// Require exclusive checkpoint writes despite concurrent turns.
	let isSaving = false
	const finishedPass = await runInspectionSubjectPool(
		startFindingPass(),
		inspectionSubjects,
		async (pass, save, index) => {
			const subjectUsage = pass.usage.bySubject?.[inspectionSubjects[index] ?? ""]
			if (!subjectUsage) {
				throw new Error("Missing area")
			}
			if (index) {
				expect(checkpointCount).toBeGreaterThan(0)
			}
			// Keep three workers active while one worker returns its share.
			activeWorkerCount++
			peakWorkerCount = Math.max(peakWorkerCount, activeWorkerCount)
			allocatedDollars.push(pass.budgetDollars - pass.spentDollars)
			await Bun.sleep(3)
			const stepDollars = index ? 0.5 : pass.budgetDollars - pass.spentDollars
			const isCapped = !index && !pass.step
			subjectUsage.turnCount++
			subjectUsage.dollars += stepDollars
			// keep the evidence with the paused subject alone through redistribution
			if (isCapped) {
				pass.messages = [{ role: "user", content: "Read the file" }]
				pass.visibleRanges = [{ path: "large", start: 1, end: 2 }]
			} else if (index) {
				expect(pass.visibleRanges ?? []).toEqual([])
			} else {
				// require the same permission to cite a line when resuming the retained messages
				expect(pass.visibleRanges).toEqual([{ path: "large", start: 1, end: 2 }])
			}
			// Preserve the first receipt and resume the same area after redistribution.
			pass.step++
			pass.ending = { status: isCapped ? "stoppedAtBudget" : "finished", riskPlaces: [] }
			pass.readRanges = [{ path: "same", start: 1, end: 4 }]
			await save(pass, stepDollars)
			activeWorkerCount--
			return pass
		},
		async () => {
			expect(isSaving).toBeFalse()
			isSaving = true
			await Bun.sleep(1)
			checkpointCount++
			isSaving = false
		},
	)
	// Confirm exact costs and aggregate counts across shared line ranges.
	expect(peakWorkerCount).toBe(3)
	expect(allocatedDollars).toEqual([7, 1, 1, 1, 1.5])
	expect(finishedPass.spentDollars).toBe(10)
	expect(finishedPass.usage.turnCount).toBe(5)
	expect(finishedPass.readRanges).toHaveLength(1)
	expect(finishedPass.sessions?.databaseQueries?.visibleRanges ?? []).toEqual([])
	expect(finishedPass.ending?.status).toBe("finished")
})

test("resume a failed group without repeating completed areas or losing the pending conversation", async () => {
	let savedPass = startFindingPass()
	const outage = new Error("access unavailable")
	await expect(
		runInspectionSubjectPool(
			savedPass,
			inspectionSubjects,
			async (pass, save, index) => {
				if (index === 1) {
					throw outage
				}
				pass.ending = { status: "finished", riskPlaces: [] }
				await save(pass, 0)
				return pass
			},
			async (pass) => {
				savedPass = structuredClone(pass)
			},
		),
	).rejects.toBe(outage)
	// Resume only the areas without a settled ending.
	const resumedIndexes: number[] = []
	const finishedPass = await runInspectionSubjectPool(
		savedPass,
		inspectionSubjects,
		async (pass, save, index) => {
			resumedIndexes.push(index)
			pass.ending = { status: "finished", riskPlaces: [] }
			await save(pass, 0)
			return pass
		},
		async () => {},
	)
	// Resume only unfinished sessions.
	expect(resumedIndexes).not.toContain(0)
	expect(resumedIndexes).toContain(1)
	expect(finishedPass.unfinishedSubjects).toEqual([])
})
test("drain paid siblings after a transient checkpoint failure before starting another area", async () => {
	const outage = new Error("checkpoint unavailable")
	// Record both dispatch and settlement order.
	const completedCharges: number[] = []
	const startedIndexes: number[] = []
	const siblingsReady = Promise.withResolvers<void>()
	let waitingCount = 0
	// Start two more turns after the cache warmup and return their paid responses together.
	await expect(
		runInspectionSubjectPool(
			startFindingPass(),
			inspectionSubjects,
			async (pass, save, index) => {
				// Hold the first three requests until the entire batch is active.
				startedIndexes.push(index)
				if (!index) {
					await save(pass, 0)
				}
				// Release the barrier only when the final worker has joined.
				if (++waitingCount === 3) {
					siblingsReady.resolve()
				}
				// All three calls are paid by the time the first checkpoint fails.
				await siblingsReady.promise
				pass.step++
				pass.ending = { status: "finished", riskPlaces: [] }
				await save(pass, index + 1)
				return pass
			},
			async (checkpoint, stepDollars) => {
				if (stepDollars && !completedCharges.length) {
					completedCharges.push(stepDollars)
					throw outage
				}
				// Exclude the rejected receipt from a later sibling's saved cursor.
				if (stepDollars) {
					const acceptedDollars = completedCharges.slice(1).reduce((total, charge) => total + charge, 0)
					expect(checkpoint.spentDollars).toBe(acceptedDollars + stepDollars)
					completedCharges.push(stepDollars)
				}
			},
		),
	).rejects.toBe(outage)
	expect(completedCharges.sort()).toEqual([1, 2, 3])
	expect(startedIndexes.sort()).toEqual([0, 1, 2])
})

test("retain an incomplete static analysis from a single subject", async () => {
	// Let the other subjects finish after the area with a missing scanner result.
	const result = await runInspectionSubjectPool(
		startFindingPass(),
		inspectionSubjects,
		async (pass, save, index) => {
			pass.isStaticAnalysisIncomplete = index === 0
			pass.ending = { status: "finished", riskPlaces: [] }
			await save(pass, 0)
			return pass
		},
		async () => {},
	)
	expect(result.isStaticAnalysisIncomplete).toBeTrue()
	expect(result.ending?.status).toBe("partial")
})

test("a successful sibling cannot clear another area's provider failure streak", async () => {
	const activePass = startFindingPass()
	const firstSubject = inspectionSubjects[0]
	let savedPass = activePass
	// Model an outage with accepted sibling work still draining.
	await expect(
		runInspectionSubjectPool(
			activePass,
			inspectionSubjects,
			async (pass, save, index) => {
				pass.outageFailures = index ? 0 : 3
				await save(pass, 0)
				if (!index) {
					throw new Error("paused")
				}
				return pass
			},
			async (pass) => {
				savedPass = pass
			},
		),
	).rejects.toThrow("paused")
	// Keep the pending session's own streak across a retry, then clear it after success.
	expect(savedPass.outageFailures).toBe(3)
	const finalPass = await runInspectionSubjectPool(
		savedPass,
		inspectionSubjects,
		async (pass, save, index) => {
			expect(pass.outageFailures).toBe(inspectionSubjects[index] === firstSubject ? 3 : 0)
			pass.outageFailures = 0
			pass.ending = { status: "finished", riskPlaces: [] }
			await save(pass, 0)
			return pass
		},
		async () => {},
	)
	expect(finalPass.outageFailures).toBe(0)
})
