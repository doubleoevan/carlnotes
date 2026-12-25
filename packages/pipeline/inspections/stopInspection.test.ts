// how long a stop waits: a cancel returns once Temporal acknowledges it, and a finding pass's signal waits two seconds
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import type { Client } from "@temporalio/client"
import * as temporalClient from "../temporalClient"
import { stopTopicInspection } from "./stopInspection"

afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// stub the Topic's running Inspection, with its finding budget if its finding pass can stop alone
function stubRunningInspection(findingBudgetCents: number | null): void {
	stubConnectionPool(({ text }) =>
		text.startsWith("update") ? [[findingBudgetCents]] : [["inspection-1", 1, findingBudgetCents]],
	)
}

// stub Temporal with one running workflow whose result never comes
function stubWorkflowHandle(signal: () => Promise<void>): {
	cancel: ReturnType<typeof mock>
	result: ReturnType<typeof mock>
} {
	const cancel = mock(async () => {})
	const result = mock(() => new Promise(() => {}))
	const workflowHandle = { describe: async () => ({ status: { name: "RUNNING" } }), cancel, result, signal }
	spyOn(temporalClient, "getClient").mockResolvedValue({
		workflow: { getHandle: () => workflowHandle },
	} as unknown as Client)
	spyOn(temporalClient, "withClientDeadline").mockImplementation((_client, run) => run())
	return { cancel, result }
}

test("a stop returns once the cancel is acknowledged, before the workflow ends", async () => {
	stubRunningInspection(null)
	const { cancel, result } = stubWorkflowHandle(async () => {})
	expect(await stopTopicInspection("topic-1")).toEqual({ status: "stopped" })
	expect(cancel).toHaveBeenCalledTimes(1)
	expect(result).not.toHaveBeenCalled()
})

test("a finding pass's stop returns after a short wait if its signal is slow", async () => {
	// end the wait at once, and record how long it asked for
	stubRunningInspection(500)
	stubWorkflowHandle(() => new Promise(() => {}))
	const sleepSpy = spyOn(Bun, "sleep").mockResolvedValue(undefined)
	expect(await stopTopicInspection("topic-1")).toEqual({ status: "stopped" })
	expect(sleepSpy).toHaveBeenCalledWith(2000)
})
