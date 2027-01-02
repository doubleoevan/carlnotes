// the worker's queue group, read from WORKER_QUEUE_GROUP or the older WORKER_ROLE
import { afterEach, beforeEach, expect, test } from "bun:test"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { readWorkerQueueGroup } from "./workerQueueGroup"

// each test starts with neither setting set, and the settings are put back after it
const QUEUE_GROUP_SETTINGS = ["WORKER_QUEUE_GROUP", "WORKER_ROLE"]
const restoreEnvSettings = saveEnvSettings(QUEUE_GROUP_SETTINGS)
beforeEach(() => {
	for (const queueGroupSetting of QUEUE_GROUP_SETTINGS) {
		delete Bun.env[queueGroupSetting]
	}
})
afterEach(restoreEnvSettings)

test("each queue group reads as itself, and no queue group reads as all", () => {
	for (const queueGroup of ["main", "films", "film-backfill", "inspections"] as const) {
		expect(readWorkerQueueGroup(queueGroup)).toBe(queueGroup)
	}
	expect(readWorkerQueueGroup(undefined)).toBe("all")
	expect(readWorkerQueueGroup()).toBe("all")
})

// a typo must never start a worker that polls every queue
test("a misspelled queue group throws an error", () => {
	expect(() => readWorkerQueueGroup("film")).toThrow("WORKER_QUEUE_GROUP")
	expect(() => readWorkerQueueGroup("inspection")).toThrow("WORKER_QUEUE_GROUP")
})

test("the queue group setting wins over the older role setting, which still names a group by itself", () => {
	Bun.env.WORKER_ROLE = "main"
	Bun.env.WORKER_QUEUE_GROUP = "inspections"
	expect(readWorkerQueueGroup()).toBe("inspections")
	delete Bun.env.WORKER_QUEUE_GROUP
	expect(readWorkerQueueGroup()).toBe("main")
})
